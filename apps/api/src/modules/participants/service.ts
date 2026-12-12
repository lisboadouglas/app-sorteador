import type { Db } from '../../db/index.js';
import type { Clock } from '../../lib/clock.js';
import { signupClosesAt } from '../../lib/deadline.js';
import { displayName, normalizeName } from '../../lib/names.js';

export interface NewParticipant {
  eventId: number;
  name: string;
  email: string;
  pinHash: string;
  isOrganizer: boolean;
}

export type InsertParticipantResult =
  | { ok: true; id: number }
  | { ok: false; reason: 'closed' | 'name_taken' | 'organizer_exists' | 'full' };

/** Upper bound of participants per event (limits draw size and outbound mail volume). */
export const MAX_PARTICIPANTS_PER_EVENT = 100;

/**
 * Inserts a participant in ONE synchronous transaction (call AFTER hashing): re-reads the event,
 * checks it is not drawn and still open, and enforces name/organizer uniqueness.
 */
export function insertParticipantIfOpen(db: Db, clock: Clock, p: NewParticipant): InsertParticipantResult {
  const name = displayName(p.name);
  const nameKey = normalizeName(p.name);
  return db.transaction((): InsertParticipantResult => {
    const ev = db.prepare('SELECT signup_deadline, drawn_at FROM events WHERE id = ?').get(p.eventId) as
      | { signup_deadline: string; drawn_at: string | null }
      | undefined;
    if (!ev || ev.drawn_at !== null || clock.now().getTime() > signupClosesAt(ev.signup_deadline).getTime()) {
      return { ok: false, reason: 'closed' };
    }
    if (p.isOrganizer && db.prepare('SELECT 1 FROM participants WHERE event_id = ? AND is_organizer = 1').get(p.eventId)) {
      return { ok: false, reason: 'organizer_exists' };
    }
    const count = (db.prepare('SELECT COUNT(*) AS n FROM participants WHERE event_id = ?').get(p.eventId) as { n: number }).n;
    if (count >= MAX_PARTICIPANTS_PER_EVENT) return { ok: false, reason: 'full' };
    if (db.prepare('SELECT 1 FROM participants WHERE event_id = ? AND name_key = ?').get(p.eventId, nameKey)) {
      return { ok: false, reason: 'name_taken' };
    }
    const res = db
      .prepare('INSERT INTO participants (event_id, name, name_key, email, pin_hash, is_organizer) VALUES (?, ?, ?, ?, ?, ?)')
      .run(p.eventId, name, nameKey, p.email, p.pinHash, p.isOrganizer ? 1 : 0);
    return { ok: true, id: Number(res.lastInsertRowid) };
  })();
}
