#!/usr/bin/env node
/**
 * Demo queue, carrier and wrap time for the calls `seed-demo.mjs` made (W16-A). Safe to repeat.
 *
 *   node scripts/seed-call-handling.mjs
 *
 * The public records API has no fields for these (they arrive from the dialler webhook), so this writes straight to the
 * database with the owner connection and the tenant set, like seed-callcentre-board.mjs.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const SLUG = process.env.KASUWA_TENANT ?? 'demo-workspace';
const envFile = resolve(import.meta.dirname, '..', '.env');
const env = existsSync(envFile) ? Object.fromEntries(readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : {};
const url = process.env.DATABASE_OWNER_URL ?? env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is not set');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const t = (await client.query('select id from tenant where slug = $1', [SLUG])).rows[0];
  if (!t) throw new Error(`no workspace ${SLUG}`);
  await client.query('begin');
  await client.query("select set_config('app.tenant_id', $1, true), set_config('app.programme_ids', '*', true)", [t.id]);
  const carrier = `case
    when n ~ '^\\+234(803|806|703|706|813|816|810|814|903|906|913|916|704)' then 'MTN'
    when n ~ '^\\+234(802|808|708|812|701|902|901|904|907|912)' then 'Airtel'
    when n ~ '^\\+234(805|807|705|815|811|905|915)' then 'Glo'
    when n ~ '^\\+234(809|817|818|908|909)' then '9mobile'
    else null end`;
  const r = await client.query(`update call_record c set queue = coalesce(c.queue, c.campaign),
      carrier = coalesce(c.carrier, (select ${carrier} from (select case when c.direction = 'INBOUND' then c.from_number else c.to_number end as n) x)),
      wrap_seconds = coalesce(c.wrap_seconds, case when c.talk_seconds > 0 then 15 + (abs(hashtext(c.id::text)) % 60) else null end)
    where c.external_call_id like 'demo-cc-%'`);
  await client.query('commit');
  console.log(`updated ${r.rowCount} calls`);
} catch (e) {
  await client.query('rollback').catch(() => undefined);
  throw e;
} finally {
  await client.end();
}
