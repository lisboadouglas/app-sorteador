import type { FastifyInstance } from 'fastify';
import { requireParticipant } from '../../lib/session.js';
import { AppError } from '../../lib/errors.js';
import { eventStatus, type EventRow } from '../events/service.js';

export default async function (app: FastifyInstance) {
  app.get('/api/me/match', { preHandler: requireParticipant }, async (req) => {
    const me = req.participant!;
    const ev = app.db.prepare('SELECT * FROM events WHERE id = ?').get(me.eventId) as EventRow | undefined;
    if (!ev || eventStatus(app, ev) !== 'drawn') throw new AppError(404, 'not_drawn', 'O sorteio ainda não foi realizado');
    const a = app.db
      .prepare(
        `SELECT a.id AS aid, p.id, p.name FROM assignments a JOIN participants p ON p.id = a.receiver_id
         WHERE a.event_id = ? AND a.draw_version = ? AND a.giver_id = ?`,
      )
      .get(ev.id, ev.draw_version, me.id) as { aid: number; id: number; name: string } | undefined;
    if (!a) throw new AppError(404, 'not_drawn', 'O sorteio ainda não foi realizado');
    app.db
      .prepare('UPDATE assignments SET viewed_at = ? WHERE id = ? AND viewed_at IS NULL')
      .run(app.clock.now().toISOString(), a.aid);
    const wishes = (
      app.db
        .prepare('SELECT id, title, link, photo_path, position FROM wishes WHERE participant_id = ? ORDER BY position, id')
        .all(a.id) as Array<{ id: number; title: string; link: string | null; photo_path: string | null; position: number }>
    ).map((w) => ({
      id: w.id,
      title: w.title,
      link: w.link,
      photoUrl: w.photo_path ? `/api/photos/${w.id}` : null,
      position: w.position,
    }));
    return { receiver: { id: a.id, name: a.name, wishes }, drawVersion: ev.draw_version };
  });
}
