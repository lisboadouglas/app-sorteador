import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const boolString = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v === true || v === 'true' || v === '1'),
  z.boolean().default(false),
);

// Fixed only for NODE_ENV=test; development generates a random per-process secret; production requires one.
const TEST_SECRET = 'test-only-session-secret-0123456789abcdef';

// Values that must never be accepted as the production secret (public constants, docs placeholders).
const KNOWN_SECRETS = new Set([TEST_SECRET, 'dev-only-insecure-secret-change-me-0123456789']);
const PLACEHOLDER_PARTS = ['change-me', 'changeme', 'change_me', 'replace', 'your-secret', 'your_secret', 'example', 'placeholder', 'insecure', 'dev-only', 'test-only', 'openssl', 'password', 'segredo'];

/** True for secrets that are public constants, documented placeholders, or visibly low entropy. */
export function isWeakSecret(secret: string): boolean {
  const lower = secret.toLowerCase();
  return (
    secret.length < 32 ||
    KNOWN_SECRETS.has(secret) ||
    PLACEHOLDER_PARTS.some((p) => lower.includes(p)) ||
    new Set(secret).size < 8
  );
}

const PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isProxyEntry(entry: string): boolean {
  if (PROXY_KEYWORDS.has(entry)) return true;
  const [addr, prefix, ...rest] = entry.split('/');
  const family = isIP(addr ?? '');
  if (rest.length > 0 || family === 0) return false;
  // Unspecified addresses (0.0.0.0, ::, ::ffff:0.0.0.0) would trust everything or nothing meaningful.
  if (addr === '0.0.0.0' || /^(0*:)+0*$/.test(addr ?? '')) return false;
  const v6 = family === 6 ? new URL(`http://[${addr}]`).hostname : '';
  if (v6 === '[::ffff:0:0]') return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const bits = Number(prefix);
  // Reject CIDRs covering (nearly) the whole address space: /0../7 for IPv4, /0../15 for IPv6.
  if (family === 4) return bits >= 8 && bits <= 32;
  if (bits < 16 || bits > 128) return false;
  // IPv4-mapped/low-space networks (first 80 bits zero, e.g. ::ffff:0.0.0.0/96): the IPv4 part has prefix bits-96,
  // so apply the same /8 minimum (i.e. at least /104).
  if (/^\[::([0-9a-f]{1,4}(:[0-9a-f]{1,4}){0,2})?\]$/.test(v6) && bits < 104) return false;
  return true;
}

/** TRUST_PROXY: unset/false/0 -> false; integer N -> N hops; otherwise comma-separated IPs/CIDRs. Bare `true` is rejected. */
export function parseTrustProxy(raw: string | undefined): false | number | string[] {
  const v = (raw ?? '').trim();
  if (v === '' || v.toLowerCase() === 'false' || v === '0') return false;
  if (/^\d+$/.test(v)) return Number(v);
  const entries = v.split(',').map((x) => x.trim());
  if (!entries.every(isProxyEntry)) {
    throw new Error('TRUST_PROXY must be false, a hop count, or comma-separated IPs/CIDRs (never "true")');
  }
  return entries;
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().default('0.0.0.0'),
    BASE_URL: z.preprocess(emptyToUndefined, z.url().default('http://localhost:3000')),
    DATA_DIR: z.preprocess(emptyToUndefined, z.string().default('./data')),
    SESSION_SECRET: optionalString,
    TRUST_PROXY: optionalString,
    LOG_LEVEL: z.string().default('info'),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    MAIL_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['resend', 'smtp', 'console']).default('console')),
    MAIL_FROM: z.preprocess(emptyToUndefined, z.string().default('Sorteador <no-reply@localhost>')),
    RESEND_API_KEY: optionalString,
    SMTP_HOST: optionalString,
    SMTP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().default(587)),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    SMTP_SECURE: boolString,
  })
  .superRefine((env, ctx) => {
    const secretLen = env.SESSION_SECRET?.length ?? 0;
    if (env.NODE_ENV === 'production' && secretLen < 32) {
      ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'SESSION_SECRET (min 32 chars) is required in production' });
    } else if (env.NODE_ENV === 'production' && isWeakSecret(env.SESSION_SECRET ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'SESSION_SECRET is a known/placeholder or low-entropy value; generate one with: openssl rand -hex 32' });
    } else if (secretLen > 0 && secretLen < 16) {
      ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'SESSION_SECRET must have at least 16 chars' });
    }
    if (env.NODE_ENV === 'production' && !/^https:\/\//i.test(env.BASE_URL ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['BASE_URL'], message: 'BASE_URL must start with https:// in production (session cookies are Secure only then)' });
    }
    try {
      parseTrustProxy(env.TRUST_PROXY);
    } catch (e) {
      ctx.addIssue({ code: 'custom', path: ['TRUST_PROXY'], message: (e as Error).message });
    }
    if (env.MAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
      ctx.addIssue({ code: 'custom', path: ['RESEND_API_KEY'], message: 'RESEND_API_KEY is required when MAIL_PROVIDER=resend' });
    }
    if (env.MAIL_PROVIDER === 'smtp' && !env.SMTP_HOST) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'SMTP_HOST is required when MAIL_PROVIDER=smtp' });
    }
  });

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  baseUrl: string;
  /** Directory holding app.db and uploads/. ':memory:' = in-memory db (tests). */
  dataDir: string;
  sessionSecret: string;
  /** True when no SESSION_SECRET was set and a random per-process one was generated (development only). */
  sessionSecretEphemeral?: boolean;
  /** false | hop count | IPs/CIDRs of trusted proxies. */
  trustProxy: false | number | string[];
  logLevel: string;
  rateLimitMax: number;
  /** Override of the built web assets dir (default apps/web/dist). */
  webDistDir?: string;
  mail: {
    provider: 'resend' | 'smtp' | 'console';
    from: string;
    resendApiKey?: string;
    smtp: { host?: string; port: number; user?: string; pass?: string; secure: boolean };
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    baseUrl: e.BASE_URL.replace(/\/+$/, ''),
    dataDir: e.DATA_DIR,
    sessionSecret:
      e.SESSION_SECRET ?? (e.NODE_ENV === 'test' ? TEST_SECRET : randomBytes(32).toString('hex')),
    ...(e.SESSION_SECRET || e.NODE_ENV === 'test' ? {} : { sessionSecretEphemeral: true }),
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
    logLevel: e.LOG_LEVEL,
    rateLimitMax: e.RATE_LIMIT_MAX,
    mail: {
      provider: e.MAIL_PROVIDER,
      from: e.MAIL_FROM,
      resendApiKey: e.RESEND_API_KEY,
      smtp: { host: e.SMTP_HOST, port: e.SMTP_PORT, user: e.SMTP_USER, pass: e.SMTP_PASS, secure: e.SMTP_SECURE },
    },
  };
}
