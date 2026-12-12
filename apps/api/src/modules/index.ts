import type { FastifyPluginAsync } from 'fastify';
import security from './security/routes.js';
import auth from './auth/routes.js';
import wishes from './wishes/routes.js';
import participants from './participants/routes.js';
import events from './events/routes.js';
import match from './match/routes.js';

// One entry per feature module. Each module lives in src/modules/<name>/routes.ts and has
// `export default async function (app) { ... }`. To register one, add an import line below
// and append it to the array (one line each, to keep merges trivial).
// e.g.: import auth from './auth/routes.js';
export const modules: FastifyPluginAsync[] = [security, auth, participants, events, match, wishes];
