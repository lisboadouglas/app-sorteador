import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import { loadConfig, type Config } from '../../config.js';
import { createMailer, createMemoryMailer } from './mailer.js';
import { sendMailSafe, sendMailWithRetry } from './send.js';
import {
  drawDoneEmail,
  drawRedoneEmail,
  organizerPasswordReset,
  organizerVerifyEmail,
  participantPinReset,
} from './templates.js';

const link = 'https://app.example.com/x?token=abc';
const log = { info: vi.fn() };

function cfg(mail: Partial<Config['mail']>, nodeEnv: Config['nodeEnv'] = 'test'): Config {
  const base = loadConfig({ NODE_ENV: 'test' });
  return { ...base, nodeEnv, mail: { ...base.mail, ...mail } };
}

describe('templates', () => {
  it('include the link in text and html, with a subject', () => {
    for (const c of [
      organizerVerifyEmail({ link }),
      organizerPasswordReset({ link }),
      participantPinReset({ eventName: 'Natal', link }),
      drawDoneEmail({ participantName: 'Ana', eventName: 'Natal', eventDate: '2026-12-25', giftValue: 50, link }),
      drawRedoneEmail({ participantName: 'Ana', eventName: 'Natal', eventDate: '2026-12-25', giftValue: 50, link }),
    ]) {
      expect(c.subject.length).toBeGreaterThan(0);
      expect(c.subject.length).toBeLessThan(40);
      expect(c.text).toContain(link);
      expect(c.html).toContain(link);
    }
  });

  it('escapes interpolated values in html', () => {
    const c = drawDoneEmail({
      participantName: '<script>alert(1)</script>',
      eventName: '"><img src=x onerror=1>',
      eventDate: '2026-12-25',
      giftValue: 10,
      link: 'https://a.example/?a=1&b="2"',
    });
    expect(c.html).not.toContain('<script>');
    expect(c.html).not.toContain('<img');
    expect(c.html).toContain('&lt;script&gt;');
    expect(c.html).toContain('a=1&amp;b=&quot;2&quot;');
    const p = participantPinReset({ eventName: '<b>x</b>', link });
    expect(p.html).not.toContain('<b>x</b>');
  });

  it('formats date as DD/MM/YYYY and value as R$', () => {
    const c = drawDoneEmail({ participantName: 'Ana', eventName: 'Natal', eventDate: '2026-12-25', giftValue: 1234.5, link });
    expect(c.text).toContain('25/12/2026');
    expect(c.text).toContain('R$ 1.234,50');
    expect(c.html).toContain('R$ 1.234,50');
  });

  it('omits the gift value when absent and never mentions who was drawn', () => {
    const c = drawRedoneEmail({ participantName: 'Ana', eventName: 'Natal', eventDate: '2026-12-25', link });
    expect(c.text).not.toContain('R$');
    expect(c.text.toLowerCase()).not.toMatch(/voce tirou:|tirou o|tirou a /);
    expect(c.text).toContain('/x?token=abc');
  });
});

describe('memory mailer', () => {
  it('records and clears messages', async () => {
    const m = createMemoryMailer();
    await m.send({ to: 'a@b.com', subject: 's', text: 't', html: 'h' });
    expect(m.sent).toHaveLength(1);
    expect(m.sent[0]?.to).toBe('a@b.com');
    m.clear();
    expect(m.sent).toHaveLength(0);
  });
});

describe('createMailer', () => {
  it('validates missing keys with clear errors', () => {
    expect(() => createMailer(cfg({ provider: 'resend', resendApiKey: undefined }))).toThrow(/RESEND_API_KEY/);
    expect(() => createMailer(cfg({ provider: 'smtp', smtp: { port: 587, secure: false } }))).toThrow(/SMTP_HOST/);
    expect(() =>
      createMailer(cfg({ provider: 'smtp', smtp: { host: 'h', port: 587, secure: false, user: 'u' } })),
    ).toThrow(/SMTP_USER and SMTP_PASS/);
  });

  it('resend posts to the Resend API with bearer key', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    const mailer = createMailer(cfg({ provider: 'resend', resendApiKey: 're_123', from: 'A <a@x.com>' }), {
      fetch: fetchMock as unknown as typeof fetch,
    });
    await mailer.send({ to: 'u@d.com', subject: 's', text: 't', html: 'h' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_123');
    expect(JSON.parse(init.body as string)).toMatchObject({ from: 'A <a@x.com>', to: ['u@d.com'], subject: 's' });
  });

  it('resend rejects on non-2xx without leaking the body', async () => {
    const fetchMock = vi.fn(async () => new Response('secret detail', { status: 422 }));
    const mailer = createMailer(cfg({ provider: 'resend', resendApiKey: 'k' }), { fetch: fetchMock as unknown as typeof fetch });
    await expect(mailer.send({ to: 'u@d.com', subject: 's', text: 't', html: 'h' })).rejects.toThrow('HTTP 422');
  });

  it('smtp creates a mailer without connecting', () => {
    const m = createMailer(cfg({ provider: 'smtp', smtp: { host: 'smtp.invalid', port: 587, secure: false } }));
    expect(typeof m.send).toBe('function');
  });

  it('console in production logs only subject and domain', async () => {
    log.info.mockClear();
    const m = createMailer(cfg({ provider: 'console' }, 'production'), { log });
    await m.send({ to: 'user@dom.com', subject: 'Assunto', text: 'https://x/?token=SECRET', html: '' });
    const logged = JSON.stringify(log.info.mock.calls);
    expect(logged).toContain('dom.com');
    expect(logged).toContain('Assunto');
    expect(logged).not.toContain('SECRET');
    expect(logged).not.toContain('user@');
  });

  it('buildApp uses the console provider by default', async () => {
    const app = await buildApp({ config: { dataDir: ':memory:' } });
    await expect(app.mailer.send({ to: 'a@b.com', subject: 's', text: 't', html: 'h' })).resolves.toBeUndefined();
    await app.close();
  });
});

describe('sendMailSafe', () => {
  it('returns true on success and false (no throw) on failure', async () => {
    const memory = createMemoryMailer();
    const app = await buildApp({ config: { dataDir: ':memory:' }, mailer: memory });
    const content = organizerVerifyEmail({ link });
    expect(await sendMailSafe(app, 'a@b.com', content)).toBe(true);
    expect(memory.sent).toHaveLength(1);

    const failing = { send: vi.fn(async () => Promise.reject(new Error('boom'))) };
    const app2 = await buildApp({ config: { dataDir: ':memory:' }, mailer: failing });
    expect(await sendMailSafe(app2, 'a@b.com', content)).toBe(false);
    await app.close();
    await app2.close();
  });
});

describe('sendMailWithRetry', () => {
  afterEach(() => vi.useRealTimers());

  it('retries with exponential backoff until it succeeds', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('e1')).mockRejectedValueOnce(new Error('e2')).mockResolvedValue(undefined);
    const app = await buildApp({ config: { dataDir: ':memory:' }, mailer: { send } });
    vi.useFakeTimers();
    const p = sendMailWithRetry(app, 'a@b.com', organizerVerifyEmail({ link }), { baseDelayMs: 500 });
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe(true);
    expect(send).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
    await app.close();
  });

  it('gives up after the attempts and never throws', async () => {
    const send = vi.fn().mockRejectedValue(new Error('down'));
    const app = await buildApp({ config: { dataDir: ':memory:' }, mailer: { send } });
    vi.useFakeTimers();
    const p = sendMailWithRetry(app, 'a@b.com', organizerVerifyEmail({ link }), { attempts: 3, baseDelayMs: 10 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
    await app.close();
  });
});
