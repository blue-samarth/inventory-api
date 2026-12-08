import { z } from 'zod';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const flagDefaultTrue = z
  .enum(['true', 'false'])
  .default('true')
  .transform((v) => v === 'true');

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    DATABASE_URL_TEST: z.string().min(1).optional(),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    /** Comma-separated list of allowed browser origins. Required in production, never "*" there. */
    CORS_ORIGINS: optionalString,
    /** Express "trust proxy": a hop count (1), true/false, or a subnet/IP list. Unset means off. */
    TRUST_PROXY: optionalString,
    /** Requests allowed per window per client. 0 disables rate limiting. */
    RATE_LIMIT_MAX: z.coerce.number().int().min(0).default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    DB_POOL_MAX: z.coerce.number().int().positive().default(10),
    /** Per-statement timeout in milliseconds. 0 disables it. */
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
    /** Swagger UI and /docs.json are always on outside production; set true to expose them in production. */
    ENABLE_DOCS: flag,
    /** A request still running after this many milliseconds is answered with 503 (the work itself is not cancelled). */
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
    /** Outbox events are POSTed here, signed with OUTBOX_WEBHOOK_SECRET. Unset: no events are recorded. */
    OUTBOX_WEBHOOK_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
    OUTBOX_WEBHOOK_SECRET: optionalString,
    /** Background jobs (outbox delivery, key purge, reconciliation) run inside the API process unless disabled. */
    JOBS_ENABLED: flagDefaultTrue,
  })
  .superRefine((v, ctx) => {
    if (v.OUTBOX_WEBHOOK_URL && (!v.OUTBOX_WEBHOOK_SECRET || v.OUTBOX_WEBHOOK_SECRET.length < 16)) {
      ctx.addIssue({ code: 'custom', path: ['OUTBOX_WEBHOOK_SECRET'], message: 'Required (16+ characters) when OUTBOX_WEBHOOK_URL is set' });
    }
    if (v.NODE_ENV !== 'production') return;
    const origins = parseOrigins(v.CORS_ORIGINS);
    if (origins.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'Required in production' });
    } else if (origins.includes('*')) {
      ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'Wildcard origins are not allowed in production' });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** Express accepts a number, a boolean or a string (subnet list) for "trust proxy". */
export function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  return /^\d+$/.test(value) ? Number(value) : value;
}

export function parseEnv(source: Record<string, string | undefined>) {
  return envSchema.safeParse(source);
}
