import type { Database } from 'better-sqlite3';
import { normalizeName } from '../lib/names.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Optional JS step run inside the same transaction right after `sql`. */
  up?: (db: Database) => void;
}

/** Append new migrations; never edit applied ones. Timestamps are ISO-8601 UTC text. */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial',
    sql: `
      CREATE TABLE organizers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        email_verified_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organizer_id INTEGER NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT,
        event_date TEXT NOT NULL,
        gift_value REAL,
        signup_deadline TEXT NOT NULL,
        public_token TEXT NOT NULL UNIQUE,
        drawn_at TEXT,
        draw_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_events_organizer ON events(organizer_id);
      CREATE INDEX idx_events_event_date ON events(event_date);
      CREATE TABLE participants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        is_organizer INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE UNIQUE INDEX idx_participants_event_name ON participants(event_id, lower(name));
      CREATE TABLE wishes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        link TEXT,
        photo_path TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_wishes_participant ON wishes(participant_id);
      CREATE TABLE exclusions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        a_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        b_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        CHECK (a_id <> b_id)
      );
      CREATE INDEX idx_exclusions_event ON exclusions(event_id);
      CREATE TABLE assignments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        giver_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        receiver_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        draw_version INTEGER NOT NULL,
        viewed_at TEXT
      );
      CREATE INDEX idx_assignments_event ON assignments(event_id, draw_version);
      CREATE UNIQUE INDEX idx_assignments_giver ON assignments(event_id, draw_version, giver_id);
      CREATE TABLE tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        subject_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
      );
      CREATE INDEX idx_tokens_subject ON tokens(kind, subject_id);
    `,
  },
  {
    version: 2,
    name: 'name_key_and_session_version',
    sql: `
      ALTER TABLE participants ADD COLUMN name_key TEXT;
      ALTER TABLE participants ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE organizers ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
    `,
    up(db) {
      const rows = db.prepare('SELECT id, event_id, name FROM participants ORDER BY id').all() as {
        id: number;
        event_id: number;
        name: string;
      }[];
      const seen = new Set<string>();
      const set = db.prepare('UPDATE participants SET name_key = ? WHERE id = ?');
      for (const r of rows) {
        let key = normalizeName(r.name);
        if (seen.has(`${r.event_id}:${key}`)) key = `${key}#${r.id}`;
        seen.add(`${r.event_id}:${key}`);
        set.run(key, r.id);
      }
      db.exec(`
        DROP INDEX idx_participants_event_name;
        CREATE UNIQUE INDEX idx_participants_event_name_key ON participants(event_id, name_key);
      `);
    },
  },
  {
    version: 3,
    name: 'pending_password_and_lock_escalation',
    sql: `
      ALTER TABLE tokens ADD COLUMN payload TEXT;
      ALTER TABLE participants ADD COLUMN lock_count INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 4,
    name: 'token_attempts',
    sql: 'ALTER TABLE tokens ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;',
  },
];

export function runMigrations(db: Database, list: Migration[] = migrations): number[] {
  const current = db.pragma('user_version', { simple: true }) as number;
  const applied: number[] = [];
  for (const m of [...list].sort((a, b) => a.version - b.version)) {
    if (m.version <= current) continue;
    db.transaction(() => {
      db.exec(m.sql);
      m.up?.(db);
      db.pragma(`user_version = ${m.version}`);
    })();
    applied.push(m.version);
  }
  return applied;
}
