import { AppError } from './errors.js';

/** Removes control, format (zero-width, bidi), default-ignorable and blank-lookalike (hangul fillers, braille blank, VS16) characters, collapses whitespace and trims. */
function cleanup(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u3164\u2800\uFE0F\u115F\u1160]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Name as displayed/stored: NFC, no invisible characters, single spaces. */
export function displayName(raw: string): string {
  return cleanup(raw.normalize('NFC'));
}

/** Comparison key for uniqueness/login: NFKC, no invisible characters, collapsed spaces, pt-BR lowercase. */
export function normalizeName(raw: string): string {
  return cleanup(raw.normalize('NFKC')).toLocaleLowerCase('pt-BR');
}

/** Throws 422 validation_error when the name has no letter or digit once invisible characters are stripped. */
export function assertValidName(raw: string): void {
  if (!/[\p{L}\p{N}]/u.test(normalizeName(raw))) {
    throw new AppError(422, 'validation_error', 'O nome deve ter ao menos uma letra ou número', [
      { path: 'name', message: 'O nome deve ter ao menos uma letra ou número' },
    ]);
  }
}
