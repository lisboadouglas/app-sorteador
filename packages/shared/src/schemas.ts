import { z } from 'zod';
import { PIN_REGEX, WISH_LIMIT } from './constants.js';
import { isSignupDeadlineValid, maxSignupDeadline } from './dates.js';

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'E-mail inválido' }).max(254));

const passwordField = z
  .string()
  .min(8, { error: 'A senha deve ter pelo menos 8 caracteres' })
  .max(128, { error: 'A senha deve ter no máximo 128 caracteres' });

const tokenField = z.string().min(16).max(256);
const isoDate = z.iso.date({ error: 'Data inválida (use AAAA-MM-DD)' });

export const pinSchema = z.string().regex(PIN_REGEX, { error: 'O PIN deve ter 4 dígitos' });
export const participantNameSchema = z
  .string()
  .trim()
  .min(1, { error: 'Informe o nome' })
  .max(60, { error: 'O nome deve ter no máximo 60 caracteres' });

// Organizer
export const organizerRegisterSchema = z.object({ email: emailField, password: passwordField });
export const organizerLoginSchema = z.object({ email: emailField, password: z.string().min(1).max(128) });
export const organizerVerifySchema = z.object({ token: tokenField, password: passwordField });
export const organizerForgotSchema = z.object({ email: emailField });
export const organizerResetSchema = z.object({ token: tokenField, password: passwordField });

// Events. Dates are YYYY-MM-DD; giftValue is the suggested gift value in BRL (reais).
const eventFields = {
  name: z.string().trim().min(1, { error: 'Informe o nome do evento' }).max(100),
  description: z.string().trim().max(1000).nullish(),
  eventDate: isoDate,
  giftValue: z.number().nonnegative().max(1_000_000).nullish(),
  signupDeadline: isoDate,
};

export const eventCreateSchema = z.object(eventFields).superRefine((v, ctx) => {
  if (!isSignupDeadlineValid(v.eventDate, v.signupDeadline)) {
    ctx.addIssue({
      code: 'custom',
      path: ['signupDeadline'],
      message: `O prazo de cadastro deve ser até ${maxSignupDeadline(v.eventDate)} (5 dias antes do evento)`,
    });
  }
});

/** Partial update. The cross-field deadline rule must be re-checked by the API against the merged event. */
export const eventUpdateSchema = z.object(eventFields).partial();

// Participants
export const participantRegisterSchema = z.object({ name: participantNameSchema, email: emailField, pin: pinSchema });
export const participantLoginSchema = z.object({ name: participantNameSchema, pin: pinSchema });
export const participantForgotPinSchema = z.object({ email: emailField });
export const participantResetPinSchema = z.object({ token: tokenField, pin: pinSchema });

// Wishes (photo is uploaded separately as multipart)
export const wishItemSchema = z.object({
  title: z.string().trim().min(1, { error: 'Informe o título' }).max(80),
  link: z.url({ protocol: /^https?$/, error: 'O link deve começar com http:// ou https://' }).max(500).nullish(),
});

export const exclusionPairSchema = z
  .object({ aId: z.number().int().positive(), bId: z.number().int().positive() })
  .refine((v) => v.aId !== v.bId, { error: 'Escolha duas pessoas diferentes', path: ['bId'] });

// Error shape returned by the API for every non-2xx response
export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export type OrganizerRegister = z.infer<typeof organizerRegisterSchema>;
export type OrganizerLogin = z.infer<typeof organizerLoginSchema>;
export type OrganizerVerify = z.infer<typeof organizerVerifySchema>;
export type OrganizerForgot = z.infer<typeof organizerForgotSchema>;
export type OrganizerReset = z.infer<typeof organizerResetSchema>;
export type EventCreate = z.infer<typeof eventCreateSchema>;
export type EventUpdate = z.infer<typeof eventUpdateSchema>;
export type ParticipantRegister = z.infer<typeof participantRegisterSchema>;
export type ParticipantLogin = z.infer<typeof participantLoginSchema>;
export type ParticipantForgotPin = z.infer<typeof participantForgotPinSchema>;
export type ParticipantResetPin = z.infer<typeof participantResetPinSchema>;
export type WishItem = z.infer<typeof wishItemSchema>;
export type ExclusionPair = z.infer<typeof exclusionPairSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;

export { WISH_LIMIT };
