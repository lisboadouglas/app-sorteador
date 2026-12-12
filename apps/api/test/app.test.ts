import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { hashSecret, hashToken, randomToken, verifySecret } from '../src/lib/hash.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('buildApp', () => {
  it('serves /api/health and creates all tables', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' } });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });

    const tables = (app.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
      (t) => t.name,
    );
    for (const t of ['organizers', 'events', 'participants', 'wishes', 'exclusions', 'assignments', 'tokens']) {
      expect(tables).toContain(t);
    }
    expect(app.db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('returns the shared error shape for unknown api routes', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' } });
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ code: 'not_found', message: 'Recurso não encontrado' });
  });

  it('enforces unique name_key per event and cascades deletes', async () => {
    app = await buildApp({ config: { dataDir: ':memory:' } });
    const { db } = app;
    db.prepare("INSERT INTO organizers(email,password_hash) VALUES('o@x.co','h')").run();
    db.prepare("INSERT INTO events(organizer_id,name,event_date,signup_deadline,public_token) VALUES(1,'e','2026-12-25','2026-12-20','tok')").run();
    const ins = db.prepare("INSERT INTO participants(event_id,name,name_key,email,pin_hash) VALUES(1,?,?,'a@x.co','h')");
    ins.run('Ana', 'ana');
    expect(() => ins.run('ANA', 'ana')).toThrow(/UNIQUE/);
    db.prepare('DELETE FROM organizers WHERE id=1').run();
    expect(db.prepare('SELECT COUNT(*) c FROM participants').get()).toEqual({ c: 0 });
  });
});

describe('helpers', () => {
  it('hashes and verifies secrets and tokens', async () => {
    const h = await hashSecret('1234');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifySecret('1234', h)).toBe(true);
    expect(await verifySecret('4321', h)).toBe(false);
    expect(await verifySecret('1234', 'garbage')).toBe(false);
    const t = randomToken();
    expect(t).not.toBe(randomToken());
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('validates env', () => {
    expect(loadConfig({}).port).toBe(3000);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ MAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
  });
});
