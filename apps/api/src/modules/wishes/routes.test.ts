import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { buildApp } from '../../app.js';
import { createSession } from '../../lib/session.js';
import { deleteEventFiles, deleteParticipantFiles, uploadsDir } from './files.js';

let app: FastifyInstance;
const cookies: Record<string, string> = {};

interface Ids {
  eventId: number;
  alice: number;
  bob: number;
  carol: number;
  dave: number; // other event
}
let ids: Ids;

beforeEach(async () => {
  app = await buildApp({ config: { dataDir: ':memory:' } });
  app.get('/__login/:kind/:id', async (req, reply) => {
    const { id } = req.params as { id: string; kind: string };
    const row = app.db.prepare('SELECT event_id FROM participants WHERE id = ?').get(Number(id)) as { event_id: number };
    createSession(reply, app, { kind: 'participant', id: Number(id), eventId: row.event_id });
    return { ok: true };
  });
  const db = app.db;
  db.prepare("INSERT INTO organizers (email, password_hash) VALUES ('o@x.com', 'x')").run();
  const mkEvent = (name: string, token: string) =>
    Number(
      db
        .prepare(
          "INSERT INTO events (organizer_id, name, event_date, signup_deadline, public_token) VALUES (1, ?, '2030-12-25', '2030-12-01', ?)",
        )
        .run(name, token).lastInsertRowid,
    );
  const e1 = mkEvent('E1', 't1');
  const e2 = mkEvent('E2', 't2');
  const mkPart = (eventId: number, name: string) =>
    Number(
      db
        .prepare("INSERT INTO participants (event_id, name, email, pin_hash) VALUES (?, ?, ?, 'x')")
        .run(eventId, name, `${name}@x.com`).lastInsertRowid,
    );
  ids = { eventId: e1, alice: mkPart(e1, 'Alice'), bob: mkPart(e1, 'Bob'), carol: mkPart(e1, 'Carol'), dave: mkPart(e2, 'Dave') };
  for (const [name, id] of Object.entries({ alice: ids.alice, bob: ids.bob, carol: ids.carol, dave: ids.dave })) {
    const res = await app.inject({ method: 'GET', url: `/__login/participant/${id}` });
    const c = res.cookies[0]!;
    cookies[name] = `${c.name}=${c.value}`;
  }
});

afterEach(async () => {
  await app.close();
});

const call = (who: string | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: who ? { cookie: cookies[who]! } : {}, payload: payload as never });

const FIELD_BOUNDARY = '----wishtest';
function multipart(filename: string, type: string, data: Buffer, field = 'file') {
  const head = Buffer.from(
    `--${FIELD_BOUNDARY}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${FIELD_BOUNDARY}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), headers: { 'content-type': `multipart/form-data; boundary=${FIELD_BOUNDARY}` } };
}
const upload = (who: string | null, wishId: number, filename: string, type: string, data: Buffer) => {
  const m = multipart(filename, type, data);
  return app.inject({
    method: 'PUT',
    url: `/api/me/wishes/${wishId}/photo`,
    headers: { ...m.headers, ...(who ? { cookie: cookies[who]! } : {}) },
    payload: m.payload,
  });
};

const jpeg = (w = 2000, h = 1000, opts: { orientation?: number; gps?: boolean } = {}) => {
  let img = sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 30, b: 30 } } });
  if (opts.gps) {
    img = img.withExif({ IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '23/1 32/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '46/1 38/1 0/1' } });
  }
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation });
  return img.jpeg().toBuffer();
};

const createWish = async (who: string, title = 'Livro') => {
  const res = await call(who, 'POST', '/api/me/wishes', { title });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: number };
};

describe('wishes CRUD', () => {
  it('requires login', async () => {
    expect((await call(null, 'GET', '/api/me/wishes')).statusCode).toBe(401);
    expect((await call(null, 'POST', '/api/me/wishes', { title: 'x' })).statusCode).toBe(401);
  });

  it('creates, lists in stable order, patches and deletes', async () => {
    const a = await call('alice', 'POST', '/api/me/wishes', { title: 'Livro', link: 'https://loja.com/livro' });
    expect(a.json()).toEqual({ id: expect.any(Number), title: 'Livro', link: 'https://loja.com/livro', photoUrl: null, position: 0 });
    const b = (await call('alice', 'POST', '/api/me/wishes', { title: 'Meia' })).json();
    expect(b.position).toBe(1);
    expect(b.link).toBeNull();

    const list = (await call('alice', 'GET', '/api/me/wishes')).json();
    expect(list.map((w: { title: string }) => w.title)).toEqual(['Livro', 'Meia']);

    const patched = await call('alice', 'PATCH', `/api/me/wishes/${a.json().id}`, { title: 'Livro novo' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ title: 'Livro novo', link: 'https://loja.com/livro', position: 0 });
    const cleared = await call('alice', 'PATCH', `/api/me/wishes/${a.json().id}`, { link: null });
    expect(cleared.json()).toMatchObject({ title: 'Livro novo', link: null });

    expect((await call('alice', 'DELETE', `/api/me/wishes/${b.id}`)).statusCode).toBe(204);
    expect((await call('alice', 'GET', '/api/me/wishes')).json()).toHaveLength(1);
    const c = (await call('alice', 'POST', '/api/me/wishes', { title: 'Nova' })).json();
    expect(c.position).toBe(1);
  });

  it('validates title and link', async () => {
    for (const body of [
      { title: '' },
      { title: 'x'.repeat(81) },
      { title: 'ok', link: 'javascript:alert(1)' },
      { title: 'ok', link: 'ftp://x.com/a' },
      { title: 'ok', link: `https://x.com/${'a'.repeat(500)}` },
    ]) {
      const res = await call('alice', 'POST', '/api/me/wishes', body);
      expect(res.statusCode).toBe(422);
      expect(res.json().code).toBe('validation_error');
    }
    const w = await createWish('alice');
    expect((await call('alice', 'PATCH', `/api/me/wishes/${w.id}`, { title: '' })).statusCode).toBe(422);
  });

  it('enforces the limit of 5 wishes', async () => {
    for (let i = 0; i < 5; i++) await createWish('alice', `Item ${i}`);
    const sixth = await call('alice', 'POST', '/api/me/wishes', { title: 'Item 6' });
    expect(sixth.statusCode).toBe(409);
    expect(sixth.json().code).toBe('wish_limit');
    await createWish('bob'); // other participants unaffected
  });

  it('isolates wishes between participants', async () => {
    const w = await createWish('alice');
    expect((await call('bob', 'GET', '/api/me/wishes')).json()).toEqual([]);
    expect((await call('bob', 'PATCH', `/api/me/wishes/${w.id}`, { title: 'hack' })).statusCode).toBe(404);
    expect((await call('bob', 'DELETE', `/api/me/wishes/${w.id}`)).statusCode).toBe(404);
    expect((await upload('bob', w.id, 'a.jpg', 'image/jpeg', await jpeg())).statusCode).toBe(404);
    expect((await call('bob', 'DELETE', `/api/me/wishes/${w.id}/photo`)).statusCode).toBe(404);
    expect((await call('alice', 'GET', '/api/me/wishes')).json()[0].title).toBe('Livro');
    expect((await call('alice', 'PATCH', '/api/me/wishes/abc', { title: 'x' })).statusCode).toBe(404);
  });

  it('allows editing after the draw', async () => {
    const w = await createWish('alice');
    app.db.prepare('UPDATE events SET draw_version = 1, drawn_at = ? WHERE id = ?').run(new Date().toISOString(), ids.eventId);
    expect((await call('alice', 'PATCH', `/api/me/wishes/${w.id}`, { title: 'Depois' })).statusCode).toBe(200);
    expect((await call('alice', 'POST', '/api/me/wishes', { title: 'Outro' })).statusCode).toBe(201);
  });
});

describe('photo upload pipeline', () => {
  const storedFiles = () => {
    const dir = path.join(uploadsDir(app), String(ids.eventId));
    return existsSync(dir) ? readdirSync(dir) : [];
  };

  it.each([
    ['jpeg', () => jpeg(), 'image/jpeg', 'a.jpg'],
    ['png', () => sharp({ create: { width: 1600, height: 900, channels: 4, background: '#00f' } }).png().toBuffer(), 'image/png', 'a.png'],
    ['webp', () => sharp({ create: { width: 1500, height: 500, channels: 3, background: '#0f0' } }).webp().toBuffer(), 'image/webp', 'a.webp'],
  ])('accepts %s and converts to webp <= 1280 wide', async (_n, make, type, filename) => {
    const w = await createWish('alice');
    const res = await upload('alice', w.id, filename, type, await make());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: w.id, photoUrl: `/api/photos/${w.id}` });
    const row = app.db.prepare('SELECT photo_path FROM wishes WHERE id = ?').get(w.id) as { photo_path: string };
    expect(row.photo_path).toMatch(new RegExp(`^${ids.eventId}/${w.id}-[0-9a-f]{24}\\.webp$`));
    const img = await app.inject({ method: 'GET', url: res.json().photoUrl, headers: { cookie: cookies.alice! } });
    expect(img.statusCode).toBe(200);
    const meta = await sharp(img.rawPayload).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(1280);
  });

  it('does not enlarge small images', async () => {
    const w = await createWish('alice');
    await upload('alice', w.id, 'a.jpg', 'image/jpeg', await jpeg(300, 200));
    const img = await call('alice', 'GET', `/api/photos/${w.id}`);
    expect((await sharp(img.rawPayload).metadata()).width).toBe(300);
  });

  it('applies EXIF orientation and strips all metadata including GPS', async () => {
    const w = await createWish('alice');
    const input = await jpeg(400, 200, { orientation: 6, gps: true });
    const inMeta = await sharp(input).metadata();
    expect(inMeta.exif).toBeDefined();
    expect(inMeta.orientation).toBe(6);

    const res = await upload('alice', w.id, 'a.jpg', 'image/jpeg', input);
    expect(res.statusCode).toBe(200);
    const img = await call('alice', 'GET', `/api/photos/${w.id}`);
    const meta = await sharp(img.rawPayload).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(meta.width).toBe(200); // rotated 90 degrees
    expect(meta.height).toBe(400);
  });

  it('rejects a text file renamed .jpg with 415', async () => {
    const w = await createWish('alice');
    const res = await upload('alice', w.id, 'evil.jpg', 'image/jpeg', Buffer.from('this is definitely not an image, just text'));
    expect(res.statusCode).toBe(415);
    expect(res.json().code).toBe('unsupported_image');
    expect(storedFiles()).toEqual([]);
  });

  it('rejects SVG and GIF with 415', async () => {
    const w = await createWish('alice');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    expect((await upload('alice', w.id, 'a.png', 'image/png', svg)).statusCode).toBe(415);
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).gif().toBuffer();
    expect((await upload('alice', w.id, 'a.gif', 'image/gif', gif)).statusCode).toBe(415);
  });

  it('rejects truncated/corrupt images with 415', async () => {
    const w = await createWish('alice');
    const good = await jpeg(500, 500);
    const res = await upload('alice', w.id, 'a.jpg', 'image/jpeg', good.subarray(0, 200));
    expect(res.statusCode).toBe(415);
  });

  it('rejects files over 5 MB with 413', async () => {
    const w = await createWish('alice');
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024 + 1024, 1)]);
    const res = await upload('alice', w.id, 'big.jpg', 'image/jpeg', big);
    expect(res.statusCode).toBe(413);
    expect(res.json().code).toBe('file_too_large');
    expect(storedFiles()).toEqual([]);
  });

  it('rejects non-multipart and wrong field name', async () => {
    const w = await createWish('alice');
    const res = await call('alice', 'PUT', `/api/me/wishes/${w.id}/photo`, { file: 'x' });
    expect(res.statusCode).toBe(415);
    const m = multipart('a.jpg', 'image/jpeg', await jpeg(100, 100), 'other');
    const res2 = await app.inject({ method: 'PUT', url: `/api/me/wishes/${w.id}/photo`, headers: { ...m.headers, cookie: cookies.alice! }, payload: m.payload });
    expect(res2.statusCode).toBe(422);
  });

  it('ignores the client filename (path traversal)', async () => {
    const w = await createWish('alice');
    const res = await upload('alice', w.id, '../../../../etc/passwd.jpg', 'image/jpeg', await jpeg(100, 100));
    expect(res.statusCode).toBe(200);
    const files = storedFiles();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(new RegExp(`^${w.id}-[0-9a-f]+\\.webp$`));
  });

  it('concurrent uploads to the same wish leave exactly one file', async () => {
    const w = await createWish('alice');
    const imgs = await Promise.all([jpeg(400, 300), jpeg(500, 300), jpeg(600, 300), jpeg(700, 300)]);
    const results = await Promise.all(imgs.map((b, i) => upload('alice', w.id, `c${i}.jpg`, 'image/jpeg', b)));
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    const files = storedFiles();
    expect(files).toHaveLength(1);
    const row = app.db.prepare('SELECT photo_path FROM wishes WHERE id = ?').get(w.id) as { photo_path: string };
    expect(path.basename(row.photo_path)).toBe(files[0]);
  });

  it('replacing removes the old file; deleting photo and wish remove files', async () => {
    const w = await createWish('alice');
    await upload('alice', w.id, 'a.jpg', 'image/jpeg', await jpeg(300, 300));
    const [first] = storedFiles();
    await upload('alice', w.id, 'b.jpg', 'image/jpeg', await jpeg(300, 300));
    const afterReplace = storedFiles();
    expect(afterReplace).toHaveLength(1);
    expect(afterReplace[0]).not.toBe(first);

    expect((await call('alice', 'DELETE', `/api/me/wishes/${w.id}/photo`)).statusCode).toBe(204);
    expect(storedFiles()).toEqual([]);
    expect((await call('alice', 'GET', '/api/me/wishes')).json()[0].photoUrl).toBeNull();
    expect((await call('alice', 'GET', `/api/photos/${w.id}`)).statusCode).toBe(404);

    await upload('alice', w.id, 'c.jpg', 'image/jpeg', await jpeg(300, 300));
    expect(storedFiles()).toHaveLength(1);
    expect((await call('alice', 'DELETE', `/api/me/wishes/${w.id}`)).statusCode).toBe(204);
    expect(storedFiles()).toEqual([]);
  });
});

describe('GET /api/photos/:wishId access control', () => {
  let wishId: number;
  beforeEach(async () => {
    const w = await createWish('alice');
    wishId = w.id;
    expect((await upload('alice', wishId, 'a.jpg', 'image/jpeg', await jpeg(200, 200))).statusCode).toBe(200);
  });

  const insertAssignment = (giver: number, receiver: number, version: number) =>
    app.db
      .prepare('INSERT INTO assignments (event_id, giver_id, receiver_id, draw_version) VALUES (?, ?, ?, ?)')
      .run(ids.eventId, giver, receiver, version);
  const markDrawn = (version: number) =>
    app.db.prepare('UPDATE events SET draw_version = ?, drawn_at = ? WHERE id = ?').run(version, new Date().toISOString(), ids.eventId);
  // Complete draw: giver->receiver plus a cycle through the remaining two participants.
  const draw = (giver: number, receiver: number, version = 1) => {
    markDrawn(version);
    const rest = [ids.alice, ids.bob, ids.carol].filter((p) => p !== giver && p !== receiver);
    insertAssignment(giver, receiver, version);
    insertAssignment(receiver, rest[0]!, version);
    insertAssignment(rest[0]!, giver, version);
  };

  it('owner sees it with the right headers', async () => {
    const res = await call('alice', 'GET', `/api/photos/${wishId}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('sends a strong ETag that changes on replace and answers 304 on match', async () => {
    const first = await call('alice', 'GET', `/api/photos/${wishId}`);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const hit = await app.inject({ method: 'GET', url: `/api/photos/${wishId}?v=2`, headers: { cookie: cookies.alice!, 'if-none-match': etag } });
    expect(hit.statusCode).toBe(304);
    expect(hit.headers.etag).toBe(etag);
    expect(hit.rawPayload.length).toBe(0);
    expect((await upload('alice', wishId, 'b.jpg', 'image/jpeg', await jpeg(200, 200))).statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: `/api/photos/${wishId}`, headers: { cookie: cookies.alice!, 'if-none-match': etag } });
    expect(after.statusCode).toBe(200);
    expect(after.headers.etag).not.toBe(etag);
  });

  it('gives 404 (not 304) to users without access even with a matching If-None-Match', async () => {
    const etag = (await call('alice', 'GET', `/api/photos/${wishId}`)).headers.etag as string;
    for (const who of ['bob', 'carol', 'dave']) {
      const res = await app.inject({ method: 'GET', url: `/api/photos/${wishId}`, headers: { cookie: cookies[who]!, 'if-none-match': etag } });
      expect(res.statusCode).toBe(404);
    }
    const anon = await app.inject({ method: 'GET', url: `/api/photos/${wishId}`, headers: { 'if-none-match': etag } });
    expect(anon.statusCode).toBe(401);
  });

  it('giver sees it after the draw', async () => {
    draw(ids.bob, ids.alice);
    expect((await call('bob', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(200);
  });

  it('giver cannot see it before the draw', async () => {
    expect((await call('bob', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(404);
  });

  it('other participant of the same event cannot see it', async () => {
    draw(ids.bob, ids.alice);
    expect((await call('carol', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(404);
  });

  it('participant of another event cannot see it', async () => {
    draw(ids.bob, ids.alice);
    expect((await call('dave', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(404);
  });

  it('anonymous gets 401, unknown wish gets 404', async () => {
    expect((await call(null, 'GET', `/api/photos/${wishId}`)).statusCode).toBe(401);
    expect((await call('alice', 'GET', '/api/photos/99999')).statusCode).toBe(404);
    expect((await call('alice', 'GET', '/api/photos/abc')).statusCode).toBe(404);
  });

  it('non-owner gets 404 while the event is needs_redraw (assignments incomplete)', async () => {
    markDrawn(1);
    insertAssignment(ids.bob, ids.alice, 1); // 1 assignment for 3 participants
    expect((await call('bob', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(404);
    expect((await call('alice', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(200);
  });

  it('a stale assignment from an older draw_version grants nothing', async () => {
    draw(ids.bob, ids.alice, 1);
    app.db.prepare('UPDATE events SET draw_version = 2 WHERE id = ?').run(ids.eventId);
    expect((await call('bob', 'GET', `/api/photos/${wishId}`)).statusCode).toBe(404);
  });
});

describe('file cleanup helpers', () => {
  it('deleteParticipantFiles removes only that participant files', async () => {
    const a = await createWish('alice');
    const b = await createWish('bob');
    await upload('alice', a.id, 'a.jpg', 'image/jpeg', await jpeg(100, 100));
    await upload('bob', b.id, 'b.jpg', 'image/jpeg', await jpeg(100, 100));
    const dir = path.join(uploadsDir(app), String(ids.eventId));
    expect(readdirSync(dir)).toHaveLength(2);
    await deleteParticipantFiles(app, ids.alice);
    const left = readdirSync(dir);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(new RegExp(`^${b.id}-`));
  });

  it('deleteEventFiles removes the event folder and tolerates a missing one', async () => {
    const a = await createWish('alice');
    await upload('alice', a.id, 'a.jpg', 'image/jpeg', await jpeg(100, 100));
    const dir = path.join(uploadsDir(app), String(ids.eventId));
    expect(existsSync(dir)).toBe(true);
    await deleteEventFiles(app, ids.eventId);
    expect(existsSync(dir)).toBe(false);
    await expect(deleteEventFiles(app, ids.eventId)).resolves.toBeUndefined();
  });
});
