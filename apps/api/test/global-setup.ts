import { createDatabase } from '../src/core/db/create-db';
import { runMigrations } from '../src/core/db/migrate';
import { createRedis } from '../src/modules/usage/redis';
import './setup-env';
import { testDbName } from './setup-env';

/**
 * Leftover queue and cache keys from earlier runs filled the shared 256 MB Redis until the container was OOM-killed.
 * REDIS_URL already points at this run's own logical db (see setup-env), so flushing it touches nothing else.
 */
async function clearTestRedis(): Promise<void> {
  const redis = createRedis(process.env.REDIS_URL);
  try {
    await redis.flushdb();
  } catch (e) {
    console.warn(`could not clear test redis: ${(e as Error).message}`);
  } finally {
    redis.disconnect();
  }
}

/** Creates and migrates the test database once per `vitest run`. */
export default async function setup(): Promise<void> {
  const { DATABASE_ADMIN_URL, DATABASE_OWNER_URL, DATABASE_APP_URL } = process.env;
  if (!DATABASE_ADMIN_URL || !DATABASE_OWNER_URL || !DATABASE_APP_URL) throw new Error('DATABASE_* env vars missing (copy .env.example to .env)');
  await createDatabase({ adminUrl: DATABASE_ADMIN_URL, ownerUrl: DATABASE_OWNER_URL, appUrl: DATABASE_APP_URL, dbName: testDbName() });
  await runMigrations(DATABASE_OWNER_URL, undefined, () => undefined);
  await clearTestRedis();
}
