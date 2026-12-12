import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { createManualClock } from '../../lib/clock.js';
import { runCleanup } from './cleanup.js';

const NOW = new Date('2026-07-01T12:00:00Z');
let app: FastifyInstance | undefined;
let tmp: string | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (tmp) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

function seedEvent(a: FastifyInstance, eventDate: string, tag: string) {
  const org = a.db.prepare("INSERT INTO organizers (email, password_hash, email_verified_at) VALUES (?, 'x', ?)").run(`${tag}@x.com`, NOW.toISOString());
  const ev = a.db
    .prepare('INSERT INTO events (organizer_id, name, event_date, signup_deadline, public_token) VALUES (?, ?, ?, ?, ?)')
    .run(org.lastInsertRowid, tag, eventDate, eventDate, `tok-${tag}`);
  const eventId = Number(ev.lastInsertRowid);
  const ids: number[] = [];
  for (const n of ['a', 'b', 'c']) {
    const p = a.db.prepare("INSERT INTO participants (event_id, name, email, pin_hash) VALUES (?, ?, 'p@x.com', 'h')").run(eventId, n);
    ids.push(Number(p.lastInsertRowid));
  }
  a.db.prepare("INSERT INTO wishes (participant_id, title) VALUES (?, 'w')").run(ids[0]);
  a.db.prepare('INSERT INTO assignments (event_id, giver_id, receiver_id, draw_version) VALUES (?, ?, ?, 1)').run(eventId, ids[0], ids[1]);
  a.db.prepare('INSERT INTO exclusions (event_id, a_id, b_id) VALUES (?, ?, ?)').run(eventId, ids[0], ids[2]);
  return { eventId, ids };
}

const count = (a: FastifyInstance, table: string) =>
  (a.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('runCleanup', () => {
  it('keeps events up to 30 days old and deletes older ones, cascading', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' }, clock: createManualClock(NOW) });
    seedEvent(app, '2026-06-02', 'e29'); // 29 days ago
    seedEvent(app, '2026-06-01', 'e30'); // exactly 30 days: not yet before today
    const old = seedEvent(app, '2026-05-31', 'e31'); // 31 days ago

    const res = await runCleanup(app);
    expect(res.eventsDeleted).toBe(1);
    expect(count(app, 'events')).toBe(2);
    expect(app.db.prepare('SELECT id FROM events WHERE id = ?').get(old.eventId)).toBeUndefined();
    expect(count(app, 'participants')).toBe(6);
    expect(count(app, 'wishes')).toBe(2);
    expect(count(app, 'assignments')).toBe(2);
    expect(count(app, 'exclusions')).toBe(2);
  });

  it('is idempotent and leaves recent events untouched', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' }, clock: createManualClock(NOW) });
    seedEvent(app, '2026-07-20', 'future');
    seedEvent(app, '2026-01-01', 'ancient');
    expect((await runCleanup(app)).eventsDeleted).toBe(1);
    expect((await runCleanup(app)).eventsDeleted).toBe(0);
    expect(count(app, 'events')).toBe(1);
    expect(count(app, 'participants')).toBe(3);
  });

  it('follows the manual clock', async () => {
    const clock = createManualClock(NOW);
    app = await buildApp({ config: { dataDir: ':memory:' }, clock });
    seedEvent(app, '2026-06-20', 'e');
    expect((await runCleanup(app)).eventsDeleted).toBe(0);
    clock.advance(20 * 24 * 60 * 60 * 1000);
    expect((await runCleanup(app)).eventsDeleted).toBe(1);
  });

  it('removes the uploads folder of deleted events only', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'amigo-cleanup-'));
    app = await buildApp({ config: { dataDir: tmp }, clock: createManualClock(NOW) });
    const old = seedEvent(app, '2026-01-01', 'old');
    const recent = seedEvent(app, '2026-07-10', 'recent');
    for (const id of [old.eventId, recent.eventId]) {
      await mkdir(path.join(tmp, 'uploads', String(id)), { recursive: true });
      await writeFile(path.join(tmp, 'uploads', String(id), '1-abc.webp'), 'x');
    }
    await runCleanup(app);
    expect(existsSync(path.join(tmp, 'uploads', String(old.eventId)))).toBe(false);
    expect(existsSync(path.join(tmp, 'uploads', String(recent.eventId)))).toBe(true);
    await expect(runCleanup(app)).resolves.toMatchObject({ eventsDeleted: 0 });
  });

  it('purges stale tokens and orphan pin_reset tokens only', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' }, clock: createManualClock(NOW) });
    const live = seedEvent(app, '2026-07-20', 'live');
    const ins = app.db.prepare('INSERT INTO tokens (kind, token_hash, subject_id, expires_at, used_at) VALUES (?, ?, ?, ?, ?)');
    ins.run('password_reset', 'h-expired', 1, '2026-06-01T00:00:00.000Z', null);
    ins.run('email_verify', 'h-used', 1, '2026-07-02T00:00:00.000Z', '2026-06-20T00:00:00.000Z');
    ins.run('pin_reset', 'h-orphan', 99999, '2026-07-02T00:00:00.000Z', null);
    ins.run('pin_reset', 'h-valid', live.ids[0], '2026-07-02T00:00:00.000Z', null);
    ins.run('password_reset', 'h-fresh', 1, '2026-07-02T00:00:00.000Z', null);
    const res = await runCleanup(app);
    expect(res.tokensDeleted).toBe(3);
    const left = (app.db.prepare('SELECT token_hash FROM tokens ORDER BY token_hash').all() as { token_hash: string }[]).map((t) => t.token_hash);
    expect(left).toEqual(['h-fresh', 'h-valid']);
  });

  it('removes orphan upload folders but keeps live events and unrelated names', async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'amigo-cleanup-'));
    app = await buildApp({ config: { dataDir: tmp }, clock: createManualClock(NOW) });
    const live = seedEvent(app, '2026-07-10', 'live');
    for (const name of [String(live.eventId), '9999', 'keep-me']) {
      await mkdir(path.join(tmp, 'uploads', name), { recursive: true });
    }
    const res = await runCleanup(app);
    expect(res.orphanDirsDeleted).toBe(1);
    expect(existsSync(path.join(tmp, 'uploads', '9999'))).toBe(false);
    expect(existsSync(path.join(tmp, 'uploads', String(live.eventId)))).toBe(true);
    expect(existsSync(path.join(tmp, 'uploads', 'keep-me'))).toBe(true);
    expect((await runCleanup(app)).orphanDirsDeleted).toBe(0);
  });
});
