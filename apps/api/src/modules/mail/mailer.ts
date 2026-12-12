import type { FastifyBaseLogger } from 'fastify';
import nodemailer from 'nodemailer';
import type { Config } from '../../config.js';
import { createConsoleMailer } from '../../lib/console-mailer.js';
import type { MailMessage, Mailer } from './types.js';

const RESEND_URL = 'https://api.resend.com/emails';

export interface MemoryMailer extends Mailer {
  readonly sent: MailMessage[];
  clear(): void;
}

/** In-memory mailer for tests: records every message in `.sent`. */
export function createMemoryMailer(): MemoryMailer {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push({ ...message });
    },
    clear() {
      sent.length = 0;
    },
  };
}

export interface CreateMailerOptions {
  log?: Pick<FastifyBaseLogger, 'info'>;
  /** Injected in tests so no network is used. */
  fetch?: typeof fetch;
}

function domainOf(to: string): string {
  return to.includes('@') ? to.slice(to.lastIndexOf('@') + 1) : 'unknown';
}

export function createMailer(config: Config, opts: CreateMailerOptions = {}): Mailer {
  const { provider, from } = config.mail;

  if (provider === 'resend') {
    const apiKey = config.mail.resendApiKey;
    if (!apiKey) throw new Error('MAIL_PROVIDER=resend requires RESEND_API_KEY');
    const doFetch = opts.fetch ?? fetch;
    return {
      async send({ to, subject, text, html }) {
        const res = await doFetch(RESEND_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [to], subject, text, html }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new Error(`Resend responded with HTTP ${res.status}`);
      },
    };
  }

  if (provider === 'smtp') {
    const { host, port, user, pass, secure } = config.mail.smtp;
    if (!host) throw new Error('MAIL_PROVIDER=smtp requires SMTP_HOST');
    if ((user && !pass) || (!user && pass)) throw new Error('SMTP_USER and SMTP_PASS must be set together');
    const transport = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user && pass ? { auth: { user, pass } } : {}),
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    return {
      async send({ to, subject, text, html }) {
        await transport.sendMail({ from, to, subject, text, html });
      },
    };
  }

  const log = opts.log;
  if (!log) throw new Error('console mailer requires a logger');
  if (config.nodeEnv === 'production') {
    return {
      async send({ to, subject }) {
        log.info({ domain: domainOf(to), subject }, 'console mailer: e-mail not sent');
      },
    };
  }
  return createConsoleMailer(log as FastifyBaseLogger);
}
