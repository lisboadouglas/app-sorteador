import type { FastifyInstance } from 'fastify';
import {
  MAX_PIN_ATTEMPTS,
  PIN_RESET_TTL_MINUTES,
  participantForgotPinSchema,
  participantLoginSchema,
  participantRegisterSchema,
  participantResetPinSchema,
} from '@amigo/shared';
import { signupClosesAt } from '../../lib/deadline.js';
import { AppError, parseWith } from '../../lib/errors.js';
import { assertValidName, normalizeName } from '../../lib/names.js';
import { insertParticipantIfOpen } from './service.js';
import { hashSecret, hashToken, randomToken, verifySecret } from '../../lib/hash.js';
import { createSession, requireParticipant, revokeSession } from '../../lib/session.js';
import { escapeHtml, participantPinReset, type EmailContent } from '../mail/templates.js';
import { sendMailSafe, sendMailWithRetry } from '../mail/send.js';

interface EventRow {
  id: number;
  name: string;
  description: string | null;
  event_date: string;
  gift_value: number | null;
  signup_deadline: string;
  public_token: string;
  drawn_at: string | null;
}

interface ParticipantRow {
  id: number;
  name: string;
  email: string;
  pin_hash: string;
  is_organizer: number;
  session_version: number;
}

/** Per-recipient throttle: reset tokens live 1h, so unexpired tokens = mails sent in the last hour. */
const MAX_RESET_EMAILS_PER_HOUR = 3;

/** Successive lockouts last 15 min, then 1 h (cap, so a third party cannot keep a victim out for long). Reset by a correct login or a PIN reset. */
const LOCK_MINUTES_BY_COUNT = [15, 60] as const;

function lockedEmail(eventName: string, minutes: number): EmailContent {
  const duration = minutes >= 60 ? `${minutes / 60} hora(s)` : `${minutes} minutos`;
  const text = `Houve várias tentativas de entrar com o seu nome no amigo oculto "${eventName}" com o PIN errado. Por segurança, o acesso foi bloqueado por ${duration}. Se foi você, aguarde ou use "Esqueci meu PIN". Se não foi, fale com o organizador do evento, que pode ajudar.`;
  return {
    subject: 'Acesso bloqueado temporariamente',
    text,
    html: `<p>${escapeHtml(text)}</p>`,
  };
}

let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashSecret('0000'));

const limit = (app: FastifyInstance, max: number) => ({
  rateLimit: { max: app.config.nodeEnv === 'test' ? app.config.rateLimitMax : max, timeWindow: '1 minute' },
});

export default async function participantRoutes(app: FastifyInstance): Promise<void> {
  const nowIso = () => app.clock.now().toISOString();

  function findEvent(token: string): EventRow {
    const ev = app.db
      .prepare(
        'SELECT id, name, description, event_date, gift_value, signup_deadline, public_token, drawn_at FROM events WHERE public_token = ?',
      )
      .get(token) as EventRow | undefined;
    if (!ev) throw new AppError(404, 'not_found', 'Evento não encontrado');
    return ev;
  }

  /** Open = not drawn and now <= end of the signup_deadline day (America/Sao_Paulo). */
  const isOpen = (ev: EventRow) => ev.drawn_at === null && app.clock.now().getTime() <= signupClosesAt(ev.signup_deadline).getTime();

  app.get('/api/public/events/:token', async (request) => {
    const ev = findEvent((request.params as { token: string }).token);
    return {
      name: ev.name,
      description: ev.description,
      eventDate: ev.event_date,
      giftValue: ev.gift_value,
      signupDeadline: ev.signup_deadline,
      open: isOpen(ev),
      drawn: ev.drawn_at !== null,
    };
  });

  app.post('/api/public/events/:token/participants', { config: limit(app, 10) }, async (request, reply) => {
    const ev = findEvent((request.params as { token: string }).token);
    const { name, email, pin } = parseWith(participantRegisterSchema, request.body);
    assertValidName(name);
    if (!isOpen(ev)) throw new AppError(403, 'signup_closed', 'As inscrições deste evento estão encerradas');
    const pinHash = await hashSecret(pin);
    const result = insertParticipantIfOpen(app.db, app.clock, { eventId: ev.id, name, email, pinHash, isOrganizer: false });
    if (!result.ok) {
      if (result.reason === 'full') throw new AppError(409, 'event_full', 'Este evento atingiu o limite de participantes');
      if (result.reason === 'name_taken') throw new AppError(409, 'name_taken', 'Já existe um participante com esse nome');
      throw new AppError(403, 'signup_closed', 'As inscrições deste evento estão encerradas');
    }
    const id = result.id;
    const stored = app.db.prepare('SELECT name FROM participants WHERE id = ?').get(id) as { name: string };
    createSession(reply, app, { kind: 'participant', id, eventId: ev.id });
    return reply.status(201).send({ participant: { id, name: stored.name, email, isOrganizer: false } });
  });

  app.post('/api/public/events/:token/login', { config: limit(app, 10) }, async (request, reply) => {
    const ev = findEvent((request.params as { token: string }).token);
    const { name, pin } = parseWith(participantLoginSchema, request.body);
    const invalid = () => new AppError(401, 'invalid_credentials', 'Nome ou PIN incorretos');
    const lockedError = (id: number) => {
      const cur = app.db.prepare('SELECT locked_until FROM participants WHERE id = ?').get(id) as { locked_until: string | null };
      return new AppError(423, 'locked', 'Muitas tentativas. Tente novamente mais tarde.', { lockedUntil: cur.locked_until });
    };
    const row = app.db
      .prepare('SELECT id, name, email, pin_hash, is_organizer, session_version FROM participants WHERE event_id = ? AND name_key = ?')
      .get(ev.id, normalizeName(name)) as ParticipantRow | undefined;
    if (!row) {
      await verifySecret(pin, await getDummyHash());
      throw invalid();
    }

    // Reserve the attempt atomically BEFORE the (slow) argon2 verification.
    const now = nowIso();
    const { lock_count: lockCount } = app.db.prepare('SELECT lock_count FROM participants WHERE id = ?').get(row.id) as {
      lock_count: number;
    };
    const lockMinutes = LOCK_MINUTES_BY_COUNT[Math.min(lockCount, LOCK_MINUTES_BY_COUNT.length - 1)]!;
    const until = new Date(app.clock.now().getTime() + lockMinutes * 60_000).toISOString();
    app.db
      .prepare('UPDATE participants SET failed_attempts = 0, locked_until = NULL WHERE id = ? AND locked_until IS NOT NULL AND locked_until <= ?')
      .run(row.id, now);
    const reserved = app.db
      .prepare(
        `UPDATE participants SET failed_attempts = failed_attempts + 1,
           locked_until = CASE WHEN failed_attempts + 1 >= ? THEN ? ELSE locked_until END,
           lock_count = CASE WHEN failed_attempts + 1 >= ? THEN lock_count + 1 ELSE lock_count END
         WHERE id = ? AND locked_until IS NULL AND failed_attempts < ?
         RETURNING failed_attempts, locked_until`,
      )
      .get(MAX_PIN_ATTEMPTS, until, MAX_PIN_ATTEMPTS, row.id, MAX_PIN_ATTEMPTS) as { failed_attempts: number; locked_until: string | null } | undefined;
    if (!reserved) throw lockedError(row.id);
    const lockedByMe = reserved.locked_until === until;

    if (!(await verifySecret(pin, row.pin_hash))) {
      if (lockedByMe) {
        app.log.info({ lockCount: lockCount + 1, lockMinutes }, 'participant locked after repeated wrong PINs');
        void sendMailWithRetry(app, row.email, lockedEmail(ev.name, lockMinutes));
        throw lockedError(row.id);
      }
      throw invalid();
    }
    // Synchronous from here: a lock set by another attempt while we were verifying still rejects us.
    const cur = app.db.prepare('SELECT locked_until, session_version FROM participants WHERE id = ?').get(row.id) as
      | { locked_until: string | null; session_version: number }
      | undefined;
    // A PIN reset that completed while we verified makes this login stale.
    if (!cur || cur.session_version !== row.session_version) throw invalid();
    if (cur.locked_until !== null && cur.locked_until > nowIso() && !(lockedByMe && cur.locked_until === until)) {
      throw lockedError(row.id);
    }
    app.db.prepare('UPDATE participants SET failed_attempts = 0, locked_until = NULL, lock_count = 0 WHERE id = ?').run(row.id);
    createSession(reply, app, { kind: 'participant', id: row.id, eventId: ev.id });
    return reply.send({ participant: { id: row.id, name: row.name, email: row.email, isOrganizer: row.is_organizer === 1 } });
  });

  app.post('/api/public/events/:token/forgot-pin', { config: limit(app, 5) }, async (request, reply) => {
    const ev = findEvent((request.params as { token: string }).token);
    const { email } = parseWith(participantForgotPinSchema, request.body);
    const rows = app.db.prepare('SELECT id FROM participants WHERE event_id = ? AND lower(email) = ?').all(ev.id, email) as {
      id: number;
    }[];
    for (const p of rows) {
      const recent = (
        app.db
          .prepare("SELECT COUNT(*) AS n FROM tokens WHERE kind = 'pin_reset' AND subject_id = ? AND expires_at > ?")
          .get(p.id, nowIso()) as { n: number }
      ).n;
      if (recent >= MAX_RESET_EMAILS_PER_HOUR) continue;
      const token = randomToken();
      const expires = new Date(app.clock.now().getTime() + PIN_RESET_TTL_MINUTES * 60_000).toISOString();
      app.db
        .prepare("INSERT INTO tokens (kind, token_hash, subject_id, expires_at) VALUES ('pin_reset', ?, ?, ?)")
        .run(hashToken(token), p.id, expires);
      const link = `${app.config.baseUrl}/e/${ev.public_token}/redefinir-pin?token=${token}`;
      void sendMailSafe(app, email, participantPinReset({ eventName: ev.name, link }));
    }
    return reply.status(204).send();
  });

  app.post('/api/public/events/:token/reset-pin', { config: limit(app, 10) }, async (request, reply) => {
    const ev = findEvent((request.params as { token: string }).token);
    const { token, pin } = parseWith(participantResetPinSchema, request.body);
    const pinHash = await hashSecret(pin);
    const invalid = () => new AppError(400, 'invalid_token', 'Link inválido ou expirado');
    const row = app.db
      .prepare(
        "SELECT t.id AS id, t.subject_id AS subject_id, t.expires_at AS expires_at, t.used_at AS used_at, p.event_id AS event_id FROM tokens t JOIN participants p ON p.id = t.subject_id WHERE t.kind = 'pin_reset' AND t.token_hash = ?",
      )
      .get(hashToken(token)) as
      | { id: number; subject_id: number; expires_at: string; used_at: string | null; event_id: number }
      | undefined;
    const now = nowIso();
    if (!row || row.event_id !== ev.id || row.used_at !== null || row.expires_at <= now) throw invalid();
    const used = app.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
    if (used.changes !== 1) throw invalid();
    app.db.prepare("UPDATE tokens SET used_at = ? WHERE kind = 'pin_reset' AND subject_id = ? AND used_at IS NULL").run(now, row.subject_id);
    app.db
      .prepare(
        'UPDATE participants SET pin_hash = ?, failed_attempts = 0, locked_until = NULL, lock_count = 0, session_version = session_version + 1 WHERE id = ?',
      )
      .run(pinHash, row.subject_id);
    return reply.status(204).send();
  });

  app.get('/api/me', { preHandler: requireParticipant }, async (request) => {
    const p = request.participant!;
    const row = app.db.prepare('SELECT id, name, email, is_organizer FROM participants WHERE id = ?').get(p.id) as {
      id: number;
      name: string;
      email: string;
      is_organizer: number;
    };
    const ev = app.db
      .prepare(
        'SELECT id, name, description, event_date, gift_value, signup_deadline, public_token, drawn_at FROM events WHERE id = ?',
      )
      .get(p.eventId) as EventRow;
    return {
      participant: { id: row.id, name: row.name, email: row.email, isOrganizer: row.is_organizer === 1 },
      event: {
        name: ev.name,
        description: ev.description,
        eventDate: ev.event_date,
        giftValue: ev.gift_value,
        signupDeadline: ev.signup_deadline,
        drawn: ev.drawn_at !== null,
        publicToken: ev.public_token,
      },
    };
  });

  app.post('/api/me/logout', async (request, reply) => {
    revokeSession(request, reply, 'participant');
    return reply.status(204).send();
  });
}
