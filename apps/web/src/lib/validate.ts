import type { ZodType } from 'zod';

export type FieldErrors = Record<string, string>;

/** Validates with a shared zod schema; messages can be overridden per field (pt-BR with accents). */
export function validate<T>(
  schema: ZodType<T>,
  values: unknown,
  messages: Record<string, string> = {},
): { ok: true; data: T } | { ok: false; errors: FieldErrors } {
  const r = schema.safeParse(values);
  if (r.success) return { ok: true, data: r.data };
  const errors: FieldErrors = {};
  for (const issue of r.error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!(key in errors)) errors[key] = messages[key] ?? issue.message;
  }
  return { ok: false, errors };
}

export const MSG = {
  email: 'Informe um e-mail válido.',
  password: 'A senha deve ter de 8 a 128 caracteres.',
  pin: 'O PIN deve ter exatamente 4 dígitos.',
  name: 'Informe um nome de até 60 caracteres.',
  title: 'Informe o título (até 80 caracteres).',
  link: 'O link deve começar com http:// ou https://',
};
