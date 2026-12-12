/** Signups close at 23:59:59.999 of the deadline day in America/Sao_Paulo (fixed UTC-3; Brazil has no DST). */
export function signupClosesAt(deadline: string): Date {
  return new Date(`${deadline}T23:59:59.999-03:00`);
}
