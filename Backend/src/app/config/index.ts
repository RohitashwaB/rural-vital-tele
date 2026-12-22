import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().optional(),
  KV_URL: z.string().optional(),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be >= 32 chars'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be >= 32 chars'),
  ACCESS_TOKEN_TTL: z.string().default('24h'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  OFFLINE_GRACE_SECONDS: z.coerce.number().int().min(0).default(259200),

  CLOCK_SKEW_TOLERANCE_SECONDS: z.coerce.number().int().positive().default(600),
  MAX_PAYLOAD_BYTES: z.coerce.number().int().positive().default(1024 * 1024),
  SYNC_IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().positive().default(86400),

  BTRC_SMS_BASE_URL: z.string().optional().default(''),
  BTRC_SMS_API_KEY: z.string().optional().default(''),
  BTRC_SMS_CALLBACK_SECRET: z.string().optional().default(''),
  BTRC_SMS_SENDER_ID: z.string().optional().default('RURALVTL'),
  BTRC_SMS_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  SMS_PHONE_HASH_SECRET: z.string().min(16).optional(),

  CORS_ORIGINS: z.string().default('*'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  // Fail fast: a gateway with weak/missing secrets must not boot.
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const env = parsed.data;

export function resolveCorsOrigins(raw: string, isProduction: boolean): string[] {
  const origins = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (isProduction && (origins.length === 0 || origins.includes('*'))) {
    throw new Error('CORS_ORIGINS must specify explicit origins (not "*") in production');
  }
  return origins;
}

export const config = {
  nodeEnv: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  port: env.PORT,

  databaseUrl: env.DATABASE_URL,
  redisUrl: env.REDIS_URL || env.KV_URL || 'redis://localhost:6379',

  jwt: {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.ACCESS_TOKEN_TTL,
    refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    offlineGraceSeconds: env.OFFLINE_GRACE_SECONDS,
    issuer: 'rural-vital-tele',
    audience: 'rvt-clients',
  },

  gateway: {
    clockSkewToleranceSeconds: env.CLOCK_SKEW_TOLERANCE_SECONDS,
    maxPayloadBytes: env.MAX_PAYLOAD_BYTES,
    idempotencyTtlSeconds: env.SYNC_IDEMPOTENCY_TTL_SECONDS,
  },

  sms: {
    baseUrl: env.BTRC_SMS_BASE_URL,
    apiKey: env.BTRC_SMS_API_KEY,
    callbackSecret: env.BTRC_SMS_CALLBACK_SECRET,
    senderId: env.BTRC_SMS_SENDER_ID,
    timeoutMs: env.BTRC_SMS_REQUEST_TIMEOUT_MS,
    phoneHashSecret: env.SMS_PHONE_HASH_SECRET || env.JWT_REFRESH_SECRET,
    enabled: Boolean(env.BTRC_SMS_BASE_URL && env.BTRC_SMS_API_KEY),
  },

  corsOrigins: resolveCorsOrigins(env.CORS_ORIGINS, env.NODE_ENV === 'production'),
} as const;

