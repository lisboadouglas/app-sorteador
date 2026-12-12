import { describe, expect, it } from 'vitest';
import {
  WISH_LIMIT,
  eventCreateSchema,
  exclusionPairSchema,
  organizerRegisterSchema,
  organizerVerifySchema,
  participantRegisterSchema,
  wishItemSchema,
} from './index.js';

const baseEvent = { name: 'Natal', eventDate: '2026-12-25', signupDeadline: '2026-12-20' };

describe('schemas', () => {
  it('limits wishes to 5', () => {
    expect(WISH_LIMIT).toBe(5);
  });
  it('event: accepts deadline 5 days before, rejects later', () => {
    expect(eventCreateSchema.safeParse(baseEvent).success).toBe(true);
    const bad = eventCreateSchema.safeParse({ ...baseEvent, signupDeadline: '2026-12-21' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(['signupDeadline']);
  });
  it('participant: validates name, email and PIN', () => {
    const ok = participantRegisterSchema.parse({ name: ' Ana ', email: ' ANA@Example.com ', pin: '0123' });
    expect(ok).toEqual({ name: 'Ana', email: 'ana@example.com', pin: '0123' });
    expect(participantRegisterSchema.safeParse({ name: '', email: 'a@b.co', pin: '1234' }).success).toBe(false);
    expect(participantRegisterSchema.safeParse({ name: 'x'.repeat(61), email: 'a@b.co', pin: '1234' }).success).toBe(false);
    expect(participantRegisterSchema.safeParse({ name: 'Ana', email: 'a@b.co', pin: '123' }).success).toBe(false);
    expect(participantRegisterSchema.safeParse({ name: 'Ana', email: 'a@b.co', pin: '12a4' }).success).toBe(false);
    expect(participantRegisterSchema.safeParse({ name: 'Ana', email: 'nope', pin: '1234' }).success).toBe(false);
  });
  it('wish: title 1-80, link only http/https', () => {
    expect(wishItemSchema.safeParse({ title: 'Livro' }).success).toBe(true);
    expect(wishItemSchema.safeParse({ title: 'Livro', link: 'https://loja.com/x' }).success).toBe(true);
    expect(wishItemSchema.safeParse({ title: 'Livro', link: 'javascript:alert(1)' }).success).toBe(false);
    expect(wishItemSchema.safeParse({ title: 'Livro', link: 'ftp://x.com' }).success).toBe(false);
    expect(wishItemSchema.safeParse({ title: 'x'.repeat(81) }).success).toBe(false);
    expect(wishItemSchema.safeParse({ title: '' }).success).toBe(false);
  });
  it('exclusion: ids must differ', () => {
    expect(exclusionPairSchema.safeParse({ aId: 1, bId: 2 }).success).toBe(true);
    expect(exclusionPairSchema.safeParse({ aId: 1, bId: 1 }).success).toBe(false);
  });
  it('organizer verify: requires token and password (min 8)', () => {
    const token = 't'.repeat(20);
    expect(organizerVerifySchema.safeParse({ token }).success).toBe(false);
    expect(organizerVerifySchema.safeParse({ token, password: '1234567' }).success).toBe(false);
    expect(organizerVerifySchema.safeParse({ token, password: '12345678' }).success).toBe(true);
  });
  it('organizer: password min 8', () => {
    expect(organizerRegisterSchema.safeParse({ email: 'o@x.co', password: '1234567' }).success).toBe(false);
    expect(organizerRegisterSchema.safeParse({ email: 'o@x.co', password: '12345678' }).success).toBe(true);
  });
});
