import { loadEnvFile } from '../src/core/config/config';

// Integration tests run against `<dev db>_test` so they never touch dev data.
loadEnvFile();

export function testDbName(): string {
  const url = new URL(process.env.DATABASE_OWNER_URL ?? 'postgres://x@localhost/kasuwa_dev');
  const name = url.pathname.replace('/', '');
  return name.endsWith('_test') ? name : `${name}_test`;
}

function withDb(url: string | undefined): string {
  const u = new URL(url ?? 'postgres://x@localhost/kasuwa_dev');
  u.pathname = `/${testDbName()}`;
  return u.toString();
}

process.env.DATABASE_OWNER_URL = withDb(process.env.DATABASE_OWNER_URL);
process.env.DATABASE_APP_URL = withDb(process.env.DATABASE_APP_URL);
process.env.AUTH_THROTTLE_DISABLED ??= 'true';
process.env.SEED_DEMO = 'false';
// Separate redis logical db so test cache keys never collide with dev.
process.env.REDIS_URL = `${(process.env.REDIS_URL ?? 'redis://localhost:6390').replace(/\/\d+$/, '')}/5`;
