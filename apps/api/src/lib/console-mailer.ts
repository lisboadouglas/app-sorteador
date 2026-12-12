import type { FastifyBaseLogger } from 'fastify';
import type { Mailer } from '../modules/mail/types.js';

/**
 * Dev/default mailer: logs the message instead of sending it (MAIL_PROVIDER=console).
 * Body (which carries one-time links) is only logged when NODE_ENV is 'development'; elsewhere only domain + subject.
 */
export function createConsoleMailer(log: FastifyBaseLogger, nodeEnv: string = process.env.NODE_ENV ?? 'development'): Mailer {
  return {
    async send({ to, subject, text }) {
      if (nodeEnv === 'development') {
        log.info({ to, subject, text }, 'console mailer: e-mail not sent');
      } else {
        log.info({ domain: to.split('@').pop(), subject }, 'console mailer: e-mail not sent');
      }
    },
  };
}
