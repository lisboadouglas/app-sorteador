import type { FastifyInstance } from 'fastify';
import {
  EMAIL_VERIFY_TTL_HOURS,
  PASSWORD_RESET_TTL_MINUTES,
  organizerForgotSchema,
  organizerLoginSchema,
  organizerRegisterSchema,
  organizerResetSchema,
  organizerVerifySchema,
} from '@amigo/shared';
import { AppError, parseWith } from '../../lib/errors.js';
import { hashSecret, hashToken, randomToken, verifySecret } from '../../lib/hash.js';
import { createSession, revokeSession, requireOrganizer } from '../../lib/session.js';
import { organizerPasswordReset, organizerVerifyEmail } from '../mail/templates.js';
import { sendMailSafe } from '../mail/send.js';
import { createSendLimiter } from '../events/service.js';

interface OrganizerRow {
  id: number;
  email: string;
  password_hash: string;
  email_verified_at: string | null;
  session_version: number;
}

/** Per-recipient throttle: reset tokens live 1h, so unexpired tokens = mails sent in the last hour. */
const MAX_RESET_EMAILS_PER_HOUR = 3;

/** Verification mails per organizer while earlier tokens are still valid. */
const MAX_VERIFY_EMAILS_PER_WINDOW = 3;

/** Failed logins tolerated per e-mail address per hour (on top of the per-IP limit). */
const MAX_LOGIN_FAILURES_PER_HOUR = 50;

/** Wrong passwords tolerated per verification token before it is burned. */
const MAX_VERIFY_ATTEMPTS = 10;

// Real value hashed once so unknown-email logins cost the same as real ones.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashSecret('dummy-password-for-timing'));

/** Stricter limit than the global one; in tests the global limit applies so flows are not throttled. */
const limit = (app: FastifyInstance, max: number) => ({
  rateLimit: { max: app.config.nodeEnv === 'test' ? app.config.rateLimitMax : max, timeWindow: '1 minute' },
});

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  const loginFailures = createSendLimiter(app);
  const addMs = (ms: number) => new Date(app.clock.now().getTime() + ms).toISOString();

  function issueToken(kind: 'email_verify' | 'password_reset', subjectId: number, ttlMs: number, payload?: string): string {
    const token = randomToken();
    app.db
      .prepare('INSERT INTO tokens (kind, token_hash, subject_id, expires_at, payload) VALUES (?, ?, ?, ?, ?)')
      .run(kind, hashToken(token), subjectId, addMs(ttlMs), payload ?? null);
    return token;
  }

  /** Atomically consumes a valid, unused, unexpired token; returns its subject id or throws 400 invalid_token. */
  function consumeToken(kind: 'email_verify' | 'password_reset', token: string): { subjectId: number; payload: string | null } {
    const row = app.db
      .prepare('SELECT id, subject_id, expires_at, used_at, payload FROM tokens WHERE kind = ? AND token_hash = ?')
      .get(kind, hashToken(token)) as { id: number; subject_id: number; expires_at: string; used_at: string | null; payload: string | null } | undefined;
    const now = app.clock.now().toISOString();
    if (!row || row.used_at !== null || row.expires_at <= now) {
      throw new AppError(400, 'invalid_token', 'Link inválido ou expirado');
    }
    const res = app.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
    if (res.changes !== 1) throw new AppError(400, 'invalid_token', 'Link inválido ou expirado');
    app.db
      .prepare('UPDATE tokens SET used_at = ? WHERE kind = ? AND subject_id = ? AND used_at IS NULL')
      .run(now, kind, row.subject_id);
    return { subjectId: row.subject_id, payload: row.payload };
  }

  app.post('/api/organizers/register', { config: limit(app, 10) }, async (request, reply) => {
    const { email, password } = parseWith(organizerRegisterSchema, request.body);
    const passwordHash = await hashSecret(password);
    const existing = app.db.prepare('SELECT id, email_verified_at FROM organizers WHERE email = ?').get(email) as
      | { id: number; email_verified_at: string | null }
      | undefined;
    let organizerId: number | null = null;
    if (!existing) {
      try {
        organizerId = Number(
          app.db.prepare('INSERT INTO organizers (email, password_hash) VALUES (?, ?)').run(email, passwordHash).lastInsertRowid,
        );
      } catch (err) {
        if ((err as { code?: string }).code !== 'SQLITE_CONSTRAINT_UNIQUE') throw err;
      }
    } else if (existing.email_verified_at === null) {
      // Unverified account: never touch password_hash here. Each registration gets its own token carrying its
      // pending password hash; verifying requires that password, and the first success invalidates the others.
      organizerId = existing.id;
    }
    // Per-recipient throttle: unexpired verification tokens = mails sent within the TTL window.
    const pendingVerifications =
      organizerId === null
        ? 0
        : (app.db
            .prepare("SELECT COUNT(*) AS n FROM tokens WHERE kind = 'email_verify' AND subject_id = ? AND used_at IS NULL AND expires_at > ?")
            .get(organizerId, app.clock.now().toISOString()) as { n: number }).n;
    if (organizerId !== null && pendingVerifications < MAX_VERIFY_EMAILS_PER_WINDOW) {
      const token = issueToken('email_verify', organizerId, EMAIL_VERIFY_TTL_HOURS * 3600_000, passwordHash);
      const link = `${app.config.baseUrl}/verificar?token=${token}`;
      void sendMailSafe(app, email, organizerVerifyEmail({ link }));
    }
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/organizers/verify', { config: limit(app, 10) }, async (request, reply) => {
    const { token, password } = parseWith(organizerVerifySchema, request.body);
    const invalid = () => new AppError(400, 'invalid_token', 'Link inválido ou expirado');
    const now = app.clock.now().toISOString();
    const row = app.db
      .prepare("SELECT id, subject_id, payload FROM tokens WHERE kind = 'email_verify' AND token_hash = ? AND used_at IS NULL AND expires_at > ?")
      .get(hashToken(token), now) as { id: number; subject_id: number; payload: string | null } | undefined;
    // Reserve one password attempt for this token atomically before the slow hash check.
    const reserved = row?.payload
      ? app.db
          .prepare('UPDATE tokens SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL AND attempts < ? RETURNING attempts')
          .get(row.id, MAX_VERIFY_ATTEMPTS) as { attempts: number } | undefined
      : undefined;
    // Always run one hash verification (dummy when the token is unusable) so timing does not reveal validity.
    const ok = await verifySecret(password, reserved && row?.payload ? row.payload : await getDummyHash());
    if (!row || !reserved || !ok) {
      if (row && reserved && reserved.attempts >= MAX_VERIFY_ATTEMPTS) {
        app.db.prepare('UPDATE tokens SET used_at = ? WHERE id = ?').run(app.clock.now().toISOString(), row.id);
      }
      throw invalid();
    }
    // Synchronous from here: consume this token, then invalidate the organizer's other verification tokens.
    const used = app.db
      .prepare('UPDATE tokens SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .run(app.clock.now().toISOString(), row.id);
    if (used.changes !== 1) throw invalid();
    app.db
      .prepare("UPDATE tokens SET used_at = ? WHERE kind = 'email_verify' AND subject_id = ? AND used_at IS NULL")
      .run(app.clock.now().toISOString(), row.subject_id);
    app.db
      .prepare('UPDATE organizers SET email_verified_at = ?, password_hash = ? WHERE id = ? AND email_verified_at IS NULL')
      .run(app.clock.now().toISOString(), row.payload, row.subject_id);
    return reply.status(204).send();
  });

  app.post('/api/organizers/login', { config: limit(app, 10) }, async (request, reply) => {
    const { email, password } = parseWith(organizerLoginSchema, request.body);
    const failKey = `login:${email}`;
    if (loginFailures.isLimited(failKey, MAX_LOGIN_FAILURES_PER_HOUR, 3600_000)) {
      throw new AppError(429, 'too_many_attempts', 'Muitas tentativas. Tente novamente mais tarde ou redefina a senha.');
    }
    const row = app.db
      .prepare('SELECT id, email, password_hash, email_verified_at, session_version FROM organizers WHERE email = ?')
      .get(email) as OrganizerRow | undefined;
    const ok = await verifySecret(password, row ? row.password_hash : await getDummyHash());
    if (!row || !ok) loginFailures.record(failKey, 3600_000);
    if (!row || !ok) throw new AppError(401, 'invalid_credentials', 'E-mail ou senha incorretos');
    if (row.email_verified_at === null) {
      throw new AppError(403, 'email_not_verified', 'Confirme seu e-mail antes de entrar');
    }
    // Synchronous from here: a password reset that completed while we verified invalidates this login.
    const cur = app.db.prepare('SELECT session_version FROM organizers WHERE id = ?').get(row.id) as
      | { session_version: number }
      | undefined;
    if (!cur || cur.session_version !== row.session_version) {
      throw new AppError(401, 'invalid_credentials', 'E-mail ou senha incorretos');
    }
    createSession(reply, app, { kind: 'organizer', id: row.id });
    return reply.send({ organizer: { id: row.id, email: row.email } });
  });

  app.post('/api/organizers/logout', async (request, reply) => {
    revokeSession(request, reply, 'organizer');
    return reply.status(204).send();
  });

  app.get('/api/organizers/me', { preHandler: requireOrganizer }, async (request) => {
    const row = app.db.prepare('SELECT id, email FROM organizers WHERE id = ?').get(request.organizer!.id) as {
      id: number;
      email: string;
    };
    return { id: row.id, email: row.email };
  });

  app.post('/api/organizers/forgot', { config: limit(app, 5) }, async (request, reply) => {
    const { email } = parseWith(organizerForgotSchema, request.body);
    const row = app.db.prepare('SELECT id FROM organizers WHERE email = ?').get(email) as { id: number } | undefined;
    const recent = row
      ? (app.db
          .prepare("SELECT COUNT(*) AS n FROM tokens WHERE kind = 'password_reset' AND subject_id = ? AND expires_at > ?")
          .get(row.id, app.clock.now().toISOString()) as { n: number }).n
      : 0;
    if (row && recent < MAX_RESET_EMAILS_PER_HOUR) {
      const token = issueToken('password_reset', row.id, PASSWORD_RESET_TTL_MINUTES * 60_000);
      const link = `${app.config.baseUrl}/redefinir-senha?token=${token}`;
      void sendMailSafe(app, email, organizerPasswordReset({ link }));
    }
    return reply.status(204).send();
  });

  app.post('/api/organizers/reset', { config: limit(app, 10) }, async (request, reply) => {
    const { token, password } = parseWith(organizerResetSchema, request.body);
    const passwordHash = await hashSecret(password);
    const { subjectId: organizerId } = consumeToken('password_reset', token);
    app.db.prepare('UPDATE organizers SET password_hash = ?, session_version = session_version + 1 WHERE id = ?').run(passwordHash, organizerId);
    return reply.status(204).send();
  });
}
