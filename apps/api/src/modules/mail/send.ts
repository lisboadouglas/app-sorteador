import type { FastifyInstance } from 'fastify';
import type { EmailContent } from './templates.js';

const MAX_MAILS_PER_RECIPIENT_PER_HOUR = 10;
const RECIPIENT_WINDOW_MS = 3600_000;
const MAX_TRACKED_RECIPIENTS = 20_000;
const recipientLog = new WeakMap<object, Map<string, number[]>>();

/** Global per-recipient cap (all events, all templates): stops the app being used to flood a third party. */
function recipientAllowed(app: FastifyInstance, to: string): boolean {
  let log = recipientLog.get(app);
  if (!log) recipientLog.set(app, (log = new Map()));
  const now = app.clock.now().getTime();
  const key = to.trim().toLowerCase();
  const hits = (log.get(key) ?? []).filter((t) => t > now - RECIPIENT_WINDOW_MS);
  if (hits.length >= MAX_MAILS_PER_RECIPIENT_PER_HOUR) {
    log.set(key, hits);
    const domain = key.includes('@') ? key.slice(key.lastIndexOf('@') + 1) : 'unknown';
    app.log.warn({ domain }, 'mail: per-recipient hourly cap reached, message dropped');
    return false;
  }
  hits.push(now);
  log.delete(key);
  log.set(key, hits);
  while (log.size > MAX_TRACKED_RECIPIENTS) log.delete(log.keys().next().value as string);
  return true;
}

/** Sends an e-mail and never throws. Returns false (and logs the recipient domain only) on failure. */
export async function sendMailSafe(app: FastifyInstance, to: string, content: EmailContent): Promise<boolean> {
  if (!recipientAllowed(app, to)) return false;
  try {
    await app.mailer.send({ to, subject: content.subject, text: content.text, html: content.html });
    return true;
  } catch (err) {
    const domain = to.includes('@') ? to.slice(to.lastIndexOf('@') + 1) : 'unknown';
    app.log.error({ domain, subject: content.subject, err: err instanceof Error ? err.message : 'unknown error' }, 'mail: send failed');
    return false;
  }
}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
}

/** Like sendMailSafe but retries with exponential backoff (baseDelayMs, x2, ...). Never throws. */
export async function sendMailWithRetry(
  app: FastifyInstance,
  to: string,
  content: EmailContent,
  { attempts = 3, baseDelayMs = 500 }: RetryOptions = {},
): Promise<boolean> {
  if (!recipientAllowed(app, to)) return false;
  const max = Math.max(1, Math.floor(attempts));
  const domain = to.includes('@') ? to.slice(to.lastIndexOf('@') + 1) : 'unknown';
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      await app.mailer.send({ to, subject: content.subject, text: content.text, html: content.html });
      return true;
    } catch (err) {
      app.log.error(
        { domain, subject: content.subject, attempt, err: err instanceof Error ? err.message : 'unknown error' },
        'mail: send failed',
      );
      if (attempt < max) await new Promise<void>((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
  return false;
}
