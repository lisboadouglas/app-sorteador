import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig, parseTrustProxy } from '../src/config.js';
import { createConsoleMailer } from '../src/lib/console-mailer.js';

describe('SESSION_SECRET', () => {
  it('production without a secret (or a short one) fails', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
    expect(loadConfig({ NODE_ENV: 'production', BASE_URL: 'https://x.example', SESSION_SECRET: '9f2c4a7be1d84036a5c9e0b7d3f1a82c64be90d7135fa8c2e7b4096d1a3c58ef' }).sessionSecret).toBe('9f2c4a7be1d84036a5c9e0b7d3f1a82c64be90d7135fa8c2e7b4096d1a3c58ef');
  });
  it('development generates a random per-process secret, never a known default', () => {
    const a = loadConfig({ NODE_ENV: 'development' });
    const b = loadConfig({ NODE_ENV: 'development' });
    expect(a.sessionSecret).not.toBe(b.sessionSecret);
    expect(a.sessionSecret.length).toBeGreaterThanOrEqual(32);
    expect(a.sessionSecretEphemeral).toBe(true);
    expect(loadConfig({ NODE_ENV: 'development', SESSION_SECRET: 'y'.repeat(20) }).sessionSecretEphemeral).toBeUndefined();
  });
  it('rejects a provided secret shorter than 16 chars', () => {
    expect(() => loadConfig({ NODE_ENV: 'development', SESSION_SECRET: 'tiny' })).toThrow(/SESSION_SECRET/);
  });
});

describe('production secret strength', () => {
  const prod = (SESSION_SECRET: string) => () => loadConfig({ NODE_ENV: 'production', BASE_URL: 'https://x.example', SESSION_SECRET });
  it('rejects public constants, placeholders and low-entropy secrets', () => {
    for (const bad of [
      'test-only-session-secret-0123456789abcdef',
      'dev-only-insecure-secret-change-me-0123456789',
      'change-me-change-me-change-me-change-me',
      'Seu-Segredo-Aqui-Seu-Segredo-Aqui-123456',
      'a'.repeat(40),
      'ab'.repeat(20),
      '0123456789'.repeat(4).slice(0, 7).repeat(6),
    ]) {
      expect(prod(bad), bad).toThrow(/SESSION_SECRET/);
    }
  });
  it('accepts a random 64-char hex secret', () => {
    expect(prod('9f2c4a7be1d84036a5c9e0b7d3f1a82c64be90d7135fa8c2e7b4096d1a3c58ef')).not.toThrow();
  });
});

describe('TRUST_PROXY', () => {
  it('rejects CIDRs covering (nearly) everything and unspecified addresses', () => {
    for (const bad of ['0.0.0.0/0', '::/0', '0.0.0.0', '::', '10.0.0.0/7', '0.0.0.0/8', '2001::/15', '10.0.0.1,0.0.0.0/0', '::ffff:0.0.0.0/96', '::ffff:0:0/96', '::ffff:0.0.0.0', '::ffff:10.0.0.0/103', '0:0:0:0:0:ffff:0:0/96', '::1/64']) {
      expect(() => parseTrustProxy(bad), bad).toThrow();
    }
    expect(parseTrustProxy('10.0.0.0/8')).toEqual(['10.0.0.0/8']);
    expect(parseTrustProxy('fd00::/16,::1')).toEqual(['fd00::/16', '::1']);
    expect(parseTrustProxy('::ffff:10.0.0.0/104')).toEqual(['::ffff:10.0.0.0/104']);
    expect(parseTrustProxy('::ffff:172.16.0.1')).toEqual(['::ffff:172.16.0.1']);
  });
  it('parses false, hops and CIDR lists', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10.0.0.0/8, 172.16.0.1,::1')).toEqual(['10.0.0.0/8', '172.16.0.1', '::1']);
    expect(parseTrustProxy('loopback')).toEqual(['loopback']);
  });
  it('rejects bare true and garbage', () => {
    expect(() => parseTrustProxy('true')).toThrow(/never/);
    expect(() => parseTrustProxy('1')).not.toThrow();
    expect(() => parseTrustProxy('10.0.0.0/99')).toThrow();
    expect(() => parseTrustProxy('not-an-ip')).toThrow();
    expect(() => loadConfig({ TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
  });
  it('only honours X-Forwarded-For from trusted proxies', async () => {
    const probe = async (trustProxy: false | string[]) => {
      const app = await buildApp({ config: { dataDir: ':memory:', trustProxy } });
      app.get('/api/ip', async (req) => ({ ip: req.ip }));
      const res = await app.inject({ url: '/api/ip', remoteAddress: '10.0.0.5', headers: { 'x-forwarded-for': '203.0.113.9' } });
      await app.close();
      return res.json().ip;
    };
    expect(await probe(false)).toBe('10.0.0.5');
    expect(await probe(['10.0.0.0/8'])).toBe('203.0.113.9');
    expect(await probe(['192.168.0.0/16'])).toBe('10.0.0.5');
  });
});

describe('request logging', () => {
  it('does not log query strings (one-time tokens)', async () => {
    const lines: string[] = [];
    const app = await buildApp({ config: { dataDir: ':memory:' }, logStream: { write: (m) => void lines.push(m) } });
    const secret = 'SUPERSECRETTOKEN123';
    await app.inject({ url: `/api/health?token=${secret}` });
    await app.close();
    const out = lines.join('');
    expect(out).toContain('/api/health');
    expect(out).not.toContain(secret);
    expect(out).not.toContain('token=');
  });
});

describe('console mailer', () => {
  const run = async (env: string) => {
    const lines: unknown[] = [];
    const log = { info: (o: unknown) => void lines.push(o) } as never;
    await createConsoleMailer(log, env).send({ to: 'a@b.co', subject: 's', text: 'https://x/verificar?token=ABC', html: '' });
    return JSON.stringify(lines);
  };
  it('prints links only in development', async () => {
    expect(await run('development')).toContain('token=ABC');
    for (const env of ['production', 'test']) {
      const out = await run(env);
      expect(out).not.toContain('token=ABC');
      expect(out).not.toContain('a@b.co');
    }
  });
});

