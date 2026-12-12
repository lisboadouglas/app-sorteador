import type { APIRequestContext } from '@playwright/test';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function resetHarness(request: APIRequestContext): Promise<void> {
  const res = await request.post('/__test/reset');
  if (!res.ok()) throw new Error(`harness reset failed: ${res.status()}`);
}

export async function getMails(request: APIRequestContext, to?: string): Promise<Mail[]> {
  const res = await request.get('/__test/mails', { params: to ? { to } : {} });
  return (await res.json()) as Mail[];
}

/** Waits (auto-retrying, no fixed sleep) until at least `count` mails exist for the recipient, and returns them. */
export async function waitForMails(request: APIRequestContext, to: string, count = 1): Promise<Mail[]> {
  const { expect } = await import('@playwright/test');
  let found: Mail[] = [];
  await expect
    .poll(async () => {
      found = await getMails(request, to);
      return found.length;
    }, { message: `waiting for ${count} mail(s) to ${to}` })
    .toBeGreaterThanOrEqual(count);
  return found;
}

/** First http(s) URL found in the plain-text body, returned as path+query relative to the app. */
export function linkFrom(mail: Mail): string {
  const m = /https?:\/\/[^\s"<>]+/.exec(mail.text);
  if (!m) throw new Error(`no link in mail "${mail.subject}": ${mail.text}`);
  const url = new URL(m[0]);
  return url.pathname + url.search;
}

export async function advanceClock(request: APIRequestContext, ms: number): Promise<void> {
  const res = await request.post('/__test/clock/advance', { data: { ms } });
  if (!res.ok()) throw new Error(`clock advance failed: ${res.status()}`);
}

export async function setClock(request: APIRequestContext, iso: string): Promise<void> {
  const res = await request.post('/__test/clock/set', { data: { iso } });
  if (!res.ok()) throw new Error(`clock set failed: ${res.status()}`);
}

export async function clockNow(request: APIRequestContext): Promise<Date> {
  const res = await request.get('/__test/clock');
  return new Date(((await res.json()) as { now: string }).now);
}

/** YYYY-MM-DD, `days` after the harness clock's current UTC date. */
export async function dateFromNow(request: APIRequestContext, days: number): Promise<string> {
  const now = await clockNow(request);
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export async function uploadedFiles(request: APIRequestContext): Promise<string[]> {
  const res = await request.get('/__test/uploads');
  return ((await res.json()) as { files: string[] }).files;
}

export const SUBJECT = {
  verify: 'Confirme seu e-mail',
  pinReset: 'Redefinir seu PIN',
  locked: 'Acesso bloqueado temporariamente',
} as const;

/**
 * Waits (expect.poll, mails are sent in the background with retry) until at least `count` mails with exactly this subject
 * exist for the recipient, and returns all of them in arrival order. Never "the last mail": other mails (lock notices) may interleave.
 */
export async function waitForMailsBySubject(request: APIRequestContext, to: string, subject: string, count = 1): Promise<Mail[]> {
  const { expect } = await import('@playwright/test');
  let found: Mail[] = [];
  await expect
    .poll(async () => {
      found = (await getMails(request, to)).filter((m) => m.subject === subject);
      return found.length;
    }, { message: `waiting for ${count} "${subject}" mail(s) to ${to}` })
    .toBeGreaterThanOrEqual(count);
  return found;
}
