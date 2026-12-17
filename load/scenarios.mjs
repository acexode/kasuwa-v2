import { Client, Stats, login, runVus, sleep, pick, cfg } from './lib.mjs';
import { moreScenarios } from './scenarios-more.mjs';

const TERMS = ['ade', 'chi', 'ola', 'ibr', 'mus', 'ngo', 'tun', 'bay', 'emm', 'fat'];

/** seed.mjs only creates the admin, so every virtual user shares one account until multi-user seeding exists (LOAD_USERS=n opts in to load-user-<n>@example.test). */
const MULTI = Number(process.env.LOAD_USERS ?? 1);
const userEmail = (i) => (MULTI > 1 ? `load-user-${(i % MULTI) + 1}@example.test` : cfg.email);
const clients = new Map();
async function clientFor(stats, i) {
  const key = MULTI > 1 ? i % MULTI : 0;
  if (!clients.has(key)) clients.set(key, await login(new Stats(), userEmail(key)));
  // Same token, but this run's stats.
  return new Client(stats, clients.get(key).token);
}

const think = (min, max) => sleep(min + Math.random() * (max - min));

export const scenarios = {
  // 1. Sign-in and session refresh. Needs AUTH_THROTTLE_DISABLED=true on the load API, otherwise this measures the throttle.
  auth: {
    name: 'auth', expected: 50,
    run: (stats, vus, ms, _c, ramp = 0) => runVus({ vus, ms, rampMs: ramp, vu: async (i) => {
      const c = await login(stats, userEmail(i));
      await c.call('GET', '/api/v1/auth/me', { label: 'GET /auth/me' });
      await think(500, 2000);
    } }),
  },

  // 2. Contact list, search, filters, sort. Read-heavy.
  contacts: {
    name: 'contacts', expected: 100,
    run: (stats, vus, ms, _c, ramp = 0) => runVus({ vus, ms, rampMs: ramp, vu: async (i) => {
      const c = await clientFor(stats, i);
      const r = Math.random();
      if (r < 0.35) await c.call('GET', '/api/v1/records/person?limit=50&sort=createdAt:desc', { label: 'list person (default sort)' });
      else if (r < 0.6) await c.call('GET', `/api/v1/records/person?limit=50&skipCount=true&sort=createdAt:desc`, { label: 'list person (skipCount)' });
      else if (r < 0.8) {
        const f = encodeURIComponent(JSON.stringify({ 'name.firstName': Math.random() < 0.5 ? { startsWith: pick(TERMS) } : { contains: pick(TERMS) } }));
        await c.call('GET', `/api/v1/records/person?limit=50&filter=${f}`, { label: 'list person (name filter)' });
      } else if (r < 0.9) await c.call('GET', '/api/v1/records/person?limit=50&sort=name.firstName:asc', { label: 'list person (sort by name)' });
      else await c.call('GET', '/api/v1/records/company?limit=50', { label: 'list company' });
      await think(300, 1500);
    } }),
  },

  // 3. Create and edit records. Write-heavy; checks the per-transaction RLS and event cost.
  writes: {
    name: 'writes', expected: 50,
    run: (stats, vus, ms, _c, ramp = 0) => runVus({ vus, ms, rampMs: ramp, vu: async (i) => {
      const c = await clientFor(stats, i);
      const n = `${Date.now()}-${i}-${Math.floor(Math.random() * 1e6)}`;
      const created = await c.call('POST', '/api/v1/records/person', {
        label: 'POST person', body: { name: { firstName: `Load${n}`, lastName: 'Test' }, emails: { primaryEmail: `load-${n}@example.test` } },
      });
      const id = created.json?.data?.id;
      if (id) {
        await think(200, 800);
        await c.call('PATCH', `/api/v1/records/person/${id}`, { label: 'PATCH person', body: { jobTitle: 'Load tester' } });
        await c.call('GET', `/api/v1/records/person/${id}`, { label: 'GET person by id' });
      }
      await think(500, 2000);
    } }),
  },

  // 7. Campaign send: one list of N members, schedule now, watch deliveries. Not a VU loop: a single timed run.
  campaign: {
    name: 'campaign', expected: 1,
    async run(stats, _vus, _ms) {
      const n = Number(process.env.LOAD_RECIPIENTS ?? 50000);
      const c = await login(stats);
      const list = await c.call('POST', '/api/v1/campaigns/lists', { body: { name: `Load ${Date.now()}` }, label: 'create list' });
      const listId = list.json?.data?.id ?? list.json?.id;
      for (let off = 0; off < n; off += 500) {
        const members = Array.from({ length: Math.min(500, n - off) }, (_, k) => ({ email: `lc-${off + k}-${Date.now()}@example.test` }));
        await c.call('POST', `/api/v1/campaigns/lists/${listId}/members`, { body: { members }, label: 'add list members (500)' });
      }
      const camp = await c.call('POST', '/api/v1/campaigns', { label: 'create campaign', body: { name: 'Load send', subject: 'Load', bodyHtml: '<p>Hello</p>', listId } });
      const id = camp.json?.data?.id ?? camp.json?.id;
      const t0 = Date.now();
      await c.call('POST', `/api/v1/campaigns/${id}/schedule`, { body: {}, label: 'schedule campaign' });
      let last = 0;
      for (;;) {
        await sleep(5000);
        const s = await c.call('GET', `/api/v1/campaigns/${id}/stats`, { label: 'campaign stats' });
        const d = s.json?.data ?? s.json ?? {};
        const done = (d.sent ?? 0) + (d.failed ?? 0) + (d.suppressed ?? 0) + (d.bounced ?? 0);
        console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)}s  queued=${d.queued} sent=${d.sent} failed=${d.failed} (${done}/${n})`);
        if (done >= n || (d.queued === 0 && done === last && done > 0)) break;
        last = done;
        if (Date.now() - t0 > 90 * 60_000) { console.log('  gave up after 90 min'); break; }
      }
      stats.rec('campaign end-to-end (ms)', Date.now() - t0, 200);
    },
  },

  // 10. Mixed day: contacts, writes, and auth refreshes in a 60/25/15 split. Inbox and wallboard scenarios join it once written.
  mixed: {
    name: 'mixed', expected: 150,
    run: (stats, vus, ms, ctx, ramp = 0) => {
      const share = (p) => Math.max(1, Math.round(vus * p));
      return Promise.all([
        scenarios.contacts.run(stats, share(0.6), ms, ctx, ramp),
        scenarios.writes.run(stats, share(0.25), ms, ctx, ramp),
        scenarios.auth.run(stats, share(0.15), ms, ctx, ramp),
      ]);
    },
  },
};

Object.assign(scenarios, moreScenarios);
