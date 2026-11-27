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
/**
 * Redis logical db for this test database: dev's tests keep 5, and each worktree's tests get one of 6-15,
 * so global-setup can clear its own db without wiping a run in progress in another worktree.
 */
export function testRedisDb(): number {
  const name = testDbName();
  if (name === 'kasuwa_dev_test') return 5;
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 6 + (h % 10);
}

// Separate redis logical db so test cache keys never collide with dev (db 0).
process.env.REDIS_URL = `${(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390').replace(/\/\d+$/, '')}/${testRedisDb()}`;
