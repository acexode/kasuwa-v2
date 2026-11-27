import { createDatabase } from '../src/core/db/create-db';
import { runMigrations } from '../src/core/db/migrate';
import './setup-env';
import { testDbName } from './setup-env';

/** Creates and migrates the test database once per `vitest run`. */
export default async function setup(): Promise<void> {
  const { DATABASE_ADMIN_URL, DATABASE_OWNER_URL, DATABASE_APP_URL } = process.env;
  if (!DATABASE_ADMIN_URL || !DATABASE_OWNER_URL || !DATABASE_APP_URL) throw new Error('DATABASE_* env vars missing (copy .env.example to .env)');
  await createDatabase({ adminUrl: DATABASE_ADMIN_URL, ownerUrl: DATABASE_OWNER_URL, appUrl: DATABASE_APP_URL, dbName: testDbName() });
  await runMigrations(DATABASE_OWNER_URL, undefined, () => undefined);
}
