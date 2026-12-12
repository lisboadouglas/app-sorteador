import { describe, expect, it } from 'vitest';
import { isSignupDeadlineValid, maxSignupDeadline } from './dates.js';

describe('maxSignupDeadline', () => {
  it('subtracts 5 days', () => {
    expect(maxSignupDeadline('2026-12-25')).toBe('2026-12-20');
  });
  it('crosses month and year boundaries', () => {
    expect(maxSignupDeadline('2027-01-03')).toBe('2026-12-29');
    expect(maxSignupDeadline('2024-03-03')).toBe('2024-02-27');
  });
  it('throws on invalid dates', () => {
    expect(() => maxSignupDeadline('2026-02-30')).toThrow(RangeError);
    expect(() => maxSignupDeadline('nope')).toThrow(RangeError);
  });
});

describe('isSignupDeadlineValid', () => {
  it('accepts exactly 5 days before and earlier', () => {
    expect(isSignupDeadlineValid('2026-12-25', '2026-12-20')).toBe(true);
    expect(isSignupDeadlineValid('2026-12-25', '2026-12-01')).toBe(true);
  });
  it('rejects less than 5 days before', () => {
    expect(isSignupDeadlineValid('2026-12-25', '2026-12-21')).toBe(false);
    expect(isSignupDeadlineValid('2026-12-25', '2026-12-25')).toBe(false);
  });
  it('rejects malformed input', () => {
    expect(isSignupDeadlineValid('2026-12-25', 'x')).toBe(false);
  });
});
