/**
 * E2E harness. Boots the BUILT api (apps/api/dist) on a fresh temp DATA_DIR, serves the BUILT web app, and exposes
 * test-only endpoints under /__test/*. Everything test-only lives in this file; nothing is added to apps/api/src.
 *
 * Run `npm run build` first. Port: E2E_PORT (default 4173).
 * NODE_ENV=test is used so the per-route IP rate limits (which would throttle many logins from one 127.0.0.1) fall back
 * to the global limit, which is raised here. The PIN lockout (per participant) is unaffected.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../../apps/api/dist/app.js';
import { createManualClock } from '../../apps/api/dist/lib/clock.js';
import { createMemoryMailer } from '../../apps/api/dist/modules/mail/index.js';
import { runCleanup } from '../../apps/api/dist/modules/cleanup/index.js';

const port = Number(process.env.E2E_PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const dataDir = await mkdtemp(path.join(tmpdir(), 'amigo-e2e-'));

const clock = createManualClock(new Date());
const mailer = createMemoryMailer();

const app = await buildApp({
  clock,
  mailer,
  config: { nodeEnv: 'test', port, host: '127.0.0.1', baseUrl: origin, dataDir, rateLimitMax: 1_000_000, logLevel: 'warn' },
});

const noLimit = { config: { rateLimit: false } };

app.get('/__test/mails', noLimit, async (request) => {
  const { to } = request.query as { to?: string };
  return mailer.sent.filter((m) => !to || m.to === to.toLowerCase());
});

app.get('/__test/clock', noLimit, async () => ({ now: clock.now().toISOString() }));

app.post('/__test/clock/advance', noLimit, async (request) => {
  const { ms } = request.body as { ms: number };
  clock.advance(ms);
  return { now: clock.now().toISOString() };
});

app.post('/__test/clock/set', noLimit, async (request) => {
  const { iso } = request.body as { iso: string };
  clock.set(iso);
  return { now: clock.now().toISOString() };
});

app.post('/__test/cleanup', noLimit, async () => runCleanup(app));

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

app.get('/__test/uploads', noLimit, async () => ({ files: await listFiles(path.join(dataDir, 'uploads')) }));

app.post('/__test/reset', noLimit, async () => {
  app.db.exec('DELETE FROM tokens; DELETE FROM organizers;');
  await rm(path.join(dataDir, 'uploads'), { recursive: true, force: true });
  mailer.clear();
  clock.set(new Date());
  return { ok: true };
});

const shutdown = async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port, host: '127.0.0.1' });
console.log(`e2e harness listening on ${origin} (data: ${dataDir})`);
