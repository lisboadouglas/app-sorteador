import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { WISH_LIMIT, wishItemSchema } from '@amigo/shared';
import { AppError, parseWith } from '../../lib/errors.js';
import { requireParticipant } from '../../lib/session.js';
import { deletePhotoFile, newPhotoRelPath, resolvePhotoPath, uploadsDir } from './files.js';
import { eventStatus, type EventRow } from '../events/service.js';
import { processPhoto } from './photo.js';

interface WishRow {
  id: number;
  participant_id: number;
  title: string;
  link: string | null;
  photo_path: string | null;
  position: number;
}

const toWish = (r: WishRow) => ({
  id: r.id,
  title: r.title,
  link: r.link,
  photoUrl: r.photo_path ? `/api/photos/${r.id}` : null,
  position: r.position,
});

const notFound = () => new AppError(404, 'not_found', 'Recurso não encontrado');

function parseId(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw notFound();
  return n;
}

export default async function wishesRoutes(app: FastifyInstance): Promise<void> {
  const db = app.db;
  if (app.config.dataDir === ':memory:') {
    // Temporary uploads dir (tests only): created now, removed when the app closes. Never touches a real dataDir.
    const tmp = uploadsDir(app);
    app.addHook('onClose', async () => rm(tmp, { recursive: true, force: true }));
  }
  const own = (id: number, participantId: number) =>
    db.prepare('SELECT * FROM wishes WHERE id = ? AND participant_id = ?').get(id, participantId) as WishRow | undefined;
  const mustOwn = (idParam: unknown, participantId: number): WishRow => {
    const row = own(parseId(idParam), participantId);
    if (!row) throw notFound();
    return row;
  };

  app.get('/api/me/wishes', { preHandler: requireParticipant }, async (request) => {
    const rows = db
      .prepare('SELECT * FROM wishes WHERE participant_id = ? ORDER BY position, id')
      .all(request.participant!.id) as WishRow[];
    return rows.map(toWish);
  });

  app.post('/api/me/wishes', { preHandler: requireParticipant }, async (request, reply) => {
    const body = parseWith(wishItemSchema, request.body);
    const pid = request.participant!.id;
    const created = db.transaction(() => {
      const stats = db
        .prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS maxPos FROM wishes WHERE participant_id = ?')
        .get(pid) as { n: number; maxPos: number };
      if (stats.n >= WISH_LIMIT) throw new AppError(409, 'wish_limit', `Você pode ter no máximo ${WISH_LIMIT} desejos`);
      const info = db
        .prepare('INSERT INTO wishes (participant_id, title, link, position) VALUES (?, ?, ?, ?)')
        .run(pid, body.title, body.link ?? null, stats.maxPos + 1);
      return db.prepare('SELECT * FROM wishes WHERE id = ?').get(info.lastInsertRowid) as WishRow;
    })();
    return reply.status(201).send(toWish(created));
  });

  app.patch('/api/me/wishes/:id', { preHandler: requireParticipant }, async (request) => {
    const pid = request.participant!.id;
    const current = mustOwn((request.params as { id: string }).id, pid);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    const body = parseWith(wishItemSchema.partial(), raw);
    const title = body.title ?? current.title;
    const link = 'link' in raw ? (body.link ?? null) : current.link;
    db.prepare('UPDATE wishes SET title = ?, link = ? WHERE id = ? AND participant_id = ?').run(title, link, current.id, pid);
    return toWish(mustOwn(current.id, pid));
  });

  app.delete('/api/me/wishes/:id', { preHandler: requireParticipant }, async (request, reply) => {
    const pid = request.participant!.id;
    const current = mustOwn((request.params as { id: string }).id, pid);
    db.prepare('DELETE FROM wishes WHERE id = ? AND participant_id = ?').run(current.id, pid);
    await deletePhotoFile(app, current.photo_path);
    return reply.status(204).send();
  });

  app.put('/api/me/wishes/:id/photo', { preHandler: requireParticipant }, async (request) => {
    const pid = request.participant!.id;
    const current = mustOwn((request.params as { id: string }).id, pid);
    if (!request.isMultipart()) throw new AppError(415, 'unsupported_image', 'Envie a imagem como multipart/form-data');
    const part = await request.file();
    if (!part || part.fieldname !== 'file') throw new AppError(422, 'validation_error', 'Envie a imagem no campo "file"');
    let input: Buffer;
    try {
      input = await part.toBuffer();
    } catch {
      throw new AppError(413, 'file_too_large', 'A imagem excede 5 MB');
    }
    if (part.file.truncated) throw new AppError(413, 'file_too_large', 'A imagem excede 5 MB');
    const output = await processPhoto(input);

    const rel = newPhotoRelPath(app, request.participant!.eventId, current.id);
    const full = resolvePhotoPath(app, rel);
    if (!full) throw new AppError(500, 'internal_error', 'Erro interno do servidor');
    await writeFile(full, output, { flag: 'wx' });
    // Read the previous path and swap in the same synchronous step, so concurrent uploads
    // each delete exactly the file they replaced and none is left orphaned.
    const swapped = db.transaction(() => {
      const prev = db.prepare('SELECT photo_path FROM wishes WHERE id = ? AND participant_id = ?').get(current.id, pid) as
        | { photo_path: string | null }
        | undefined;
      if (!prev) return null;
      db.prepare('UPDATE wishes SET photo_path = ? WHERE id = ? AND participant_id = ?').run(rel, current.id, pid);
      return prev;
    })();
    if (!swapped) {
      await deletePhotoFile(app, rel);
      throw notFound();
    }
    await deletePhotoFile(app, swapped.photo_path);
    return toWish(mustOwn(current.id, pid));
  });

  app.delete('/api/me/wishes/:id/photo', { preHandler: requireParticipant }, async (request, reply) => {
    const pid = request.participant!.id;
    const current = mustOwn((request.params as { id: string }).id, pid);
    const prevPath = db.transaction(() => {
      const prev = db.prepare('SELECT photo_path FROM wishes WHERE id = ?').get(current.id) as { photo_path: string | null };
      db.prepare('UPDATE wishes SET photo_path = NULL WHERE id = ? AND participant_id = ?').run(current.id, pid);
      return prev.photo_path;
    })();
    await deletePhotoFile(app, prevPath);
    return reply.status(204).send();
  });

  app.get('/api/photos/:wishId', { preHandler: requireParticipant }, async (request, reply) => {
    const me = request.participant!;
    const wish = db
      .prepare(
        `SELECT w.photo_path, w.participant_id, p.event_id
           FROM wishes w JOIN participants p ON p.id = w.participant_id WHERE w.id = ?`,
      )
      .get(parseId((request.params as { wishId: string }).wishId)) as
      | { photo_path: string | null; participant_id: number; event_id: number }
      | undefined;
    if (!wish || !wish.photo_path || wish.event_id !== me.eventId) throw notFound();
    if (wish.participant_id !== me.id) {
      const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(me.eventId) as EventRow | undefined;
      if (!ev || eventStatus(app, ev) !== 'drawn') throw notFound();
      const allowed = db
        .prepare(
          `SELECT 1 FROM assignments a JOIN events e ON e.id = a.event_id AND e.draw_version = a.draw_version
            WHERE a.event_id = ? AND a.giver_id = ? AND a.receiver_id = ?`,
        )
        .get(me.eventId, me.id, wish.participant_id);
      if (!allowed) throw notFound();
    }
    const full = resolvePhotoPath(app, wish.photo_path);
    if (!full) throw notFound();
    const etag = `"${createHash('sha256').update(wish.photo_path).digest('hex').slice(0, 32)}"`;
    const noneMatch = request.headers['if-none-match'];
    const matches = typeof noneMatch === 'string' && noneMatch.split(',').some((t) => t.trim() === etag);
    if (matches) {
      return reply
        .status(304)
        .header('ETag', etag)
        .header('Cache-Control', 'private, no-cache')
        .header('X-Content-Type-Options', 'nosniff')
        .send();
    }
    const bytes = await readFile(full).catch(() => null);
    if (!bytes) throw notFound();
    return reply
      .header('Content-Type', 'image/webp')
      .header('Cache-Control', 'private, no-cache')
      .header('ETag', etag)
      .header('X-Content-Type-Options', 'nosniff')
      .send(bytes);
  });

}
