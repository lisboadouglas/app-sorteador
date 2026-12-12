import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

export type SessionKind = 'organizer' | 'participant';

export const SESSION_TTL_DAYS = 14;
const COOKIE_NAMES: Record<SessionKind, string> = { organizer: 'org_session', participant: 'part_session' };

declare module 'fastify' {
  interface FastifyRequest {
    organizer?: { id: number };
    participant?: { id: number; eventId: number };
  }
}

export interface SessionSubject {
  kind: SessionKind;
  id: number;
  eventId?: number;
}

/** Sets the signed, httpOnly session cookie. Value: kind.id.eventId.version.expiresAtMs (signed by @fastify/cookie). */
export function createSession(reply: FastifyReply, app: FastifyInstance, subject: SessionSubject): void {
  if (subject.kind === 'participant' && subject.eventId === undefined) {
    throw new Error('participant session requires eventId');
  }
  const table = subject.kind === 'organizer' ? 'organizers' : 'participants';
  const row = app.db.prepare(`SELECT session_version FROM ${table} WHERE id = ?`).get(subject.id) as
    | { session_version: number }
    | undefined;
  if (!row) throw new Error('session subject not found');
  const maxAge = SESSION_TTL_DAYS * 24 * 60 * 60;
  const expires = app.clock.now().getTime() + maxAge * 1000;
  const value = [subject.kind, subject.id, subject.eventId ?? 0, row.session_version, expires].join('.');
  reply.setCookie(COOKIE_NAMES[subject.kind], value, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: app.config.baseUrl.startsWith('https://'),
    signed: true,
    maxAge,
  });
}

export function clearSession(reply: FastifyReply, kind: SessionKind): void {
  reply.clearCookie(COOKIE_NAMES[kind], { path: '/' });
}

/** Logout: bumps session_version so a copied cookie stops working, then clears the cookie. */
export function revokeSession(request: FastifyRequest, reply: FastifyReply, kind: SessionKind): void {
  const app = request.server;
  const s = readSession(request, app, kind);
  if (s) {
    const table = kind === 'organizer' ? 'organizers' : 'participants';
    app.db.prepare(`UPDATE ${table} SET session_version = session_version + 1 WHERE id = ? AND session_version = ?`).run(s.id, s.version);
  }
  clearSession(reply, kind);
}

function readSession(request: FastifyRequest, app: FastifyInstance, kind: SessionKind) {
  const raw = request.cookies[COOKIE_NAMES[kind]];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  const [k, idStr, eventStr, verStr, expStr] = unsigned.value.split('.');
  const id = Number(idStr);
  const eventId = Number(eventStr);
  const version = Number(verStr);
  const exp = Number(expStr);
  if (k !== kind || !Number.isInteger(id) || id <= 0 || !Number.isInteger(eventId) || !Number.isInteger(version) || !Number.isFinite(exp)) return null;
  if (exp <= app.clock.now().getTime()) return null;
  return { id, eventId, version };
}

const unauthenticated = () => new AppError(401, 'unauthenticated', 'Sessão inválida ou expirada');

/** preHandler: 401 `unauthenticated` unless a valid organizer session exists. Sets request.organizer. */
export async function requireOrganizer(request: FastifyRequest): Promise<void> {
  const app = request.server;
  const s = readSession(request, app, 'organizer');
  if (!s) throw unauthenticated();
  const row = app.db.prepare('SELECT id FROM organizers WHERE id = ? AND session_version = ?').get(s.id, s.version) as { id: number } | undefined;
  if (!row) throw unauthenticated();
  request.organizer = { id: row.id };
}

/** preHandler: 401 `unauthenticated` unless a valid participant session exists. Sets request.participant. */
export async function requireParticipant(request: FastifyRequest): Promise<void> {
  const app = request.server;
  const s = readSession(request, app, 'participant');
  if (!s) throw unauthenticated();
  const row = app.db.prepare('SELECT id, event_id FROM participants WHERE id = ? AND event_id = ? AND session_version = ?').get(s.id, s.eventId, s.version) as
    | { id: number; event_id: number }
    | undefined;
  if (!row) throw unauthenticated();
  request.participant = { id: row.id, eventId: row.event_id };
}

/**
 * Cross-event isolation helper: call after requireParticipant in routes that act on a specific event.
 * A participant cookie issued for event A is rejected (401) where event B is required.
 */
export function assertParticipantInEvent(request: FastifyRequest, eventId: number): { id: number; eventId: number } {
  const p = request.participant;
  if (!p || p.eventId !== eventId) throw unauthenticated();
  return p;
}
