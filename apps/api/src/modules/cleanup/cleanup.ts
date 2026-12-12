import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { CLEANUP_DAYS_AFTER_EVENT } from '@amigo/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_RETENTION_DAYS = 7;
const INTERVAL_MS = DAY_MS;

export interface CleanupResult {
  eventsDeleted: number;
  tokensDeleted: number;
  orphanDirsDeleted: number;
}

/** Deletes events whose event_date + 30 days is before today (UTC), their upload folders and stale tokens. Idempotent. */
export async function runCleanup(app: FastifyInstance): Promise<CleanupResult> {
  const now = app.clock.now();
  const today = now.toISOString().slice(0, 10);
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - CLEANUP_DAYS_AFTER_EVENT * DAY_MS).toISOString().slice(0, 10);

  const expired = app.db.prepare('SELECT id FROM events WHERE event_date < ?').all(cutoff) as { id: number }[];

  let eventsDeleted = 0;
  if (expired.length > 0) {
    const del = app.db.prepare('DELETE FROM events WHERE id = ?');
    const uploadsRoot = path.resolve(app.config.dataDir, 'uploads');
    for (const { id } of expired) {
      if (!Number.isInteger(id) || id <= 0) continue;
      del.run(id);
      eventsDeleted++;
      if (app.config.dataDir !== ':memory:') {
        const dir = path.resolve(uploadsRoot, String(id));
        if (path.dirname(dir) === uploadsRoot) await rm(dir, { recursive: true, force: true });
      }
    }
  }

  let orphanDirsDeleted = 0;
  if (app.config.dataDir !== ':memory:') {
    const uploadsRoot = path.resolve(app.config.dataDir, 'uploads');
    const entries = await readdir(uploadsRoot, { withFileTypes: true }).catch(() => []);
    const exists = app.db.prepare('SELECT 1 FROM events WHERE id = ?');
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[1-9][0-9]{0,15}$/.test(entry.name)) continue;
      if (exists.get(Number(entry.name))) continue;
      await rm(path.join(uploadsRoot, entry.name), { recursive: true, force: true });
      orphanDirsDeleted++;
    }
  }

  const tokenCutoff = new Date(now.getTime() - TOKEN_RETENTION_DAYS * DAY_MS).toISOString();
  const tokensDeleted = app.db
    .prepare(
      `DELETE FROM tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)
         OR (kind = 'pin_reset' AND subject_id NOT IN (SELECT id FROM participants))`,
    )
    .run(tokenCutoff, tokenCutoff).changes;

  app.log.info({ eventsDeleted, tokensDeleted, orphanDirsDeleted }, 'cleanup: finished');
  return { eventsDeleted, tokensDeleted, orphanDirsDeleted };
}

/** Runs the cleanup once now and then every 24 h; stops when the app closes. */
export function startCleanupJob(app: FastifyInstance): void {
  const run = () => {
    runCleanup(app).catch((err: unknown) => {
      app.log.error({ err: err instanceof Error ? err.message : 'unknown error' }, 'cleanup: failed');
    });
  };
  run();
  const timer = setInterval(run, INTERVAL_MS);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
}
