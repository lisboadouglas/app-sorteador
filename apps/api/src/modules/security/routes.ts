import type { FastifyInstance } from 'fastify';
import { AppError } from '../../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth (cookies are also SameSite=Lax): every non-GET/HEAD/OPTIONS request (whatever the path encoding) that carry an Origin header
 * must come from the app's own origin (baseUrl). Requests without Origin (non-browser clients, tests) pass.
 * Registered non-encapsulated so the hook covers every module registered after it.
 */
async function originCheck(app: FastifyInstance): Promise<void> {
  const allowed = new URL(app.config.baseUrl).origin;
  app.addHook('onRequest', async (request) => {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin === undefined) return;
    if (origin !== allowed) throw new AppError(403, 'bad_origin', 'Origem da requisição não permitida');
  });
}

(originCheck as unknown as Record<symbol, boolean>)[Symbol.for('skip-override')] = true;

export default originCheck;
