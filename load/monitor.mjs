// Samples the system while a run is going. Usage: node load/monitor.mjs --pids 1234,5678 [--every 5] > load/results/monitor.csv
// Columns: time, per-pid RSS MB, postgres connections (active/total), slowest running query ms, redis used MB, bullmq waiting jobs.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const req = createRequire(join(import.meta.dirname, '..', 'apps', 'api', 'package.json'));
const { Client } = req('pg');
const Redis = req('ioredis');

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const pids = (arg('pids', '') ?? '').split(',').filter(Boolean);
const every = Number(arg('every', 5)) * 1000;
const rssMb = (pid) => {
  try { // tasklist CSV: "Image","PID","Session","Session#","Mem Usage"
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    const mem = out.split('","')[4]?.replace(/[^0-9]/g, '');
    return mem ? Math.round(Number(mem) / 1024) : '';
  } catch { return ''; }
};
const pg = new Client({ connectionString: process.env.DATABASE_OWNER_URL });
await pg.connect();
const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6390/9');
const dbName = new URL(process.env.DATABASE_OWNER_URL).pathname.slice(1);

console.log(['time', ...pids.map((p) => `rss_${p}_mb`), 'pg_active', 'pg_total', 'pg_longest_ms', 'redis_mb', 'bull_waiting'].join(','));
for (;;) {
  const q = await pg.query(
    `select count(*) filter (where state = 'active') active, count(*) total,
            coalesce(max(extract(epoch from now() - query_start) * 1000) filter (where state = 'active' and pid <> pg_backend_pid()), 0)::int longest
     from pg_stat_activity where datname = $1`, [dbName]);
  const info = await redis.info('memory');
  const mb = Math.round(Number(/used_memory:(\d+)/.exec(info)?.[1] ?? 0) / 1048576);
  let waiting = 0;
  for (const k of await redis.keys('bull:*:wait')) waiting += await redis.llen(k);
  console.log([new Date().toISOString(), ...pids.map(rssMb), q.rows[0].active, q.rows[0].total, q.rows[0].longest, mb, waiting].join(','));
  await new Promise((r) => setTimeout(r, every));
}
