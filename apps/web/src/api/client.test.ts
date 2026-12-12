import { describe, expect, it } from 'vitest';
import { ApiError, api, friendlyMessage, lockedMinutes } from './client';
import { mockFetch } from '../test/mockFetch';

describe('api client', () => {
  it('parses {code,message,details} errors into ApiError', async () => {
    mockFetch({ 'POST /x': { status: 409, json: { code: 'name_taken', message: 'dup', details: { a: 1 } } } });
    const err = await api('/x', { method: 'POST', body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('name_taken');
    expect((err as ApiError).details).toEqual({ a: 1 });
  });

  it.each([
    ['name_taken', /nome já foi usado/],
    ['invalid_credentials', /incorretos/],
    ['signup_closed', /encerrados/],
    ['draw_impossible', /não existe sorteio possível/],
    ['too_few_participants', /pelo menos 3/],
    ['wish_limit', /5 ideias/],
    ['email_not_verified', /Confirme seu e-mail/],
  ])('maps %s to a friendly pt-BR message', (code, re) => {
    expect(friendlyMessage(new ApiError(400, code, 'raw english'))).toMatch(re);
  });

  it('never leaks unknown server messages', () => {
    expect(friendlyMessage(new ApiError(500, 'boom', 'stack trace'))).toBe('Algo deu errado. Tente novamente em instantes.');
    expect(friendlyMessage(new Error('x'))).toMatch(/Algo deu errado/);
  });

  it('reports remaining lock minutes (rounded up, min 1)', () => {
    const now = Date.parse('2026-01-01T10:00:00Z');
    const e = new ApiError(423, 'locked', 'l', { lockedUntil: '2026-01-01T10:12:10Z' });
    expect(lockedMinutes(e, now)).toBe(13);
    expect(lockedMinutes(new ApiError(423, 'locked', 'l', { lockedUntil: '2026-01-01T09:00:00Z' }), now)).toBe(1);
    expect(lockedMinutes(new ApiError(401, 'x', 'l'), now)).toBeNull();
  });

  it('accepts lockedUntil at top level of the body', async () => {
    mockFetch({ 'POST /l': { status: 423, json: { code: 'locked', message: 'l', lockedUntil: new Date(Date.now() + 5 * 60_000).toISOString() } } });
    const err = (await api('/l', { method: 'POST' }).catch((e: unknown) => e)) as ApiError;
    expect(friendlyMessage(err)).toMatch(/Tente novamente em [56] minutos/);
  });

  it('maps network failures and handles 204', async () => {
    mockFetch({ 'GET /ok': { status: 204 } });
    await expect(api('/ok')).resolves.toBeUndefined();
    const fail = (await import('vitest')).vi;
    fail.stubGlobal('fetch', fail.fn(async () => Promise.reject(new TypeError('down'))));
    const err = (await api('/ok').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('network');
    expect(friendlyMessage(err)).toMatch(/conectar/);
  });
});

describe('error table (fix round 1)', () => {
  it.each([
    ['invalid_token', /Link inválido, expirado ou senha incorreta/],
    ['file_too_large', /5 MB/],
    ['unsupported_image', /JPEG, PNG ou WebP/],
    ['already_participating', /já está participando/],
    ['exclusions_too_restrictive', /menos de 2 pessoas/],
    ['bad_origin', /bloqueada por segurança/],
    ['rate_limited', /Muitas tentativas/],
    ['already_drawn', /já foi realizado/],
    ['not_drawn', /ainda não foi realizado/],
  ])('maps %s', (code, re) => {
    expect(friendlyMessage(new ApiError(400, code, 'raw'))).toMatch(re);
  });
});
