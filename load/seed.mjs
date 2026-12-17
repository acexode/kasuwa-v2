// Seeds the load tenant through the public API (batch endpoint, 100 per call).
// Usage: node load/seed.mjs [--contacts 100000] [--accounts 20000] [--deals 30000] [--tasks 200000] [--concurrency 4]
// Needs the load API up on LOAD_API_URL with AUTH_THROTTLE_DISABLED=true. Idempotent for the tenant/admin; data is additive.
import { cfg, Stats, Client, login, sleep } from './lib.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = { company: arg('accounts', 20000), person: arg('contacts', 100000), opportunity: arg('deals', 30000), task: arg('tasks', 200000) };
const conc = arg('concurrency', 4);
const stats = new Stats();

async function admin() {
  const c = new Client(stats);
  const r = await c.call('POST', '/api/v1/auth/signup', {
    label: 'signup', body: { email: cfg.email, password: cfg.password, name: 'Load Admin', acceptTerms: true, tenant: { name: 'Load', slug: cfg.tenant } },
  });
  if (r.status !== 200 && r.status !== 201) console.log(`signup -> ${r.status} (probably exists already; logging in)`);
  return login(stats);
}

const first = ['Ade', 'Chi', 'Ola', 'Ibrahim', 'Musa', 'Ngozi', 'Tunde', 'Bayo', 'Emeka', 'Fatima', 'Zainab', 'Kemi'];
const last = ['Okafor', 'Bello', 'Adeyemi', 'Eze', 'Lawal', 'Ibe', 'Yusuf', 'Balogun', 'Nwosu', 'Abubakar'];
const make = {
  company: (i) => ({ name: `Load Account ${i}`, domainName: { primaryLinkUrl: `https://acct${i}.example.test` } }),
  person: (i) => ({
    name: { firstName: first[i % first.length] + (i % 97), lastName: last[(i >> 3) % last.length] },
    emails: { primaryEmail: `seed-${i}@example.test` }, phones: { primaryPhoneNumber: `0803${String(1000000 + (i % 9000000))}`, primaryPhoneCountryCode: '+234' },
    city: ['Lagos', 'Abuja', 'Kano', 'Ibadan'][i % 4], jobTitle: i % 5 === 0 ? 'Manager' : 'Officer',
  }),
  opportunity: (i) => ({ name: `Load Deal ${i}`, amount: { amountMinor: (1000 + (i % 500)) * 100, currencyCode: 'NGN' } }),
  task: (i) => ({ title: `Load task ${i}` }),
};

async function seed(c, object, total) {
  let next = Number(process.env[`SEED_FROM_${object}`] ?? 0), done = 0, failed = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < total) {
      const from = next; next += 100;
      const records = Array.from({ length: Math.min(100, total - from) }, (_, k) => make[object](from + k));
      const r = await c.call('POST', `/api/v1/records/${object}/batch`, { body: { records }, label: `batch ${object}`, timeout: 120000 });
      if (r.status === 200 || r.status === 201) done += records.length; else { failed += records.length; if (failed <= 300) console.log(`  ${object} batch @${from} -> ${r.status} ${JSON.stringify(r.json)?.slice(0, 200)}`); }
      if ((done + failed) % 5000 < 100) console.log(`  ${object}: ${done}/${total} (${((done / ((Date.now() - t0) / 1000))).toFixed(0)} rows/s, ${failed} failed)`);
    }
  }));
  console.log(`${object}: ${done} created, ${failed} failed in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

const c = await admin();
for (const o of ['company', 'person', 'opportunity', 'task']) if (N[o] > 0) await seed(c, o, N[o]);
console.log('\nseed endpoint timings:'); for (const e of stats.summary().filter((e) => e.endpoint.startsWith('batch'))) console.log(`  ${e.endpoint}: p50 ${e.p50} ms, p95 ${e.p95} ms, errors ${e.errorRate}%`);
await sleep(100);
