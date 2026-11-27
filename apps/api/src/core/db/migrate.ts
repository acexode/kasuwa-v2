import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { findUp, loadEnvFile } from '../config/config';

export function migrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  const root = findUp(join('db', 'migrations'));
  if (!root) throw new Error('db/migrations not found');
  return join(root, 'db', 'migrations');
}

const NAME_RE = /^\d{14}_[a-z0-9]+_[a-z0-9_]+\.sql$/;

/** Applies pending `db/migrations/*.sql` in lexical order as `kasuwa_owner`. Each file runs in its own transaction. */
export async function runMigrations(ownerUrl: string, dir: string = migrationsDir(), log: (m: string) => void = console.log): Promise<string[]> {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) if (!NAME_RE.test(f)) throw new Error(`Bad migration name "${f}" (expected YYYYMMDDHHMMSS_<stream>_<what>.sql)`);

  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    // One runner at a time per database.
    await client.query('select pg_advisory_lock(727274)');
    await client.query(`create table if not exists _kasuwa_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
    const done = new Map<string, string>(
      (await client.query<{ name: string; checksum: string }>('select name, checksum from _kasuwa_migrations')).rows.map((r) => [r.name, r.checksum]),
    );
    for (const file of files) {
      const body = readFileSync(join(dir, file), 'utf8');
      const checksum = createHash('sha256').update(body).digest('hex');
      const prev = done.get(file);
      if (prev) {
        if (prev !== checksum) throw new Error(`Migration ${file} was edited after being applied`);
        continue;
      }
      await client.query('begin');
      try {
        await client.query(body);
        await client.query('insert into _kasuwa_migrations(name, checksum) values ($1, $2)', [file, checksum]);
        await client.query('commit');
      } catch (e) {
        await client.query('rollback');
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`, { cause: e });
      }
      applied.push(file);
      log(`applied ${file}`);
    }
    await client.query('select pg_advisory_unlock(727274)');
  } finally {
    await client.end();
  }
  return applied;
}

async function main(): Promise<void> {
  loadEnvFile();
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('DATABASE_OWNER_URL is not set');
  const applied = await runMigrations(url);
  console.log(applied.length ? `${applied.length} migration(s) applied` : 'database is up to date');
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
