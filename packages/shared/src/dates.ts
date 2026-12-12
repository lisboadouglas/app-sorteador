import { SIGNUP_DEADLINE_DAYS_BEFORE_EVENT } from './constants.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(value: string): number {
  const match = ISO_DATE.exec(value);
  if (!match) throw new RangeError(`Data inválida: ${value}`);
  const [, y, m, d] = match;
  const ms = Date.UTC(Number(y), Number(m) - 1, Number(d));
  if (new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new RangeError(`Data inválida: ${value}`);
  }
  return ms;
}

function formatIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Latest allowed signup deadline (YYYY-MM-DD): event date minus 5 days. */
export function maxSignupDeadline(eventDate: string): string {
  return formatIsoDate(parseIsoDate(eventDate) - SIGNUP_DEADLINE_DAYS_BEFORE_EVENT * DAY_MS);
}

/** True when signupDeadline <= eventDate - 5 days. Returns false for malformed dates. */
export function isSignupDeadlineValid(eventDate: string, signupDeadline: string): boolean {
  try {
    return parseIsoDate(signupDeadline) <= parseIsoDate(eventDate) - SIGNUP_DEADLINE_DAYS_BEFORE_EVENT * DAY_MS;
  } catch {
    return false;
  }
}
