import type { FastifyInstance } from 'fastify';
import { AppError } from '../../lib/errors.js';

export type EventStatus = 'open' | 'drawn' | 'needs_redraw';

export interface EventRow {
  id: number;
  organizer_id: number;
  name: string;
  description: string | null;
  event_date: string;
  gift_value: number | null;
  signup_deadline: string;
  public_token: string;
  drawn_at: string | null;
  draw_version: number;
}

export function getOwnedEvent(app: FastifyInstance, organizerId: number, eventId: number): EventRow {
  const row = app.db
    .prepare('SELECT * FROM events WHERE id = ? AND organizer_id = ?')
    .get(eventId, organizerId) as EventRow | undefined;
  if (!row) throw new AppError(404, 'not_found', 'Evento não encontrado');
  return row;
}

export function eventStatus(app: FastifyInstance, ev: EventRow): EventStatus {
  if (!ev.drawn_at) return 'open';
  const { c: participants } = app.db
    .prepare('SELECT COUNT(*) AS c FROM participants WHERE event_id = ?')
    .get(ev.id) as { c: number };
  const { c: assignments } = app.db
    .prepare('SELECT COUNT(*) AS c FROM assignments WHERE event_id = ? AND draw_version = ?')
    .get(ev.id, ev.draw_version) as { c: number };
  return assignments === participants && participants > 0 ? 'drawn' : 'needs_redraw';
}

export function serializeEvent(app: FastifyInstance, ev: EventRow) {
  return {
    id: ev.id,
    name: ev.name,
    description: ev.description,
    eventDate: ev.event_date,
    giftValue: ev.gift_value,
    signupDeadline: ev.signup_deadline,
    publicToken: ev.public_token,
    publicUrl: `${app.config.baseUrl}/e/${ev.public_token}`,
    status: eventStatus(app, ev),
    drawnAt: ev.drawn_at,
    drawVersion: ev.draw_version,
  };
}

export function parseId(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(404, 'not_found', 'Recurso não encontrado');
  return n;
}

export interface SendLimiter {
  /** Throws nothing; true when `key` already has `max` hits inside the window. */
  isLimited(key: string, max: number, windowMs: number): boolean;
  record(key: string, windowMs: number): void;
  readonly size: number;
}

export const MAX_LIMITER_KEYS = 10_000;

/**
 * In-memory sliding-window counters driven by app.clock. Expired entries are dropped
 * opportunistically on every access and the map is capped at maxKeys (oldest dropped first).
 * Counters are NOT persisted: they reset when the server restarts.
 */
export function createSendLimiter(app: FastifyInstance, maxKeys = MAX_LIMITER_KEYS): SendLimiter {
  const log = new Map<string, { hits: number[]; windowMs: number }>();
  const sweep = (now: number) => {
    for (const [k, e] of log) {
      if (e.hits.every((t) => t <= now - e.windowMs)) log.delete(k);
    }
  };
  const prune = (now: number) => {
    if (log.size > maxKeys / 2) sweep(now);
    while (log.size > maxKeys) log.delete(log.keys().next().value as string); // Map keeps insertion order
  };
  return {
    isLimited(key, max, windowMs) {
      const now = app.clock.now().getTime();
      const e = log.get(key);
      if (!e) return false;
      e.hits = e.hits.filter((t) => t > now - windowMs);
      if (e.hits.length === 0) log.delete(key);
      return e.hits.length >= max;
    },
    record(key, windowMs) {
      const now = app.clock.now().getTime();
      const e = log.get(key);
      if (e) {
        e.hits.push(now);
        e.windowMs = windowMs;
      } else {
        log.set(key, { hits: [now], windowMs });
      }
      prune(now);
    },
    get size() {
      return log.size;
    },
  };
}
