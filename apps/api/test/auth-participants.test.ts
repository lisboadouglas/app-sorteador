import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { modules } from '../src/modules/index.js';
import { buildApp } from '../src/app.js';
import { createManualClock, type Clock } from '../src/lib/clock.js';
import { assertParticipantInEvent, requireParticipant } from '../src/lib/session.js';
import { createMemoryMailer, type MemoryMailer } from '../src/modules/mail/mailer.js';

let app: FastifyInstance;
let mailer: MemoryMailer;
let clock: Clock & { advance(ms: number): void; set(d: Date): void };

beforeEach(async () => {
  mailer = createMemoryMailer();
  clock = createManualClock(new Date('2030-01-01T12:00:00.000Z')) as typeof clock;
  app = await buildApp({ config: { dataDir: ':memory:' }, mailer, clock });
});
afterEach(async () => {
  await app.close();
});

const flush = () => new Promise((r) => setImmediate(r));
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers });
const cookieHeader = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
const tokenFrom = (msg: { text: string }) => /token=([A-Za-z0-9_-]+)/.exec(msg.text)![1]!;

async function registerOrganizer(email = 'org@example.com', password = 'senha-segura-1') {
  const res = await post('/api/organizers/register', { email, password });
  await flush();
  return res;
}
async function verifiedOrganizerCookie(email = 'org@example.com', password = 'senha-segura-1') {
  await registerOrganizer(email, password);
  const token = tokenFrom(mailer.sent.at(-1)!);
  await post('/api/organizers/verify', { token, password });
  return post('/api/organizers/login', { email, password });
}
function createEvent(token: string, deadline = '2030-01-10', organizerId = 1) {
  app.db.prepare("INSERT OR IGNORE INTO organizers (id, email, password_hash) VALUES (?, ?, 'x')").run(organizerId, `o${organizerId}@x.com`);
  const r = app.db
    .prepare('INSERT INTO events (organizer_id, name, event_date, signup_deadline, public_token) VALUES (?, ?, ?, ?, ?)')
    .run(organizerId, `Evento ${token}`, '2030-01-20', deadline, token);
  return Number(r.lastInsertRowid);
}

describe('organizer auth', () => {
  it('register -> verify -> login -> me -> logout', async () => {
    const reg = await registerOrganizer();
    expect(reg.statusCode).toBe(201);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe('org@example.com');
    expect(mailer.sent[0]!.text).toContain('/verificar?token=');

    const early = await post('/api/organizers/login', { email: 'org@example.com', password: 'senha-segura-1' });
    expect(early.statusCode).toBe(403);
    expect(early.json().code).toBe('email_not_verified');

    const token = tokenFrom(mailer.sent[0]!);
    const stored = app.db.prepare('SELECT token_hash FROM tokens').get() as { token_hash: string };
    expect(stored.token_hash).not.toContain(token);
    expect((await post('/api/organizers/verify', { token, password: 'senha-segura-1' })).statusCode).toBe(204);
    expect((await post('/api/organizers/verify', { token, password: 'senha-segura-1' })).json().code).toBe('invalid_token');

    const login = await post('/api/organizers/login', { email: 'ORG@example.com ', password: 'senha-segura-1' });
    expect(login.statusCode).toBe(200);
    expect(login.json().organizer.email).toBe('org@example.com');
    const c = login.cookies.find((x) => x.name === 'org_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');

    const me = await app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie: cookieHeader(login) } });
    expect(me.json()).toEqual({ id: 1, email: 'org@example.com' });
    const out = await post('/api/organizers/logout', {});
    expect(out.statusCode).toBe(204);
  });

  it('rejects wrong credentials, unknown email and weak passwords; never leaks existence', async () => {
    await verifiedOrganizerCookie();
    const wrong = await post('/api/organizers/login', { email: 'org@example.com', password: 'errada-errada' });
    const unknown = await post('/api/organizers/login', { email: 'nobody@example.com', password: 'errada-errada' });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
    expect((await post('/api/organizers/register', { email: 'a@b.com', password: 'curta' })).statusCode).toBe(422);

    mailer.clear();
    const dup = await registerOrganizer();
    expect(dup.statusCode).toBe(201);
    expect(mailer.sent).toHaveLength(0);
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM organizers').get()).toEqual({ n: 1 });
  });

  it('requireOrganizer returns 401 without session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/organizers/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('unauthenticated');
    const forged = await app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie: 'org_session=organizer.1.0.9999999999999' } });
    expect(forged.statusCode).toBe(401);
  });

  it('session expires after 14 days', async () => {
    const login = await verifiedOrganizerCookie();
    const headers = { cookie: cookieHeader(login) };
    clock.advance(13 * 24 * 3600_000);
    expect((await app.inject({ method: 'GET', url: '/api/organizers/me', headers })).statusCode).toBe(200);
    clock.advance(2 * 24 * 3600_000);
    expect((await app.inject({ method: 'GET', url: '/api/organizers/me', headers })).statusCode).toBe(401);
  });

  it('forgot/reset flow: single use, new password works, old does not', async () => {
    await verifiedOrganizerCookie();
    mailer.clear();
    expect((await post('/api/organizers/forgot', { email: 'nobody@example.com' })).statusCode).toBe(204);
    await flush();
    expect(mailer.sent).toHaveLength(0);
    expect((await post('/api/organizers/forgot', { email: 'org@example.com' })).statusCode).toBe(204);
    await flush();
    expect(mailer.sent[0]!.text).toContain('/redefinir-senha?token=');
    const token = tokenFrom(mailer.sent[0]!);
    expect((await post('/api/organizers/reset', { token, password: 'curta' })).statusCode).toBe(422);
    expect((await post('/api/organizers/reset', { token, password: 'nova-senha-123' })).statusCode).toBe(204);
    expect((await post('/api/organizers/reset', { token, password: 'outra-senha-123' })).json().code).toBe('invalid_token');
    expect((await post('/api/organizers/login', { email: 'org@example.com', password: 'senha-segura-1' })).statusCode).toBe(401);
    expect((await post('/api/organizers/login', { email: 'org@example.com', password: 'nova-senha-123' })).statusCode).toBe(200);
  });

  it('expired tokens are rejected', async () => {
    await registerOrganizer();
    const token = tokenFrom(mailer.sent[0]!);
    clock.advance(25 * 3600_000);
    expect((await post('/api/organizers/verify', { token, password: 'senha-segura-1' })).json().code).toBe('invalid_token');

    await post('/api/organizers/forgot', { email: 'org@example.com' });
    await flush();
    const reset = tokenFrom(mailer.sent.at(-1)!);
    clock.advance(61 * 60_000);
    expect((await post('/api/organizers/reset', { token: reset, password: 'nova-senha-123' })).statusCode).toBe(400);
  });
});

describe('participants', () => {
  const join = (token: string, name = 'Ana', pin = '1234', email = 'ana@example.com') =>
    post(`/api/public/events/${token}/participants`, { name, email, pin });
  const login = (token: string, name: string, pin: string) => post(`/api/public/events/${token}/login`, { name, pin });

  it('public info, register, /me, logout', async () => {
    createEvent('tok-a-0123456789abcdef');
    const info = await app.inject({ method: 'GET', url: '/api/public/events/tok-a-0123456789abcdef' });
    expect(info.json()).toMatchObject({ open: true, drawn: false, signupDeadline: '2030-01-10' });
    expect((await app.inject({ method: 'GET', url: '/api/public/events/nope' })).statusCode).toBe(404);

    const res = await join('tok-a-0123456789abcdef', '  Ana  ');
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === 'part_session')!;
    expect(c.httpOnly).toBe(true);
    expect(res.json().participant.name).toBe('Ana');
    expect(app.db.prepare('SELECT pin_hash FROM participants').get()).not.toHaveProperty('pin', '1234');

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieHeader(res) } });
    expect(me.json()).toMatchObject({
      participant: { name: 'Ana', email: 'ana@example.com', isOrganizer: false },
      event: { drawn: false, publicToken: 'tok-a-0123456789abcdef' },
    });
    expect((await app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    expect((await post('/api/me/logout', {})).statusCode).toBe(204);
  });

  it('name_taken is case-insensitive per event but allowed across events', async () => {
    createEvent('tok-a-0123456789abcdef');
    createEvent('tok-b-0123456789abcdef');
    await join('tok-a-0123456789abcdef', 'Ana');
    const dup = await join('tok-a-0123456789abcdef', 'ANA ');
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('name_taken');
    expect((await join('tok-b-0123456789abcdef', 'Ana')).statusCode).toBe(201);
  });

  it('signup closed after deadline day and after draw', async () => {
    createEvent('tok-a-0123456789abcdef', '2030-01-02');
    clock.set(new Date('2030-01-03T02:59:59.999Z')); // 23:59:59.999 in Sao Paulo
    expect((await join('tok-a-0123456789abcdef')).statusCode).toBe(201);
    clock.set(new Date('2030-01-03T03:00:00.000Z'));
    const closed = await join('tok-a-0123456789abcdef', 'Bia', '1111', 'bia@example.com');
    expect(closed.statusCode).toBe(403);
    expect(closed.json().code).toBe('signup_closed');
    const info = await app.inject({ method: 'GET', url: '/api/public/events/tok-a-0123456789abcdef' });
    expect(info.json().open).toBe(false);

    const id = createEvent('tok-b-0123456789abcdef', '2030-06-01');
    clock.set(new Date('2030-01-03T03:00:00.000Z'));
    app.db.prepare('UPDATE events SET drawn_at = ? WHERE id = ?').run(clock.now().toISOString(), id);
    expect((await join('tok-b-0123456789abcdef')).json().code).toBe('signup_closed');
    expect((await app.inject({ method: 'GET', url: '/api/public/events/tok-b-0123456789abcdef' })).json()).toMatchObject({ open: false, drawn: true });
  });

  it('login works, is case-insensitive on name, generic error for unknown name', async () => {
    createEvent('tok-a-0123456789abcdef');
    await join('tok-a-0123456789abcdef');
    const ok = await login('tok-a-0123456789abcdef', 'ana', '1234');
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.some((c) => c.name === 'part_session')).toBe(true);
    const wrong = await login('tok-a-0123456789abcdef', 'Ana', '9999');
    const unknown = await login('tok-a-0123456789abcdef', 'Zed', '9999');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
  });

  it('locks for 15 minutes after 5 wrong PINs, even with the correct PIN', async () => {
    createEvent('tok-a-0123456789abcdef');
    await join('tok-a-0123456789abcdef');
    for (let i = 0; i < 4; i++) expect((await login('tok-a-0123456789abcdef', 'Ana', '0000')).statusCode).toBe(401);
    const fifth = await login('tok-a-0123456789abcdef', 'Ana', '0000');
    expect(fifth.statusCode).toBe(423);
    const locked = await login('tok-a-0123456789abcdef', 'Ana', '1234');
    expect(locked.statusCode).toBe(423);
    expect(locked.json().code).toBe('locked');
    expect(locked.json().details.lockedUntil).toBe('2030-01-01T12:15:00.000Z');
    clock.advance(14 * 60_000);
    expect((await login('tok-a-0123456789abcdef', 'Ana', '1234')).statusCode).toBe(423);
    clock.advance(61_000);
    expect((await login('tok-a-0123456789abcdef', 'Ana', '1234')).statusCode).toBe(200);
  });

  it('success resets the failed counter', async () => {
    createEvent('tok-a-0123456789abcdef');
    await join('tok-a-0123456789abcdef');
    for (let i = 0; i < 4; i++) await login('tok-a-0123456789abcdef', 'Ana', '0000');
    expect((await login('tok-a-0123456789abcdef', 'Ana', '1234')).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login('tok-a-0123456789abcdef', 'Ana', '0000')).statusCode).toBe(401);
    expect((await login('tok-a-0123456789abcdef', 'Ana', '1234')).statusCode).toBe(200);
  });

  it('forgot-pin / reset-pin flow clears the lock and is single use', async () => {
    createEvent('tok-a-0123456789abcdef');
    createEvent('tok-b-0123456789abcdef');
    await join('tok-a-0123456789abcdef');
    for (let i = 0; i < 5; i++) await login('tok-a-0123456789abcdef', 'Ana', '0000');
    mailer.clear();
    expect((await post('/api/public/events/tok-a-0123456789abcdef/forgot-pin', { email: 'ghost@example.com' })).statusCode).toBe(204);
    await flush();
    expect(mailer.sent).toHaveLength(0);
    expect((await post('/api/public/events/tok-a-0123456789abcdef/forgot-pin', { email: 'ana@example.com' })).statusCode).toBe(204);
    await flush();
    expect(mailer.sent[0]!.text).toContain('/e/tok-a-0123456789abcdef/redefinir-pin?token=');
    const token = tokenFrom(mailer.sent[0]!);

    expect((await post('/api/public/events/tok-b-0123456789abcdef/reset-pin', { token, pin: '4321' })).statusCode).toBe(400);
    expect((await post('/api/public/events/tok-a-0123456789abcdef/reset-pin', { token, pin: 'abcd' })).statusCode).toBe(422);
    expect((await post('/api/public/events/tok-a-0123456789abcdef/reset-pin', { token, pin: '4321' })).statusCode).toBe(204);
    expect((await post('/api/public/events/tok-a-0123456789abcdef/reset-pin', { token, pin: '5555' })).statusCode).toBe(400);
    expect((await login('tok-a-0123456789abcdef', 'Ana', '1234')).statusCode).toBe(401);
    expect((await login('tok-a-0123456789abcdef', 'Ana', '4321')).statusCode).toBe(200);
  });

  it('pin reset token expires', async () => {
    createEvent('tok-a-0123456789abcdef');
    await join('tok-a-0123456789abcdef');
    await post('/api/public/events/tok-a-0123456789abcdef/forgot-pin', { email: 'ana@example.com' });
    await flush();
    const token = tokenFrom(mailer.sent.at(-1)!);
    clock.advance(61 * 60_000);
    expect((await post('/api/public/events/tok-a-0123456789abcdef/reset-pin', { token, pin: '4321' })).statusCode).toBe(400);
  });

  it('participant cookie is isolated per event', async () => {
    await app.close();
    const probe: FastifyPluginAsync = async (inst) => {
      inst.get('/api/_probe/:eventId', { preHandler: requireParticipant }, async (request) =>
        assertParticipantInEvent(request, Number((request.params as { eventId: string }).eventId)),
      );
    };
    modules.push(probe);
    try {
      app = await buildApp({ config: { dataDir: ':memory:' }, mailer, clock });
    } finally {
      modules.pop();
    }
    const a = createEvent('tok-a-0123456789abcdef');
    const b = createEvent('tok-b-0123456789abcdef');
    const res = await join('tok-a-0123456789abcdef');
    const headers = { cookie: cookieHeader(res) };
    expect((await app.inject({ method: 'GET', url: `/api/_probe/${a}`, headers })).statusCode).toBe(200);
    const other = await app.inject({ method: 'GET', url: `/api/_probe/${b}`, headers });
    expect(other.statusCode).toBe(401);
    expect(other.json().code).toBe('unauthenticated');
  });

  it('a participant session is not an organizer session and vice versa', async () => {
    createEvent('tok-a-0123456789abcdef');
    const res = await join('tok-a-0123456789abcdef');
    const asOrg = await app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie: cookieHeader(res) } });
    expect(asOrg.statusCode).toBe(401);
    const org = await verifiedOrganizerCookie();
    const asPart = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieHeader(org) } });
    expect(asPart.statusCode).toBe(401);
  });

  it('a removed participant loses the session', async () => {
    createEvent('tok-a-0123456789abcdef');
    const res = await join('tok-a-0123456789abcdef');
    app.db.prepare('DELETE FROM participants').run();
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieHeader(res) } })).statusCode).toBe(401);
  });
});

describe('identity hardening', () => {
  const T = 'tok-a-0123456789abcdef';
  const join = (name = 'Ana', pin = '1234', email = 'ana@example.com') =>
    post(`/api/public/events/${T}/participants`, { name, email, pin });
  const login = (name: string, pin: string) => post(`/api/public/events/${T}/login`, { name, pin });

  it('reserves PIN attempts atomically: 200 concurrent wrong logins -> only 4x401 then locked', async () => {
    createEvent(T);
    await join();
    const results = await Promise.all(Array.from({ length: 200 }, () => login('Ana', '0000')));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 401)).toHaveLength(4);
    expect(codes.filter((c) => c === 423)).toHaveLength(196);
    expect(app.db.prepare('SELECT failed_attempts AS n FROM participants').get()).toEqual({ n: 5 });
  });

  it('refuses a correct PIN that was in flight when the lock was set', async () => {
    createEvent(T);
    await join();
    const correct = login('Ana', '1234');
    const wrongs = Array.from({ length: 6 }, () => login('Ana', '0000'));
    const res = await correct;
    await Promise.all(wrongs);
    expect(res.statusCode).toBe(423);
    expect(res.cookies.some((c) => c.name === 'part_session')).toBe(false);
  });

  it('origin check covers encoded paths and non-/api paths', async () => {
    const enc = await post('/%61pi/organizers/logout', {}, { origin: 'https://evil.example' });
    expect(enc.statusCode).toBe(403);
    expect(enc.json().code).toBe('bad_origin');
    const other = await post('/anything', {}, { origin: 'https://evil.example' });
    expect(other.statusCode).toBe(403);
  });

  it('password reset revokes old organizer sessions', async () => {
    const old = await verifiedOrganizerCookie();
    await post('/api/organizers/forgot', { email: 'org@example.com' });
    await flush();
    await post('/api/organizers/reset', { token: tokenFrom(mailer.sent.at(-1)!), password: 'nova-senha-123' });
    const res = await app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie: cookieHeader(old) } });
    expect(res.statusCode).toBe(401);
    const fresh = await post('/api/organizers/login', { email: 'org@example.com', password: 'nova-senha-123' });
    expect((await app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie: cookieHeader(fresh) } })).statusCode).toBe(200);
  });

  it('plain logout does not bump session_version; PIN reset revokes participant sessions', async () => {
    createEvent(T);
    const reg = await join();
    const headers = { cookie: cookieHeader(reg) };
    await post('/api/me/logout', {});
    expect((await app.inject({ method: 'GET', url: '/api/me', headers })).statusCode).toBe(200);
    await post(`/api/public/events/${T}/forgot-pin`, { email: 'ana@example.com' });
    await flush();
    await post(`/api/public/events/${T}/reset-pin`, { token: tokenFrom(mailer.sent.at(-1)!), pin: '4321' });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers })).statusCode).toBe(401);
  });

  it('look-alike names collide (NFC/NFD, case, zero-width, spacing) and login finds them', async () => {
    createEvent(T);
    expect((await join('Jo\u00e3o')).statusCode).toBe(201);
    for (const variant of ['Joa\u0303o', 'JO\u00c3O', 'Jo\u200b\u00e3o', 'Jo\u00e3o\u202e', '  jo\u00e3o  ']) {
      const r = await join(variant, '1234', 'x@example.com');
      expect(r.statusCode, variant).toBe(409);
    }
    expect((await login('JOA\u0303O', '1234')).statusCode).toBe(200);
  });

  it('register that hashed slowly cannot slip in after a draw', async () => {
    const id = createEvent(T, '2030-06-01');
    const pending = join();
    app.db.prepare('UPDATE events SET drawn_at = ? WHERE id = ?').run(clock.now().toISOString(), id);
    const res = await pending;
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('signup_closed');
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM participants').get()).toEqual({ n: 0 });
  });

  it('using a token invalidates the other unused tokens of the subject', async () => {
    await verifiedOrganizerCookie();
    mailer.clear();
    await post('/api/organizers/forgot', { email: 'org@example.com' });
    await post('/api/organizers/forgot', { email: 'org@example.com' });
    await flush();
    const [t1, t2] = mailer.sent.map(tokenFrom) as [string, string];
    expect((await post('/api/organizers/reset', { token: t1, password: 'nova-senha-123' })).statusCode).toBe(204);
    expect((await post('/api/organizers/reset', { token: t2, password: 'outra-senha-123' })).statusCode).toBe(400);
  });

  it('pre-hijack: verify needs the registration password; the attacker cannot take the account', async () => {
    const verify = (token: string, password: string) => post('/api/organizers/verify', { token, password });
    await registerOrganizer('v@example.com', 'senha-da-vitima-1');
    const victimLink = tokenFrom(mailer.sent[0]!);
    await registerOrganizer('v@example.com', 'senha-do-atacante-2');
    const attackerLink = tokenFrom(mailer.sent[1]!);
    const before = app.db.prepare('SELECT password_hash FROM organizers').get();
    // the attacker's re-registration changed nothing and logins stay blocked
    expect(app.db.prepare('SELECT password_hash FROM organizers').get()).toEqual(before);
    expect((await post('/api/organizers/login', { email: 'v@example.com', password: 'senha-do-atacante-2' })).statusCode).toBe(401);
    // wrong password on the attacker's link (victim does not know it) -> generic 400, still unverified
    const wrong = await verify(attackerLink, 'senha-da-vitima-1');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().code).toBe('invalid_token');
    expect(app.db.prepare('SELECT email_verified_at AS v FROM organizers').get()).toEqual({ v: null });
    // the older link stays valid, but only with its own password
    expect((await verify(victimLink, 'senha-do-atacante-2')).statusCode).toBe(400);
    expect((await verify(victimLink, 'senha-da-vitima-1')).statusCode).toBe(204);
    expect((await post('/api/organizers/login', { email: 'v@example.com', password: 'senha-da-vitima-1' })).statusCode).toBe(200);
    expect((await post('/api/organizers/login', { email: 'v@example.com', password: 'senha-do-atacante-2' })).statusCode).toBe(401);
    // after verification the remaining tokens are dead, even with their own password
    expect((await verify(attackerLink, 'senha-do-atacante-2')).json().code).toBe('invalid_token');
  });

  it('verify gives the same 400 for unknown, used and expired tokens, and burns a token after 10 wrong passwords', async () => {
    const verify = (token: string, password: string) => post('/api/organizers/verify', { token, password });
    expect((await verify('x'.repeat(43), 'senha-segura-1')).json().code).toBe('invalid_token');
    await registerOrganizer();
    const token = tokenFrom(mailer.sent[0]!);
    for (let i = 0; i < 10; i++) expect((await verify(token, 'errada-errada-1')).statusCode).toBe(400);
    expect((await verify(token, 'senha-segura-1')).statusCode).toBe(400);
    expect(app.db.prepare('SELECT email_verified_at AS v FROM organizers').get()).toEqual({ v: null });
  });

  it('re-registering an unverified email never rewrites password_hash; verified accounts are untouched', async () => {
    await registerOrganizer('u@example.com', 'primeira-senha-1');
    const before = app.db.prepare('SELECT password_hash FROM organizers').get();
    await registerOrganizer('u@example.com', 'segunda-senha-2');
    expect(app.db.prepare('SELECT password_hash FROM organizers').get()).toEqual(before);
    await post('/api/organizers/verify', { token: tokenFrom(mailer.sent[1]!), password: 'segunda-senha-2' });
    await registerOrganizer('u@example.com', 'terceira-senha-3');
    expect(mailer.sent).toHaveLength(2);
    expect((await post('/api/organizers/login', { email: 'u@example.com', password: 'segunda-senha-2' })).statusCode).toBe(200);
    expect((await post('/api/organizers/login', { email: 'u@example.com', password: 'terceira-senha-3' })).statusCode).toBe(401);
  });

  it('escalates lockouts 15m -> 1h (cap), mails once per lock, resets on correct login', async () => {
    createEvent(T);
    await join();
    mailer.clear();
    const expected = [15, 60, 60, 60, 60];
    for (const minutes of expected) {
      for (let i = 0; i < 4; i++) expect((await login('Ana', '0000')).statusCode).toBe(401);
      const locked = await login('Ana', '0000');
      expect(locked.statusCode).toBe(423);
      expect(new Date(locked.json().details.lockedUntil).getTime() - clock.now().getTime()).toBe(minutes * 60_000);
      expect((await login('Ana', '1234')).statusCode).toBe(423);
      clock.advance(minutes * 60_000 + 1000);
    }
    await flush();
    const mails = mailer.sent.filter((m) => m.subject.includes('bloqueado'));
    expect(mails).toHaveLength(5);
    expect(mails[0]!.to).toBe('ana@example.com');
    expect(mails[0]!.text).not.toMatch(/\b(1234|0000)\b/);
    expect((await login('Ana', '1234')).statusCode).toBe(200);
    expect(app.db.prepare('SELECT lock_count AS n FROM participants').get()).toEqual({ n: 0 });
    for (let i = 0; i < 4; i++) await login('Ana', '0000');
    const again = await login('Ana', '0000');
    expect(new Date(again.json().details.lockedUntil).getTime() - clock.now().getTime()).toBe(15 * 60_000);
  });

  it('PIN reset clears the lock escalation', async () => {
    createEvent(T);
    await join();
    for (let i = 0; i < 5; i++) await login('Ana', '0000');
    expect(app.db.prepare('SELECT lock_count AS n FROM participants').get()).toEqual({ n: 1 });
    await post(`/api/public/events/${T}/forgot-pin`, { email: 'ana@example.com' });
    await flush();
    await post(`/api/public/events/${T}/reset-pin`, { token: tokenFrom(mailer.sent.at(-1)!), pin: '4321' });
    expect(app.db.prepare('SELECT lock_count AS n FROM participants').get()).toEqual({ n: 0 });
  });

  it('a participant login racing a PIN reset does not issue a session', async () => {
    createEvent(T);
    await join();
    const pending = login('Ana', '1234');
    await new Promise((r) => setTimeout(r, 5));
    app.db.prepare('UPDATE participants SET session_version = session_version + 1').run();
    const res = await pending;
    expect(res.statusCode).toBe(401);
    expect(res.cookies.some((c) => c.name === 'part_session')).toBe(false);
  });

  it('an organizer login racing a password reset does not issue a session', async () => {
    await verifiedOrganizerCookie();
    const pending = post('/api/organizers/login', { email: 'org@example.com', password: 'senha-segura-1' });
    await new Promise((r) => setTimeout(r, 5));
    app.db.prepare('UPDATE organizers SET session_version = session_version + 1').run();
    const res = await pending;
    expect(res.statusCode).toBe(401);
    expect(res.cookies.some((c) => c.name === 'org_session')).toBe(false);
  });

  it('invisible/blank lookalike characters collide and nameless names are rejected', async () => {
    createEvent(T);
    expect((await join('Ana')).statusCode).toBe(201);
    for (const v of ['\u3164Ana', 'A\u2800na', 'An\u115F\u1160a', 'Ana\uFE0F', 'A\u2060na', 'Ana\u180e']) {
      expect((await join(v, '1234', 'x@example.com')).statusCode, JSON.stringify(v)).toBe(409);
    }
    for (const v of ['\u200b\u200b', '\u3164', '\u2800\u2800', '\uFE0F', '!!!', '  ']) {
      const r = await join(v, '1234', 'y@example.com');
      expect(r.statusCode, JSON.stringify(v)).toBe(422);
    }
    expect((await login('\u3164ANA', '1234')).statusCode).toBe(200);
  });

  it('throttles forgot emails to 3 per hour per recipient while still answering 204', async () => {
    await verifiedOrganizerCookie();
    mailer.clear();
    for (let i = 0; i < 5; i++) expect((await post('/api/organizers/forgot', { email: 'org@example.com' })).statusCode).toBe(204);
    await flush();
    expect(mailer.sent).toHaveLength(3);
    clock.advance(61 * 60_000);
    await post('/api/organizers/forgot', { email: 'org@example.com' });
    await flush();
    expect(mailer.sent).toHaveLength(4);

    createEvent(T);
    await join();
    mailer.clear();
    for (let i = 0; i < 5; i++) await post(`/api/public/events/${T}/forgot-pin`, { email: 'ana@example.com' });
    await flush();
    expect(mailer.sent).toHaveLength(3);
  });
});

describe('origin check', () => {
  it('rejects mismatching Origin on non-GET /api, allows matching or missing', async () => {
    const bad = await post('/api/organizers/logout', {}, { origin: 'https://evil.example' });
    expect(bad.statusCode).toBe(403);
    expect(bad.json().code).toBe('bad_origin');
    const good = await post('/api/organizers/logout', {}, { origin: new URL(app.config.baseUrl).origin });
    expect(good.statusCode).toBe(204);
    expect((await post('/api/organizers/logout', {})).statusCode).toBe(204);
    const get = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } });
    expect(get.statusCode).toBe(200);
  });
});

describe('audit fixes', () => {
  it('logout revokes a copied organizer cookie', async () => {
    const login = await verifiedOrganizerCookie();
    const cookie = cookieHeader(login);
    const me = () => app.inject({ method: 'GET', url: '/api/organizers/me', headers: { cookie } });
    expect((await me()).statusCode).toBe(200);
    expect((await post('/api/organizers/logout', {}, { cookie })).statusCode).toBe(204);
    expect((await me()).statusCode).toBe(401);
  });

  it('caps verification mails per organizer', async () => {
    for (let i = 0; i < 6; i++) await registerOrganizer('flood@example.com', `senha-segura-${i}`);
    expect(mailer.sent).toHaveLength(3);
  });

  it('caps failed organizer logins per account across IPs', async () => {
    await verifiedOrganizerCookie();
    let last = 0;
    for (let i = 0; i < 52; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/organizers/login',
        payload: { email: 'org@example.com', password: 'errada-errada' },
        remoteAddress: `10.0.${Math.floor(i / 200)}.${(i % 200) + 1}`,
      });
      last = res.statusCode;
    }
    expect(last).toBe(429);
    expect((await post('/api/organizers/login', { email: 'org@example.com', password: 'senha-segura-1' })).statusCode).toBe(429);
  });

  it('caps mail per recipient per hour across templates', async () => {
    const { sendMailSafe } = await import('../src/modules/mail/send.js');
    for (let i = 0; i < 15; i++) await sendMailSafe(app, 'Vitima@Example.com', { subject: 's', text: 't', html: 't' });
    expect(mailer.sent).toHaveLength(10);
    clock.advance(3_600_001);
    await sendMailSafe(app, 'vitima@example.com', { subject: 's', text: 't', html: 't' });
    expect(mailer.sent).toHaveLength(11);
  });
});
