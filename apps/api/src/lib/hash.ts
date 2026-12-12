import { createHash, randomBytes } from 'node:crypto';
import argon2 from 'argon2';

/** argon2id hash of a password or PIN. */
export function hashSecret(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

/** Never throws: malformed hashes yield false. */
export async function verifySecret(plain: string, hash: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/** sha256 hex of a high-entropy token (store this, never the raw token). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** URL-safe random token (default 32 bytes of entropy). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
