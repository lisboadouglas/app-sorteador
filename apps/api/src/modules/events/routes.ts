import type { FastifyInstance } from 'fastify';
import {
  eventCreateSchema,
  eventUpdateSchema,
  exclusionPairSchema,
  isSignupDeadlineValid,
  maxSignupDeadline,
  participantRegisterSchema,
} from '@amigo/shared';
import { createSession, requireOrganizer } from '../../lib/session.js';
import { assertValidName } from '../../lib/names.js';
import { AppError, parseWith } from '../../lib/errors.js';
import { hashSecret, hashToken, randomToken } from '../../lib/hash.js';
import { PIN_RESET_TTL_MINUTES } from '@amigo/shared';
import { MIN_RECEIVER_OPTIONS, drawAssignments, validateExclusions } from '../draw/algorithm.js';
import { MIN_PARTICIPANTS } from '@amigo/shared';
import { drawDoneEmail, drawRedoneEmail, participantPinReset } from '../mail/templates.js';
import { sendMailSafe, sendMailWithRetry } from '../mail/send.js';
import { insertParticipantIfOpen } from '../participants/service.js';
import { deleteEventFiles, deleteParticipantFiles } from '../wishes/files.js';
import { createSendLimiter, eventStatus, getOwnedEvent, parseId, serializeEvent, type EventRow } from './service.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Test seam: deterministic rng for the draw. Undefined in production (Math.random). */
    drawRng?: () => number;
  }
}

interface ParticipantRow {
  id: number;
  name: string;
  email: string;
}

const today = (app: FastifyInstance) => app.clock.now().toISOString().slice(0, 10);
/** Current calendar date in Brasilia (fixed UTC-3, no DST). */
const todayBrasilia = (app: FastifyInstance) => new Date(app.clock.now().getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

/** Throws the right 422 unless the COMPLETE exclusion set is acceptable for these participants. */
function assertExclusionsValid(ids: number[], exclusions: ReadonlyArray<readonly [number, number]>): void {
  const v = validateExclusions(ids, exclusions);
  if (v.ok) return;
  if (v.reason === 'too_few_participants') {
    throw new AppError(422, 'too_few_participants', `São necessários pelo menos ${MIN_PARTICIPANTS} participantes`);
  }
  if (v.reason === 'too_many_per_person') {
    throw new AppError(422, 'exclusions_too_restrictive', 'Cada pessoa pode ter no máximo uma restrição (exclusão).');
  }
  throw new AppError(
    422,
    'exclusions_too_restrictive',
    `Cada pessoa precisa ter ao menos ${MIN_RECEIVER_OPTIONS} pessoas possíveis de tirar. Remova alguma exclusão.`,
  );
}

const HOUR_MS = 3_600_000;

function assertDeadlineNotPast(app: FastifyInstance, deadline: string): void {
  if (deadline < todayBrasilia(app)) {
    throw new AppError(422, 'validation_error', 'O prazo de cadastro não pode estar no passado', [
      { path: 'signupDeadline', message: 'Prazo no passado' },
    ]);
  }
}

function assertDeadline(eventDate: string, deadline: string): void {
  if (!isSignupDeadlineValid(eventDate, deadline)) {
    throw new AppError(
      422,
      'validation_error',
      `O prazo de cadastro deve ser até ${maxSignupDeadline(eventDate)} (5 dias antes do evento)`,
      [{ path: 'signupDeadline', message: 'Prazo inválido' }],
    );
  }
}

function assertNotPast(app: FastifyInstance, eventDate: string): void {
  if (eventDate < today(app)) {
    throw new AppError(422, 'validation_error', 'A data do evento não pode estar no passado', [
      { path: 'eventDate', message: 'Data no passado' },
    ]);
  }
}

export default async function (app: FastifyInstance) {
  // In-memory e-mail limits (reset when the server restarts); expired/old keys are cleaned up automatically.
  const limiter = createSendLimiter(app);
  const assertUnderLimit = (key: string, max: number, windowMs: number, message: string): void => {
    if (limiter.isLimited(key, max, windowMs)) throw new AppError(429, 'rate_limited', message);
  };
  const recordSend = (key: string, windowMs: number): void => limiter.record(key, windowMs);

  const guard = { preHandler: requireOrganizer };
  const orgId = (req: { organizer?: { id: number } }) => req.organizer!.id;

  const loadParticipants = (eventId: number) =>
    app.db.prepare('SELECT id, name, email FROM participants WHERE event_id = ? ORDER BY id').all(eventId) as ParticipantRow[];

  // ---- CRUD ----
  app.post('/api/events', guard, async (req, reply) => {
    const body = parseWith(eventCreateSchema, req.body);
    assertNotPast(app, body.eventDate);
    assertDeadlineNotPast(app, body.signupDeadline);
    const token = randomToken(16);
    const info = app.db
      .prepare(
        'INSERT INTO events(organizer_id,name,description,event_date,gift_value,signup_deadline,public_token) VALUES(?,?,?,?,?,?,?)',
      )
      .run(orgId(req), body.name, body.description ?? null, body.eventDate, body.giftValue ?? null, body.signupDeadline, token);
    const ev = getOwnedEvent(app, orgId(req), Number(info.lastInsertRowid));
    return reply.status(201).send(serializeEvent(app, ev));
  });

  app.get('/api/events', guard, async (req) => {
    const rows = app.db
      .prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY event_date DESC, id DESC')
      .all(orgId(req)) as EventRow[];
    return rows.map((r) => serializeEvent(app, r));
  });

  app.get<{ Params: { id: string } }>('/api/events/:id', guard, async (req) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    const nowIso = app.clock.now().toISOString();
    const participants = app.db
      .prepare(
        `SELECT p.id, p.name, p.email, p.is_organizer AS isOrg, p.locked_until AS lockedUntil,
           (SELECT COUNT(*) FROM wishes w WHERE w.participant_id = p.id) AS wishCount,
           EXISTS(SELECT 1 FROM assignments a WHERE a.giver_id = p.id AND a.draw_version = ? AND a.viewed_at IS NOT NULL) AS viewed
         FROM participants p WHERE p.event_id = ? ORDER BY p.id`,
      )
      .all(ev.draw_version, ev.id) as Array<{
      id: number;
      name: string;
      email: string;
      isOrg: number;
      lockedUntil: string | null;
      wishCount: number;
      viewed: number;
    }>;
    const exclusions = app.db
      .prepare('SELECT id, a_id AS aId, b_id AS bId FROM exclusions WHERE event_id = ? ORDER BY id')
      .all(ev.id);
    return {
      ...serializeEvent(app, ev),
      participants: participants.map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        isOrganizer: p.isOrg === 1,
        wishCount: p.wishCount,
        viewedResult: p.viewed === 1,
        locked: p.lockedUntil !== null && p.lockedUntil > nowIso,
      })),
      exclusions,
    };
  });

  app.patch<{ Params: { id: string } }>('/api/events/:id', guard, async (req) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    if (ev.drawn_at) throw new AppError(409, 'already_drawn', 'O sorteio já foi realizado');
    const body = parseWith(eventUpdateSchema, req.body);
    const merged = {
      name: body.name ?? ev.name,
      description: body.description !== undefined ? body.description : ev.description,
      eventDate: body.eventDate ?? ev.event_date,
      giftValue: body.giftValue !== undefined ? body.giftValue : ev.gift_value,
      signupDeadline: body.signupDeadline ?? ev.signup_deadline,
    };
    if (body.eventDate !== undefined && body.eventDate !== ev.event_date) assertNotPast(app, merged.eventDate);
    assertDeadline(merged.eventDate, merged.signupDeadline);
    if (merged.signupDeadline !== ev.signup_deadline) assertDeadlineNotPast(app, merged.signupDeadline);
    app.db
      .prepare('UPDATE events SET name=?, description=?, event_date=?, gift_value=?, signup_deadline=? WHERE id=?')
      .run(merged.name, merged.description ?? null, merged.eventDate, merged.giftValue ?? null, merged.signupDeadline, ev.id);
    return serializeEvent(app, getOwnedEvent(app, orgId(req), ev.id));
  });

  app.delete<{ Params: { id: string } }>('/api/events/:id', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    await deleteEventFiles(app, ev.id);
    app.db.prepare('DELETE FROM events WHERE id = ?').run(ev.id);
    return reply.status(204).send();
  });

  // ---- participants ----
  app.delete<{ Params: { id: string; pid: string } }>('/api/events/:id/participants/:pid', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    const pid = parseId(req.params.pid);
    const p = app.db.prepare('SELECT id FROM participants WHERE id = ? AND event_id = ?').get(pid, ev.id);
    if (!p) throw new AppError(404, 'not_found', 'Participante não encontrado');
    await deleteParticipantFiles(app, pid);
    // Cascades wishes, exclusions and assignments (as giver or receiver).
    app.db.prepare('DELETE FROM participants WHERE id = ?').run(pid);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string; pid: string } }>('/api/events/:id/participants/:pid/reset-pin', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    const p = app.db
      .prepare('SELECT id, name, email FROM participants WHERE id = ? AND event_id = ?')
      .get(parseId(req.params.pid), ev.id) as ParticipantRow | undefined;
    if (!p) throw new AppError(404, 'not_found', 'Participante não encontrado');
    const limitKey = `reset-pin:${p.id}`;
    assertUnderLimit(limitKey, 3, HOUR_MS, 'Limite de 3 e-mails de redefinição por hora para este participante. Tente mais tarde.');
    recordSend(limitKey, HOUR_MS);
    const token = randomToken();
    const expires = new Date(app.clock.now().getTime() + PIN_RESET_TTL_MINUTES * 60_000).toISOString();
    app.db
      .prepare("INSERT INTO tokens(kind,token_hash,subject_id,expires_at) VALUES('pin_reset',?,?,?)")
      .run(hashToken(token), p.id, expires);
    const link = `${app.config.baseUrl}/e/${ev.public_token}/redefinir-pin?token=${token}`;
    await sendMailSafe(app, p.email, participantPinReset({ eventName: ev.name, link }));
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/events/:id/participate', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    if (ev.drawn_at) throw new AppError(403, 'signup_closed', 'O sorteio já foi realizado');
    const body = parseWith(participantRegisterSchema, req.body);
    assertValidName(body.name);
    const exists = app.db.prepare('SELECT 1 FROM participants WHERE event_id = ? AND is_organizer = 1').get(ev.id);
    if (exists) throw new AppError(409, 'already_participating', 'Você já participa deste evento');
    const pinHash = await hashSecret(body.pin);
    const res = insertParticipantIfOpen(app.db, app.clock, {
      eventId: ev.id,
      name: body.name,
      email: body.email,
      pinHash,
      isOrganizer: true,
    });
    if (!res.ok) {
      if (res.reason === 'closed') throw new AppError(403, 'signup_closed', 'O cadastro está encerrado');
      if (res.reason === 'name_taken') throw new AppError(409, 'name_taken', 'Já existe um participante com esse nome');
      if (res.reason === 'full') throw new AppError(409, 'event_full', 'Este evento atingiu o limite de participantes');
      throw new AppError(409, 'already_participating', 'Você já participa deste evento');
    }
    createSession(reply, app, { kind: 'participant', id: res.id, eventId: ev.id });
    return reply.status(201).send({ participant: { id: res.id, name: body.name, email: body.email, isOrganizer: true } });
  });

  // ---- exclusions ----
  const exclusionRows = (eventId: number) =>
    app.db.prepare('SELECT id, a_id AS aId, b_id AS bId FROM exclusions WHERE event_id = ? ORDER BY id').all(eventId);

  const assertExclusionsEditable = (ev: EventRow) => {
    if (eventStatus(app, ev) === 'drawn') {
      throw new AppError(409, 'already_drawn', 'As exclusões não podem ser alteradas após o sorteio');
    }
  };

  app.get<{ Params: { id: string } }>('/api/events/:id/exclusions', guard, async (req) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    return exclusionRows(ev.id);
  });

  app.post<{ Params: { id: string } }>('/api/events/:id/exclusions', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    assertExclusionsEditable(ev);
    const { aId, bId } = parseWith(exclusionPairSchema, req.body);
    const count = (app.db
      .prepare('SELECT COUNT(*) AS c FROM participants WHERE event_id = ? AND id IN (?, ?)')
      .get(ev.id, aId, bId) as { c: number }).c;
    if (count !== 2) throw new AppError(404, 'not_found', 'Participante não encontrado');
    const dup = app.db
      .prepare(
        'SELECT 1 FROM exclusions WHERE event_id = ? AND ((a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?))',
      )
      .get(ev.id, aId, bId, bId, aId);
    if (dup) throw new AppError(409, 'exclusion_exists', 'Essa exclusão já existe');
    const existing = (
      app.db.prepare('SELECT a_id, b_id FROM exclusions WHERE event_id = ?').all(ev.id) as Array<{ a_id: number; b_id: number }>
    ).map((x) => [x.a_id, x.b_id] as const);
    const ids = loadParticipants(ev.id).map((p) => p.id);
    assertExclusionsValid(ids, [...existing, [aId, bId]]);
    const info = app.db.prepare('INSERT INTO exclusions(event_id,a_id,b_id) VALUES(?,?,?)').run(ev.id, aId, bId);
    return reply.status(201).send({ id: Number(info.lastInsertRowid), aId, bId });
  });

  app.delete<{ Params: { id: string; xid: string } }>('/api/events/:id/exclusions/:xid', guard, async (req, reply) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    assertExclusionsEditable(ev);
    const info = app.db
      .prepare('DELETE FROM exclusions WHERE id = ? AND event_id = ?')
      .run(parseId(req.params.xid), ev.id);
    if (info.changes === 0) throw new AppError(404, 'not_found', 'Exclusão não encontrada');
    return reply.status(204).send();
  });

  // ---- draw / redraw ----
  const pendingMail = new Set<Promise<unknown>>();
  app.addHook('onClose', async () => {
    await Promise.allSettled([...pendingMail]);
  });

  const queueDrawEmails = (ev: EventRow, recipients: ParticipantRow[], redraw: boolean): void => {
    const template = redraw ? drawRedoneEmail : drawDoneEmail;
    const link = `${app.config.baseUrl}/e/${ev.public_token}`;
    const job = Promise.all(
      recipients.map((p) =>
        sendMailWithRetry(
          app,
          p.email,
          template({ participantName: p.name, eventName: ev.name, eventDate: ev.event_date, giftValue: ev.gift_value, link }),
        ),
      ),
    ).then((results) => {
      const failed = results.filter((ok) => !ok).length;
      app.log.info({ eventId: ev.id, sent: results.length - failed, failed }, 'draw e-mails finished');
    });
    pendingMail.add(job);
    void job.finally(() => pendingMail.delete(job));
  };

  const runDraw = (ev: EventRow, redraw: boolean) => {
    const nextVersion = ev.draw_version + 1;
    const drawnAt = app.clock.now().toISOString();

    const commit = app.db.transaction((): ParticipantRow[] => {
      // Everything is loaded inside the (synchronous) transaction so the set cannot change under us.
      const participants = loadParticipants(ev.id);
      const exclusions = (
        app.db.prepare('SELECT a_id, b_id FROM exclusions WHERE event_id = ?').all(ev.id) as Array<{ a_id: number; b_id: number }>
      ).map((x) => [x.a_id, x.b_id] as const);
      const ids = participants.map((p) => p.id);
      assertExclusionsValid(ids, exclusions);
      const result = drawAssignments({ participantIds: ids, exclusions, rng: app.drawRng });
      if (!result.ok) {
        if (result.reason === 'too_few') {
          throw new AppError(422, 'too_few_participants', 'São necessários pelo menos 3 participantes');
        }
        throw new AppError(409, 'draw_impossible', 'Não é possível sortear com as exclusões atuais');
      }
      app.db.prepare('DELETE FROM assignments WHERE event_id = ?').run(ev.id);
      const ins = app.db.prepare('INSERT INTO assignments(event_id,giver_id,receiver_id,draw_version) VALUES(?,?,?,?)');
      for (const pair of result.pairs) ins.run(ev.id, pair.giverId, pair.receiverId, nextVersion);
      app.db.prepare('UPDATE events SET drawn_at = ?, draw_version = ? WHERE id = ?').run(drawnAt, nextVersion, ev.id);
      return participants;
    });
    const participants = commit();
    queueDrawEmails(ev, participants, redraw);
    return { drawnAt, drawVersion: nextVersion };
  };

  app.post<{ Params: { id: string } }>('/api/events/:id/draw', guard, async (req) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    if (ev.drawn_at) throw new AppError(409, 'already_drawn', 'O sorteio já foi realizado');
    return runDraw(ev, false);
  });

  app.post<{ Params: { id: string } }>('/api/events/:id/redraw', guard, async (req) => {
    const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
    if (eventStatus(app, ev) === 'open') throw new AppError(409, 'not_drawn', 'O sorteio ainda não foi realizado');
    const key = `redraw:${ev.id}`;
    assertUnderLimit(key, 5, 24 * HOUR_MS, 'Limite de 5 novos sorteios por dia para este evento. Tente novamente amanhã.');
    const result = runDraw(ev, true);
    recordSend(key, 24 * HOUR_MS);
    return result;
  });

  app.post<{ Params: { id: string }; Body?: { participantId?: unknown } }>(
    '/api/events/:id/resend-draw-emails',
    { ...guard, config: { rateLimit: { max: 2, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const ev = getOwnedEvent(app, orgId(req), parseId(req.params.id));
      if (eventStatus(app, ev) !== 'drawn') throw new AppError(409, 'not_drawn', 'O sorteio ainda não foi realizado');
      const key = `resend:${ev.id}`;
      assertUnderLimit(key, 3, HOUR_MS, 'Limite de 3 reenvios por hora para este evento. Tente mais tarde.');
      let recipients = loadParticipants(ev.id);
      const raw = (req.body as { participantId?: unknown } | undefined | null)?.participantId;
      if (raw !== undefined && raw !== null) {
        const pid = typeof raw === 'number' ? raw : NaN;
        recipients = recipients.filter((p) => p.id === pid);
        if (recipients.length === 0) throw new AppError(404, 'not_found', 'Participante não encontrado');
      }
      recordSend(key, HOUR_MS);
      queueDrawEmails(ev, recipients, false);
      return reply.status(202).send({ queued: recipients.length });
    },
  );
}
