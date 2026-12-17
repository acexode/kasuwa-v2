// Scenarios 4, 5, 6, 8, 9. Written from the controllers; not yet run against a live server.
import { createHmac } from 'node:crypto';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, login, runVus, sleep, cfg } from './lib.mjs';

const think = (min, max) => sleep(min + Math.random() * (max - min));
const session = new Map();
/** One login per process, re-used (a per-iteration login would turn every scenario into scenario 1). */
async function shared(stats) {
  if (!session.has('c')) session.set('c', await login(stats));
  return new Client(stats, session.get('c').token);
}

/** Same canonical JSON as apps/api/src/modules/telephony/number.ts, so signatures verify. */
const canonical = (v) => v === null || typeof v !== 'object' ? (JSON.stringify(v) ?? 'null')
  : Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
    : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
const sign = (secret, body) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${canonical(body)}`).digest('hex')}`; };

/** Finds the first object with a matching `slug` anywhere in a JSON value (the shape of /auth/me is not pinned down here). */
function findTenantId(v, slug) {
  if (!v || typeof v !== 'object') return undefined;
  if (v.slug === slug && typeof v.id === 'string') return v.id;
  if (v.slug === slug && typeof v.tenantId === 'string') return v.tenantId;
  for (const x of Object.values(v)) { const r = findTenantId(x, slug); if (r) return r; }
  return undefined;
}

export const moreScenarios = {
  // 4. Inbox: agents poll the conversation list and hold the SSE stream. SSE connections are held open for the whole run.
  inbox: {
    name: 'inbox', expected: 100,
    run: async (stats, vus, ms, _c, ramp = 0) => {
      const base = await shared(stats);
      const streams = [];
      const open = async (i) => {
        const t0 = performance.now();
        try {
          const ctl = new AbortController();
          const res = await fetch(`${cfg.api}/api/v1/inbox/events/stream`, { headers: { authorization: `Bearer ${base.token}`, 'x-kasuwa-tenant': cfg.tenant }, signal: ctl.signal });
          stats.rec('SSE connect (ms to headers)', performance.now() - t0, res.status);
          streams.push(ctl);
          // Drain so the server sees a live reader; count heartbeats as "events received".
          (async () => { try { for await (const _ of res.body) stats.rec('SSE chunk (inter-arrival not measured)', 0.1, 200); } catch { /* aborted at the end */ } })();
        } catch { stats.rec('SSE connect (ms to headers)', performance.now() - t0, 0); }
      };
      await Promise.all(Array.from({ length: vus }, async (_, i) => { if (ramp) await sleep((ramp * i) / vus); await open(i); }));
      await runVus({ vus, ms, vu: async () => {
        const c = new Client(stats, base.token);
        await c.call('GET', '/api/v1/inbox/conversations?limit=30', { label: 'GET inbox/conversations' });
        await think(4000, 6000); // polling interval
      } });
      streams.forEach((s) => s.abort());
    },
  },

  // 5. Wallboard and report reads: 30 users refreshing every 5 s.
  wallboard: {
    name: 'wallboard', expected: 30,
    run: async (stats, vus, ms, _c, ramp = 0) => {
      const base = await shared(stats);
      await runVus({ vus, ms, rampMs: ramp, vu: async () => {
        const c = new Client(stats, base.token);
        await c.call('GET', '/api/v1/wallboards/live', { label: 'GET wallboards/live' });
        await c.call('GET', '/api/v1/dashboards', { label: 'GET dashboards' });
        await think(4500, 5500);
      } });
    },
  },

  // 6. Telephony webhook burst: N signed call events in 10 s through the built-in `fake` provider.
  telephony: {
    name: 'telephony', expected: 500,
    async setup() {
      const s = new (await import('./lib.mjs')).Stats();
      const c = await login(s);
      const me = await c.call('GET', '/api/v1/auth/me');
      const tenantId = findTenantId(me.json, cfg.tenant);
      if (!tenantId) throw new Error('could not find the tenant id in /auth/me; set LOAD_TENANT_ID');
      const secret = 'load-test-webhook-secret-0001';
      const conn = await c.call('POST', '/api/v1/telephony/connections', { body: { provider: 'fake', name: `Load ${Date.now()}`, secrets: { webhookSecret: secret } } });
      const connectionId = conn.json?.data?.id;
      if (!connectionId) throw new Error(`could not create a telephony connection (${conn.status})`);
      return { tenantId: process.env.LOAD_TENANT_ID ?? tenantId, connectionId, secret };
    },
    async run(stats, vus, ms, ctx) {
      // `vus` is events per 10 s burst; repeat bursts until `ms` elapses.
      const end = Date.now() + Math.max(ms, 10_000);
      while (Date.now() < end) {
        const t0 = Date.now();
        await Promise.all(Array.from({ length: vus }, async (_, i) => {
          await sleep((10_000 * i) / vus);
          const id = `load-${Date.now()}-${i}`;
          const at = new Date().toISOString();
          const events = [
            { kind: 'call.ringing', eventId: `${id}-r`, at, externalCallId: id, direction: 'INBOUND', from: '+2348030000000', to: '+2348031111111' },
            { kind: 'call.answered', eventId: `${id}-a`, at, externalCallId: id },
            { kind: 'call.ended', eventId: `${id}-e`, at, externalCallId: id, durationSeconds: 30 },
          ];
          const body = { events };
          await new Client(stats).call('POST', `/api/v1/telephony/webhooks/${ctx.tenantId}/${ctx.connectionId}`, { body, headers: { 'x-kasuwa-signature': sign(ctx.secret, body) }, label: 'POST telephony webhook (3 events)' });
        }));
        await sleep(Math.max(0, 10_000 - (Date.now() - t0)));
      }
    },
  },

  // 8. 100k import via the upload API (same path as the wizard). Reports rows/s against the 23 rows/s old-path baseline.
  import: {
    name: 'import', expected: 1,
    async run(stats) {
      const rows = Number(process.env.LOAD_IMPORT_ROWS ?? 100000);
      const dir = mkdtempSync(join(tmpdir(), 'kasuwa-import-'));
      const file = join(dir, 'contacts.csv');
      const run = Date.now();
      const lines = ['First name,Last name,Email'];
      for (let i = 0; i < rows; i++) lines.push(`Imp${i},Load,imp-${run}-${i}@example.test`);
      writeFileSync(file, lines.join('\n'));
      const c = await login(stats);
      const form = new FormData();
      form.set('object', 'person');
      form.set('file', new Blob([readFileSync(file)], { type: 'text/csv' }), 'contacts.csv');
      const t0 = performance.now();
      const up = await fetch(`${cfg.api}/api/v1/imports`, { method: 'POST', body: form, headers: { authorization: `Bearer ${c.token}`, 'x-kasuwa-tenant': cfg.tenant } });
      stats.rec('POST /imports (upload)', performance.now() - t0, up.status);
      const id = (await up.json())?.data?.id;
      if (!id) throw new Error(`upload failed (${up.status})`);
      await c.call('GET', `/api/v1/imports/${id}/preview`, { label: 'GET imports/:id/preview' });
      await c.call('PUT', `/api/v1/imports/${id}/config`, { label: 'PUT imports/:id/config', body: {
        headerRow: 1, options: { dedup: 'create' },
        mapping: [{ column: 0, target: 'name.firstName' }, { column: 1, target: 'name.lastName' }, { column: 2, target: 'emails.primaryEmail' }],
      } });
      const v = performance.now();
      await c.call('POST', `/api/v1/imports/${id}/validate`, { label: 'POST imports/:id/validate' });
      console.log(`  validate took ${((performance.now() - v) / 1000).toFixed(1)}s for ${rows} rows`);
      await c.call('POST', `/api/v1/imports/${id}/start`, { label: 'POST imports/:id/start' });
      const s0 = Date.now();
      for (;;) {
        await sleep(5000);
        const j = (await c.call('GET', `/api/v1/imports/${id}`, { label: 'GET imports/:id (poll)' })).json?.data ?? {};
        console.log(`  ${((Date.now() - s0) / 1000).toFixed(0)}s  ${j.status} ${j.processedRows}/${j.totalRows} created=${j.createdRows} errors=${j.errorRows}`);
        if (['DONE', 'FAILED'].includes(j.status)) { console.log(`  ${j.status}: ${(j.processedRows / ((Date.now() - s0) / 1000)).toFixed(0)} rows/s (baseline old path: 23 rows/s)`); break; }
        if (Date.now() - s0 > 120 * 60_000) { console.log('  gave up after 120 min'); break; }
      }
      stats.rec('import end-to-end (ms)', Date.now() - s0, 200);
    },
  },

  // 9. Anonymous traffic. Needs a published form and/or landing page: LOAD_FORM_SLUG, LOAD_PAGE_SLUG (the seed does not create them yet).
  public: {
    name: 'public', expected: 200,
    run: async (stats, vus, ms, _c, ramp = 0) => {
      const form = process.env.LOAD_FORM_SLUG, page = process.env.LOAD_PAGE_SLUG;
      await runVus({ vus, ms, rampMs: ramp, vu: async () => {
        const c = new Client(stats);
        await c.call('GET', '/api/v1/auth/me', { label: 'GET /auth/me (anonymous, expect 401)' });
        if (form) await c.call('GET', `/api/v1/public/forms/${cfg.tenant}/${form}`, { label: 'GET public form' });
        if (page) await c.call('GET', `/api/v1/public/pages/${cfg.tenant}/${page}`, { label: 'GET public page' });
        await c.call('GET', '/', { base: cfg.web, label: 'GET web /' });
        await think(500, 2500);
      } });
    },
  },
};
