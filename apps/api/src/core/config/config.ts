import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

/** Walks up from `start` until `marker` exists. Used to find the repo root (`.env`, `db/migrations`). */
export function findUp(marker: string, start: string = process.cwd()): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, marker))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

let dotenvLoaded = false;
export function loadEnvFile(): void {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  const root = findUp('.env');
  if (root) loadDotenv({ path: join(root, '.env'), quiet: true });
}

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().default(4100),
  DATABASE_OWNER_URL: z.string().min(1),
  DATABASE_APP_URL: z.string().min(1),
  DATABASE_ADMIN_URL: z.string().optional(),
  REDIS_URL: z.string().default('redis://127.0.0.1:6390'),
  /** 32 bytes, base64. Encrypts secrets at rest (JWT signing key, later connected-account tokens). */
  ENCRYPTION_KEY: z.string().min(1),
  SEED_DEMO: bool.default(false),
  /** Run the outbox dispatcher and queue workers inside the API process (dev convenience). */
  WORKER_INLINE: bool.default(false),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  REFRESH_GRACE_SECONDS: z.coerce.number().int().default(10),
  COOKIE_SECURE: bool.optional(),
  AUTH_THROTTLE_DISABLED: bool.default(false),
  JWT_ISSUER: z.string().default('kasuwa'),
  /** The separate WFM system. With the base URL set, schedule adherence is read from it; otherwise it is reported as not configured. */
  WFM_BASE_URL: z.string().optional(),
  WFM_API_KEY: z.string().optional(),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  loadEnvFile();
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${msg}`);
  }
  return parsed.data;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
