import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { uploadsDir } from '../src/modules/wishes/files.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createManualClock } from '../src/lib/clock.js';
import { createSession } from '../src/lib/session.js';
import { hashSecret } from '../src/lib/hash.js';
import type { Mailer, MailMessage } from '../src/modules/mail/types.js';

const BASE = 'http://localhost:3000';
const NOW = new Date('2026-12-01T12:00:00Z');

let app: FastifyInstance;
let sent: MailMessage[];

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

beforeEach(async () => {
  sent = [];
  const mailer: Mailer = { send: async (m) => void sent.push(m) };
  app = await buildApp({ config: { dataDir: ':memory:', baseUrl: BASE }, mailer, clock: createManualClock(NOW) });
  app.get<{ Querystring: { kind: 'organizer' | 'participant'; id: string; eventId?: string } }>('/__session', async (req, reply) => {
    createSession(reply, app, { kind: req.query.kind, id: Number(req.query.id), eventId: Number(req.query.eventId ?? 0) });
    return { ok: true };
  });
});
afterEach(async () => {
  await app.close();
});

async function cookieFor(kind: 'organizer' | 'participant', id: number, eventId?: number): Promise<string> {
  const res = await app.inject({ method: 'GET', url: `/__session?kind=${kind}&id=${id}${eventId ? `&eventId=${eventId}` : ''}` });
  const c = res.cookies[0]!;
  return `${c.name}=${c.value}`;
}

function addOrganizer(email: string): number {
  return Number(
    app.db.prepare("INSERT INTO organizers(email,password_hash,email_verified_at) VALUES(?,'x','2026-01-01T00:00:00Z')").run(email)
      .lastInsertRowid,
  );
}

const call = (cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: { cookie, origin: BASE }, payload: payload as object | undefined });

const goodEvent = { name: 'Natal', description: 'x', eventDate: '2026-12-25', giftValue: 50, signupDeadline: '2026-12-20' };

async function setup() {
  const orgId = addOrganizer('a@x.co');
  const cookie = await cookieFor('organizer', orgId);
  const created = await call(cookie, 'POST', '/events', goodEvent);
  expect(created.statusCode).toBe(201);
  return { orgId, cookie, eventId: created.json().id as number, event: created.json() };
}

async function addParticipants(eventId: number, n: number, start = 1): Promise<number[]> {
  const ids: number[] = [];
  const pin = await hashSecret('1234');
  for (let i = start; i < start + n; i++) {
    ids.push(
      Number(
        app.db
          .prepare('INSERT INTO participants(event_id,name,email,pin_hash) VALUES(?,?,?,?)')
          .run(eventId, `P${i}`, `p${i}@x.co`, pin).lastInsertRowid,
      ),
    );
  }
  return ids;
}

function pairs(eventId: number) {
  return app.db.prepare('SELECT giver_id g, receiver_id r FROM assignments WHERE event_id = ?').all(eventId) as { g: number; r: number }[];
}

/** Fails if a JSON value contains any assignment-looking data. */
function assertNoAssignmentData(value: unknown, path = '$'): void {
  if (Array.isArray(value)) return value.forEach((v, i) => assertNoAssignmentData(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      expect(['giver', 'giverId', 'receiver', 'receiverId', 'pairs', 'assignments', 'match'], `${path}.${k}`).not.toContain(k);
      assertNoAssignmentData(v, `${path}.${k}`);
    }
  }
}

describe('events CRUD and authorization', () => {
  it('requires auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events' });
    expect(res.statusCode).toBe(401);
  });

  it('creates, lists, shows, patches and deletes', async () => {
    const { cookie, eventId, event } = await setup();
    expect(event.status).toBe('open');
    expect(event.publicUrl).toBe(`${BASE}/e/${event.publicToken}`);
    expect((await call(cookie, 'GET', '/events')).json()).toHaveLength(1);
    const detail = (await call(cookie, 'GET', `/events/${eventId}`)).json();
    expect(detail.participants).toEqual([]);
    const patched = await call(cookie, 'PATCH', `/events/${eventId}`, { name: 'Novo' });
    expect(patched.json().name).toBe('Novo');
    expect((await call(cookie, 'DELETE', `/events/${eventId}`)).statusCode).toBe(204);
    expect((await call(cookie, 'GET', `/events/${eventId}`)).statusCode).toBe(404);
  });

  it('isolates organizers', async () => {
    const { eventId } = await setup();
    const other = await cookieFor('organizer', addOrganizer('b@x.co'));
    const [p] = await addParticipants(eventId, 1);
    for (const [m, u, b] of [
      ['GET', `/events/${eventId}`],
      ['PATCH', `/events/${eventId}`, { name: 'x' }],
      ['DELETE', `/events/${eventId}`],
      ['DELETE', `/events/${eventId}/participants/${p}`],
      ['POST', `/events/${eventId}/participants/${p}/reset-pin`],
      ['POST', `/events/${eventId}/participate`, { name: 'Z', email: 'z@x.co', pin: '1234' }],
      ['GET', `/events/${eventId}/exclusions`],
      ['POST', `/events/${eventId}/draw`],
      ['POST', `/events/${eventId}/redraw`],
      ['POST', `/events/${eventId}/resend-draw-emails`],
    ] as const) {
      const res = await call(other, m, u, b);
      expect(res.statusCode, `${m} ${u}`).toBe(404);
    }
    expect((await call(other, 'GET', '/events')).json()).toEqual([]);
  });

  it('enforces the 5-day deadline rule on create and patch', async () => {
    const { cookie, eventId } = await setup();
    const bad = await call(cookie, 'POST', '/events', { ...goodEvent, signupDeadline: '2026-12-21' });
    expect(bad.statusCode).toBe(422);
    expect((await call(cookie, 'POST', '/events', { ...goodEvent, signupDeadline: '2026-12-20' })).statusCode).toBe(201);
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { signupDeadline: '2026-12-21' })).statusCode).toBe(422);
    // moving the event date earlier invalidates the stored deadline
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { eventDate: '2026-12-24' })).statusCode).toBe(422);
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { eventDate: '2026-12-30' })).statusCode).toBe(200);
  });

  it('rejects past dates and negative gift value', async () => {
    const { cookie } = await setup();
    expect((await call(cookie, 'POST', '/events', { ...goodEvent, eventDate: '2026-11-01', signupDeadline: '2026-10-01' })).statusCode).toBe(422);
    expect((await call(cookie, 'POST', '/events', { ...goodEvent, giftValue: -1 })).statusCode).toBe(422);
  });

  it('organizer participates once, unique name, only while open', async () => {
    const { cookie, eventId } = await setup();
    const ok = await call(cookie, 'POST', `/events/${eventId}/participate`, { name: 'Org', email: 'o@x.co', pin: '1234' });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().participant.isOrganizer).toBe(true);
    const pc = ok.cookies.find((c) => c.name === 'part_session')!;
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `${pc.name}=${pc.value}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().participant).toMatchObject({ id: ok.json().participant.id, isOrganizer: true });
    expect(me.json().event.publicToken).toBe((await call(cookie, 'GET', `/events/${eventId}`)).json().publicToken);
    expect((await call(cookie, 'POST', `/events/${eventId}/participate`, { name: 'Org2', email: 'o@x.co', pin: '1234' })).statusCode).toBe(409);
    const detail = (await call(cookie, 'GET', `/events/${eventId}`)).json();
    expect(detail.participants[0].isOrganizer).toBe(true);
  });

  it('participate rejects invisible-only names', async () => {
    const { cookie, eventId } = await setup();
    for (const name of ['\u200b\u200b', '\u3164', '\u2800', '\ufe0f']) {
      const r = await call(cookie, 'POST', `/events/${eventId}/participate`, { name, email: 'o@x.co', pin: '1234' });
      expect(r.statusCode, JSON.stringify(name)).toBe(422);
    }
    expect((app.db.prepare('SELECT COUNT(*) c FROM participants').get() as { c: number }).c).toBe(0);
  });

  it('reset-pin emails the participant with a stored hashed token', async () => {
    const { cookie, eventId, event } = await setup();
    const [p] = await addParticipants(eventId, 1);
    expect((await call(cookie, 'POST', `/events/${eventId}/participants/${p}/reset-pin`)).statusCode).toBe(204);
    expect(sent.map((m) => m.to)).toEqual(['p1@x.co']);
    expect(sent[0]!.text).toContain(`/e/${event.publicToken}/redefinir-pin?token=`);
    expect((app.db.prepare("SELECT COUNT(*) c FROM tokens WHERE kind='pin_reset'").get() as { c: number }).c).toBe(1);
  });

  it('manages exclusions and refuses ones leaving someone with < 2 options', async () => {
    const { cookie, eventId } = await setup();
    const [a, b, c] = await addParticipants(eventId, 4);
    const x = await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: b });
    expect(x.statusCode).toBe(201);
    expect((await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: b, bId: a })).statusCode).toBe(409);
    expect((await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: 9999 })).statusCode).toBe(404);
    const tooMuch = await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: c });
    expect(tooMuch.statusCode).toBe(422);
    expect(tooMuch.json().code).toBe('exclusions_too_restrictive');
    expect((await call(cookie, 'GET', `/events/${eventId}/exclusions`)).json()).toHaveLength(1);
    expect((await call(cookie, 'DELETE', `/events/${eventId}/exclusions/${x.json().id}`)).statusCode).toBe(204);
  });

  it('refuses any exclusion with only 3 participants', async () => {
    const { cookie, eventId } = await setup();
    const [a, b] = await addParticipants(eventId, 3);
    const r = await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: b });
    expect(r.json().code).toBe('exclusions_too_restrictive');
  });

  it('participate maps closed deadline and always deletes photo files on removal', async () => {
    const { cookie, eventId } = await setup();
    const [p] = await addParticipants(eventId, 1);
    const rel = path.join(String(eventId), 'w-1.webp');
    const full = path.join(uploadsDir(app), rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, 'x');
    app.db.prepare('INSERT INTO wishes(participant_id,title,photo_path) VALUES(?,?,?)').run(p, 'a', rel);
    expect((await call(cookie, 'DELETE', `/events/${eventId}/participants/${p}`)).statusCode).toBe(204);
    expect(existsSync(full)).toBe(false);
    (app.clock as ReturnType<typeof createManualClock>).set(new Date('2026-12-21T12:00:00Z'));
    const lateCookie = await cookieFor('organizer', (app.db.prepare('SELECT organizer_id o FROM events WHERE id = ?').get(eventId) as { o: number }).o);
    const late = await call(lateCookie, 'POST', `/events/${eventId}/participate`, { name: 'Org', email: 'o@x.co', pin: '1234' });
    expect(late.statusCode).toBe(403);
    expect(late.json().code).toBe('signup_closed');
  });

  it('rejects a signup deadline earlier than today (Brasilia)', async () => {
    const { cookie, eventId } = await setup();
    (app.clock as ReturnType<typeof createManualClock>).set(new Date('2026-12-05T01:00:00Z')); // still Dec 4 in Brasilia
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { signupDeadline: '2026-12-03' })).statusCode).toBe(422);
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { signupDeadline: '2026-12-04' })).statusCode).toBe(200);
    expect((await call(cookie, 'POST', '/events', { ...goodEvent, signupDeadline: '2026-12-03' })).statusCode).toBe(422);
  });
});

describe('draw', () => {
  it('works for many seeds, respects exclusions, never leaks pairs, emails everyone', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      sent.length = 0;
      // Stay under the per-recipient hourly mail cap: the same 5 addresses are reused by every seed.
      (app.clock as ReturnType<typeof createManualClock>).advance(7 * 60_000);
      app.drawRng = mulberry(seed);
      const orgId = addOrganizer(`s${seed}@x.co`);
      const cookie = await cookieFor('organizer', orgId);
      const eventId = (await call(cookie, 'POST', '/events', goodEvent)).json().id as number;
      const ids = await addParticipants(eventId, 5);
      await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: ids[0], bId: ids[1] });
      await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: ids[2], bId: ids[3] });
      const res = await call(cookie, 'POST', `/events/${eventId}/draw`);
      expect(res.statusCode).toBe(200);
      assertNoAssignmentData(res.json());
      expect(Object.keys(res.json()).sort()).toEqual(['drawVersion', 'drawnAt']);
      const ps = pairs(eventId);
      expect(ps).toHaveLength(5);
      expect(new Set(ps.map((p) => p.g)).size).toBe(5);
      expect(new Set(ps.map((p) => p.r)).size).toBe(5);
      for (const p of ps) {
        expect(p.g).not.toBe(p.r);
        expect(new Set([p.g, p.r])).not.toEqual(new Set([ids[0], ids[1]]));
        expect(new Set([p.g, p.r])).not.toEqual(new Set([ids[2], ids[3]]));
      }
      await vi.waitFor(() => expect(sent).toHaveLength(5));
      expect(sent.map((m) => m.to).sort()).toEqual(ids.map((_, i) => `p${i + 1}@x.co`).sort());
      const detail = await call(cookie, 'GET', `/events/${eventId}`);
      assertNoAssignmentData(detail.json());
      expect(detail.json().status).toBe('drawn');
      expect(detail.json().drawVersion).toBe(1);
    }
  }, 60_000);

  it('rejects invalid draws', async () => {
    const { cookie, eventId } = await setup();
    await addParticipants(eventId, 2);
    const r = await call(cookie, 'POST', `/events/${eventId}/draw`);
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('too_few_participants');
    // 5 people, A/B/C mutually excluded would make the draw impossible: refused at exclusion time
    const [a, b, c] = await addParticipants(eventId, 3, 3);
    expect((await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: b })).statusCode).toBe(201);
    const bad = await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: c });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().code).toBe('exclusions_too_restrictive');
    expect((await call(cookie, 'GET', `/events/${eventId}`)).json().status).toBe('open');
    const xs = (await call(cookie, 'GET', `/events/${eventId}/exclusions`)).json() as { id: number }[];
    for (const x of xs) await call(cookie, 'DELETE', `/events/${eventId}/exclusions/${x.id}`);
    expect((await call(cookie, 'POST', `/events/${eventId}/draw`)).statusCode).toBe(200);
    const again = await call(cookie, 'POST', `/events/${eventId}/draw`);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('already_drawn');
    expect((await call(cookie, 'PATCH', `/events/${eventId}`, { name: 'x' })).statusCode).toBe(409);
    expect((await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: a, bId: b })).statusCode).toBe(409);
  });

  it('re-checks the exclusion rule at draw time (e.g. after removals)', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 4);
    await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: ids[0], bId: ids[1] });
    await call(cookie, 'DELETE', `/events/${eventId}/participants/${ids[3]}`);
    const r = await call(cookie, 'POST', `/events/${eventId}/draw`);
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('exclusions_too_restrictive');
    expect(pairs(eventId)).toHaveLength(0);
  });

  it('draw responds before e-mails; resend-draw-emails queues them', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 3);
    expect((await call(cookie, 'POST', `/events/${eventId}/resend-draw-emails`)).statusCode).toBe(409);
    await call(cookie, 'POST', `/events/${eventId}/draw`);
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    sent.length = 0;
    const one = await call(cookie, 'POST', `/events/${eventId}/resend-draw-emails`, { participantId: ids[1] });
    expect(one.statusCode).toBe(202);
    expect(one.json()).toEqual({ queued: 1 });
    await vi.waitFor(() => expect(sent.map((m) => m.to)).toEqual(['p2@x.co']));
    // rate limited: max 2 per minute (the pre-draw 409 and the call above already counted)
    expect((await call(cookie, 'POST', `/events/${eventId}/resend-draw-emails`)).statusCode).toBe(429);
  });

  it('does not undo the draw when email fails', async () => {
    const { cookie, eventId } = await setup();
    await addParticipants(eventId, 3);
    app.mailer.send = async () => {
      throw new Error('smtp down');
    };
    expect((await call(cookie, 'POST', `/events/${eventId}/draw`)).statusCode).toBe(200);
    expect(pairs(eventId)).toHaveLength(3);
  });

  it('redraw bumps version, resets viewed, re-emails; redraw before draw is refused', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 4);
    expect((await call(cookie, 'POST', `/events/${eventId}/redraw`)).statusCode).toBe(409);
    await call(cookie, 'POST', `/events/${eventId}/draw`);
    const pc = await cookieFor('participant', ids[0]!, eventId);
    expect((await call(pc, 'GET', '/me/match')).statusCode).toBe(200);
    expect((await call(cookie, 'GET', `/events/${eventId}`)).json().participants[0].viewedResult).toBe(true);
    sent.length = 0;
    const re = await call(cookie, 'POST', `/events/${eventId}/redraw`);
    expect(re.statusCode).toBe(200);
    expect(re.json().drawVersion).toBe(2);
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(pairs(eventId)).toHaveLength(4);
    const detail = (await call(cookie, 'GET', `/events/${eventId}`)).json();
    expect(detail.participants.every((p: { viewedResult: boolean }) => !p.viewedResult)).toBe(true);
  });

  it('removal after draw -> needs_redraw -> redraw', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 4);
    await call(cookie, 'POST', `/events/${eventId}/draw`);
    expect((await call(cookie, 'DELETE', `/events/${eventId}/participants/${ids[3]}`)).statusCode).toBe(204);
    expect((await call(cookie, 'GET', `/events/${eventId}`)).json().status).toBe('needs_redraw');
    const pc = await cookieFor('participant', ids[0]!, eventId);
    const m = await call(pc, 'GET', '/me/match');
    expect(m.statusCode).toBe(404);
    expect(m.json().code).toBe('not_drawn');
    expect((await call(cookie, 'POST', `/events/${eventId}/redraw`)).statusCode).toBe(200);
    expect((await call(cookie, 'GET', `/events/${eventId}`)).json().status).toBe('drawn');
    expect(pairs(eventId)).toHaveLength(3);
  });
});

describe('exclusion abuse and e-mail limits', () => {
  it('refuses the sock-puppet attack before the draw and revalidates after removals', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 8); // 4 real + 4 fake
    let accepted = 0;
    let refused = 0;
    // try to chain exclusions so that X1<->Y1 and X2<->Y2 are forced
    for (const [x, y] of [[0, 4], [0, 5], [0, 6], [0, 7], [1, 4], [1, 5], [1, 6], [1, 7], [2, 4], [3, 4], [2, 5], [3, 5]]) {
      const r = await call(cookie, 'POST', `/events/${eventId}/exclusions`, { aId: ids[x!], bId: ids[y!] });
      if (r.statusCode === 201) accepted++;
      else {
        refused++;
        expect(r.json().code).toBe('exclusions_too_restrictive');
      }
    }
    expect(refused).toBeGreaterThan(0);
    expect(accepted).toBeLessThanOrEqual(4);
    const rows = app.db.prepare('SELECT a_id, b_id FROM exclusions WHERE event_id = ?').all(eventId) as { a_id: number; b_id: number }[];
    const per = new Map<number, number>();
    for (const r of rows) for (const id of [r.a_id, r.b_id]) per.set(id, (per.get(id) ?? 0) + 1);
    expect(Math.max(...per.values())).toBe(1);
    // removals that invalidate the set make the draw refuse
    for (const i of [2, 3, 5, 6, 7]) await call(cookie, 'DELETE', `/events/${eventId}/participants/${ids[i]}`);
    const draw = await call(cookie, 'POST', `/events/${eventId}/draw`);
    expect(draw.statusCode).toBe(422);
    expect(draw.json().code).toBe('exclusions_too_restrictive');
    expect(pairs(eventId)).toHaveLength(0);
  });

  it('limits redraws to 5 per day per event', async () => {
    const { cookie, eventId } = await setup();
    await addParticipants(eventId, 3);
    await call(cookie, 'POST', `/events/${eventId}/draw`);
    for (let i = 0; i < 5; i++) expect((await call(cookie, 'POST', `/events/${eventId}/redraw`)).statusCode).toBe(200);
    const r = await call(cookie, 'POST', `/events/${eventId}/redraw`);
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('rate_limited');
    (app.clock as ReturnType<typeof createManualClock>).advance(24 * 3_600_000 + 1000);
    const c2 = await cookieFor('organizer', (app.db.prepare('SELECT organizer_id o FROM events WHERE id = ?').get(eventId) as { o: number }).o);
    expect((await call(c2, 'POST', `/events/${eventId}/redraw`)).statusCode).toBe(200);
  });

  it('limits resend-draw-emails to 3 per hour per event (independent of IP)', async () => {
    const { cookie, eventId } = await setup();
    await addParticipants(eventId, 3);
    await call(cookie, 'POST', `/events/${eventId}/draw`);
    const resend = (n: number) =>
      app.inject({ method: 'POST', url: `/api/events/${eventId}/resend-draw-emails`, headers: { cookie, origin: BASE }, remoteAddress: `10.0.0.${n}` });
    for (let i = 1; i <= 3; i++) expect((await resend(i)).statusCode).toBe(202);
    const r = await resend(4);
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('rate_limited');
  });

  it('limits organizer reset-pin to 3 per hour per participant', async () => {
    const { cookie, eventId } = await setup();
    const [p, q] = await addParticipants(eventId, 2);
    for (let i = 0; i < 3; i++) expect((await call(cookie, 'POST', `/events/${eventId}/participants/${p}/reset-pin`)).statusCode).toBe(204);
    const r = await call(cookie, 'POST', `/events/${eventId}/participants/${p}/reset-pin`);
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('rate_limited');
    expect((await call(cookie, 'POST', `/events/${eventId}/participants/${q}/reset-pin`)).statusCode).toBe(204);
    expect(sent.filter((m) => m.to === 'p1@x.co')).toHaveLength(3);
    (app.clock as ReturnType<typeof createManualClock>).advance(3_600_000 + 1000);
    expect((await call(cookie, 'POST', `/events/${eventId}/participants/${p}/reset-pin`)).statusCode).toBe(204);
  });
});

describe('GET /me/match', () => {
  it('returns only own receiver and toggles viewed without leaking', async () => {
    const { cookie, eventId } = await setup();
    const ids = await addParticipants(eventId, 4);
    app.db.prepare("INSERT INTO wishes(participant_id,title,photo_path) VALUES(?,?,?)").run(ids[0], 'Livro', 'x/1.webp');
    const pc0 = await cookieFor('participant', ids[0]!, eventId);
    expect((await call(pc0, 'GET', '/me/match')).json().code).toBe('not_drawn');
    await call(cookie, 'POST', `/events/${eventId}/draw`);

    const ps = pairs(eventId);
    for (const id of ids) {
      const c = await cookieFor('participant', id, eventId);
      const before = (await call(cookie, 'GET', `/events/${eventId}`)).json();
      expect(before.participants.find((p: { id: number }) => p.id === id).viewedResult).toBe(false);
      const res = await call(c, 'GET', '/me/match');
      expect(res.statusCode).toBe(200);
      const expected = ps.find((p) => p.g === id)!.r;
      expect(res.json().receiver.id).toBe(expected);
      expect(res.json().drawVersion).toBe(1);
      const after = (await call(cookie, 'GET', `/events/${eventId}`)).json();
      assertNoAssignmentData(after);
      expect(after.participants.find((p: { id: number }) => p.id === id).viewedResult).toBe(true);
    }
    const giverOfFirst = ps.find((p) => p.r === ids[0])!.g;
    const res = await call(await cookieFor('participant', giverOfFirst, eventId), 'GET', '/me/match');
    expect(res.json().receiver.wishes).toEqual([{ id: 1, title: 'Livro', link: null, photoUrl: '/api/photos/1', position: 0 }]);
  });
});

describe('send limiter cleanup', () => {
  it('drops expired keys and caps the map size', async () => {
    const { createSendLimiter } = await import('../src/modules/events/service.js');
    const clock = app.clock as ReturnType<typeof createManualClock>;
    const limiter = createSendLimiter(app, 100);
    for (let i = 0; i < 80; i++) limiter.record(`k${i}`, 60_000);
    expect(limiter.size).toBe(80);
    clock.advance(61_000);
    for (let i = 80; i < 120; i++) limiter.record(`k${i}`, 60_000); // sweep drops the 80 expired
    expect(limiter.size).toBe(40);
    for (let i = 0; i < 500; i++) limiter.record(`c${i}`, 60_000); // all live: capped
    expect(limiter.size).toBeLessThanOrEqual(100);
    expect(limiter.isLimited('c499', 1, 60_000)).toBe(true);
  });
});
