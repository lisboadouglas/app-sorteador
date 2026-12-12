import { vi } from 'vitest';

type Handler = (body: unknown, init: RequestInit) => { status?: number; json?: unknown };
export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Stubs global fetch with a route table keyed by "METHOD /path" (path without /api). */
export function mockFetch(routes: Record<string, Handler | { status?: number; json?: unknown }>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input).replace(/^\/api/, '');
    const method = init.method ?? 'GET';
    let body: unknown = init.body;
    if (typeof body === 'string') body = JSON.parse(body);
    calls.push({ method, path, body });
    const entry = routes[`${method} ${path}`];
    if (!entry) return new Response(JSON.stringify({ code: 'not_found', message: 'nf' }), { status: 404 });
    const r = typeof entry === 'function' ? entry(body, init) : entry;
    const status = r.status ?? (r.json === undefined ? 204 : 200);
    return new Response(status === 204 ? null : JSON.stringify(r.json ?? null), { status });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

export const unauth = { status: 401, json: { code: 'unauthenticated', message: 'x' } };
