import type { Config } from './config.js';
import type { Db } from './db/index.js';
import type { Clock } from './lib/clock.js';
import type { Mailer } from './modules/mail/types.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    mailer: Mailer;
    clock: Clock;
    config: Config;
  }
}
