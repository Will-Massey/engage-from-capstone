import { z } from 'zod';
import dotenv from 'dotenv';
import path from 'path';

// Load env BEFORE the top-level validation below. index.ts also loads these, but
// `import './config/env.js'` is hoisted and runs before index.ts's body calls
// dotenv.config() — so in local dev the schema would otherwise see an empty
// process.env and exit. Dev-only; production runs on platform-provided env alone.
if (process.env.NODE_ENV !== 'production') {
  const backendRoot = path.resolve(process.cwd());
  const repoRoot = path.resolve(backendRoot, '..');
  dotenv.config({ path: path.join(repoRoot, '.env.development') });
  dotenv.config({ path: path.join(repoRoot, '.env') });
  dotenv.config({ path: path.join(backendRoot, '.env'), override: true });
}

const boolFromString = z.preprocess((v) => {
  if (typeof v !== 'string') return v;
  const normalized = v.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return v;
}, z.boolean());

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Default 3101 so this clone never collides with production Engage on 3001
    PORT: z.string().default('3101'),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().startsWith('postgresql://'),
    JWT_SECRET: z.string().min(32),
    JWT_EXPIRES_IN: z.string().default('7d'),
    BCRYPT_ROUNDS: z.string().default('12'),
    CORS_ORIGIN: z.string().default('http://localhost:5273'),
    REDIS_URL: z.string().optional(),
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
    LOG_FORMAT: z.enum(['json', 'pretty']).default('pretty'),
    ENCRYPTION_KEY: z.string().min(32).optional(),
    ENCRYPTION_KEY_ID: z.string().min(1).max(32).optional(),
    ENCRYPTION_KEY_PREVIOUS: z.string().min(32).optional(),
    ENCRYPTION_KEY_PREVIOUS_ID: z.string().min(1).max(32).optional(),
    ENCRYPTION_KEYS: z.string().optional(),
    OAUTH_STATE_SECRET: z.string().min(32).optional(),
    CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
    CLOUDFLARE_EMAIL_API_TOKEN: z.string().optional(),
    CLOUDFLARE_EMAIL_WEBHOOK_SECRET: z.string().optional(),
    EMAIL_WORKER_URL: z.string().optional(),
    EMAIL_WORKER_SECRET: z.string().optional(),
    EMAIL_FROM_ADDRESS: z.string().optional(),
    EMAIL_FROM_NAME: z.string().optional(),
    EMAIL_REPLY_TO: z.string().optional(),
    EMAIL_PLATFORM_FROM: z.string().optional(),
    EMAIL_PLATFORM_FROM_NAME: z.string().optional(),
    STRIPE_SECRET_KEY: z.string().optional(),
    SENTRY_DSN: z.string().optional(),
    ADMIN_SECRET_KEY: z.string().optional(),
    PUBLIC_SEED_KEY: z.string().optional(),
    MIGRATION_SECRET_KEY: z.string().optional(),
    ENABLE_PUBLIC_SEED: boolFromString.default(false),
    ENABLE_SETUP_ENDPOINT: boolFromString.default(false),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    CORS_EXTRA_ORIGINS: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.ENCRYPTION_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'ENCRYPTION_KEY is required in production (min 32 characters)',
          path: ['ENCRYPTION_KEY'],
        });
      }
      if (!data.OAUTH_STATE_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'OAUTH_STATE_SECRET is required in production (min 32 characters)',
          path: ['OAUTH_STATE_SECRET'],
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  parsed.error.issues.forEach((issue) => {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  });
  process.exit(1);
}

export const env = parsed.data;
