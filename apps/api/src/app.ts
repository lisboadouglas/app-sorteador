import './types.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { PHOTO_MAX_BYTES } from '@amigo/shared';
import { loadConfig, type Config } from './config.js';
import { openDb, type Db } from './db/index.js';
import { systemClock, type Clock } from './lib/clock.js';
import { errorBody, registerErrorHandlers } from './lib/errors.js';
import { modules } from './modules/index.js';
import { startCleanupJob } from './modules/cleanup/index.js';
import { createMailer } from './modules/mail/mailer.js';
import type { Mailer } from './modules/mail/types.js';

export interface BuildAppOptions {
  db?: Db;
  mailer?: Mailer;
  clock?: Clock;
  /** Overrides merged over loadConfig(process.env). Tests: { dataDir: ':memory:' }. */
  config?: Partial<Config>;
  /** Start background jobs (daily cleanup). Default false; server.ts passes true. */
  startJobs?: boolean;
  /** Enables logging into this stream even under NODE_ENV=test (used by tests). */
  logStream?: { write(msg: string): void };
}

const defaultWebDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config: Config = { ...loadConfig(process.env), ...opts.config };

  const { trustProxy } = config;
  const logging = config.nodeEnv !== 'test' || opts.logStream !== undefined;
  const app = Fastify({
    // A hop count is only safe when the app is reachable solely through the proxy; prefer CIDRs.
    trustProxy: typeof trustProxy === 'number' ? (_address: string, hop: number) => hop < trustProxy : trustProxy,
    logger: logging
      ? {
          level: config.logLevel,
          redact: ['req.headers.cookie', 'req.headers.authorization'],
          // Never log query strings: they carry one-time tokens (verification/reset links).
          serializers: {
            req: (request: { method: string; url: string }) => ({
              method: request.method,
              url: request.url.split('?')[0],
            }),
          },
          ...(opts.logStream ? { stream: opts.logStream } : {}),
        }
      : false,
  });
  if (config.sessionSecretEphemeral) {
    app.log.warn('SESSION_SECRET not set: using a random per-process secret (sessions reset on restart)');
  }

  const ownsDb = !opts.db;
  const db = opts.db ?? openDb(config.dataDir);
  app.decorate('db', db);
  app.decorate('config', config);
  app.decorate('clock', opts.clock ?? systemClock);
  app.decorate('mailer', opts.mailer ?? createMailer(config, { log: app.log }));
  if (ownsDb) app.addHook('onClose', async () => void db.close());

  registerErrorHandlers(app);

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        imgSrc: ["'self'", 'data:', 'blob:'],
        upgradeInsecureRequests: config.baseUrl.startsWith('https://') ? [] : null,
      },
    },
  });
  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(rateLimit, { global: true, max: config.rateLimitMax, timeWindow: '1 minute' });
  await app.register(multipart, { limits: { fileSize: PHOTO_MAX_BYTES, files: 1 } });

  app.get('/api/health', { config: { rateLimit: false } }, async () => ({ status: 'ok' }));

  for (const mod of modules) await app.register(mod);

  const webDist = config.webDistDir ?? defaultWebDist;
  const hasWeb = existsSync(webDist);
  if (hasWeb) await app.register(fastifyStatic, { root: webDist });
  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url === '/api' || request.url.startsWith('/api/');
    if (hasWeb && request.method === 'GET' && !isApi) return reply.type('text/html').sendFile('index.html');
    return reply.status(404).send(errorBody('not_found', 'Recurso não encontrado'));
  });

  if (opts.startJobs) startCleanupJob(app);

  return app;
}
