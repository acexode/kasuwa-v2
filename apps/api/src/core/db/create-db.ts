import { Client } from 'pg';
import { loadEnvFile } from '../config/config';

type Creds = { user: string; password: string };

function creds(url: string): Creds {
  const u = new URL(url);
  return { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
}

const ident = (s: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error(`Unsafe identifier "${s}"`);
  return `"${s}"`;
};
const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/**
 * Creates the roles (if missing), the database and the default grants. Idempotent and safe to run
 * concurrently with other streams (roles are cluster-wide).
 */
export async function createDatabase(opts: { adminUrl: string; ownerUrl: string; appUrl: string; dbName: string }): Promise<void> {
  const owner = creds(opts.ownerUrl);
  const app = creds(opts.appUrl);
  const admin = new Client({ connectionString: opts.adminUrl });
  await admin.connect();
  try {
    await admin.query('select pg_advisory_lock(727275)');
    for (const [r, extra] of [[owner, 'NOBYPASSRLS'], [app, 'NOBYPASSRLS']] as const) {
      const exists = await admin.query('select 1 from pg_roles where rolname = $1', [r.user]);
      if (!exists.rowCount) {
        await admin.query(`create role ${ident(r.user)} login ${extra} password ${lit(r.password)}`);
      }
    }
    const db = await admin.query('select 1 from pg_database where datname = $1', [opts.dbName]);
    if (!db.rowCount) await admin.query(`create database ${ident(opts.dbName)} owner ${ident(owner.user)}`);
    await admin.query('select pg_advisory_unlock(727275)');
  } finally {
    await admin.end();
  }

  // Per-database setup, as superuser (extensions need it).
  const url = new URL(opts.adminUrl);
  url.pathname = `/${opts.dbName}`;
  const dbClient = new Client({ connectionString: url.toString() });
  await dbClient.connect();
  try {
    await dbClient.query('create extension if not exists vector');
    await dbClient.query('create extension if not exists pg_trgm');
    await dbClient.query(`revoke all on database ${ident(opts.dbName)} from public`);
    await dbClient.query(`grant connect on database ${ident(opts.dbName)} to ${ident(owner.user)}, ${ident(app.user)}`);
    await dbClient.query(`grant usage on schema public to ${ident(app.user)}`);
    await dbClient.query(`grant all on schema public to ${ident(owner.user)}`);
    // Tables/sequences/functions created by the owner (migrations) are usable by the runtime role.
    const o = ident(owner.user);
    const a = ident(app.user);
    await dbClient.query(`alter default privileges for role ${o} in schema public grant select, insert, update, delete on tables to ${a}`);
    await dbClient.query(`alter default privileges for role ${o} in schema public grant usage, select on sequences to ${a}`);
    await dbClient.query(`alter default privileges for role ${o} in schema public grant execute on functions to ${a}`);
  } finally {
    await dbClient.end();
  }
}

async function main(): Promise<void> {
  loadEnvFile();
  const dbName = process.argv[2] ?? 'kasuwa_dev';
  const { DATABASE_ADMIN_URL, DATABASE_OWNER_URL, DATABASE_APP_URL } = process.env;
  if (!DATABASE_ADMIN_URL || !DATABASE_OWNER_URL || !DATABASE_APP_URL) throw new Error('DATABASE_ADMIN_URL, DATABASE_OWNER_URL and DATABASE_APP_URL must be set');
  await createDatabase({ adminUrl: DATABASE_ADMIN_URL, ownerUrl: DATABASE_OWNER_URL, appUrl: DATABASE_APP_URL, dbName });
  console.log(`database ${dbName} ready`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
