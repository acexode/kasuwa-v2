// Dependency-free load harness (Node 20+, built-in fetch). Written instead of k6 so nothing has to be
// downloaded; the scenario shapes in docs/LOAD-TESTING-PLAN.md map onto `runProfile` below.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const cfg = {
  api: process.env.LOAD_API_URL ?? 'http://127.0.0.1:4191',
  web: process.env.LOAD_WEB_URL ?? 'http://127.0.0.1:3191',
  tenant: process.env.LOAD_TENANT ?? 'load',
  email: process.env.LOAD_EMAIL ?? 'load-admin@example.test',
  password: process.env.LOAD_PASSWORD ?? 'LoadTest-Passw0rd!',
  out: process.env.LOAD_OUT ?? join(import.meta.dirname, 'results'),
};

/** Log-bucketed latency histogram: cheap to record, good to ~2% on percentiles. */
export class Histogram {
  constructor() { this.b = new Map(); this.n = 0; this.max = 0; }
  add(ms) {
    const k = Math.max(0, Math.round(Math.log(Math.max(ms, 0.1)) / Math.log(1.02)));
    this.b.set(k, (this.b.get(k) ?? 0) + 1);
    this.n++;
    if (ms > this.max) this.max = ms;
  }
  pct(p) {
    if (!this.n) return 0;
    const want = Math.ceil((p / 100) * this.n);
    let seen = 0;
    for (const k of [...this.b.keys()].sort((a, b) => a - b)) {
      seen += this.b.get(k);
      if (seen >= want) return Math.min(this.max, 1.02 ** k);
    }
    return this.max;
  }
}

/** Per-endpoint stats keyed by a label, so `GET /records/person?q=` variants group together. */
export class Stats {
  constructor() { this.eps = new Map(); this.started = Date.now(); }
  rec(label, ms, status, bytes = 0) {
    let e = this.eps.get(label);
    if (!e) this.eps.set(label, (e = { h: new Histogram(), codes: {}, bytes: 0 }));
    e.h.add(ms);
    e.codes[status] = (e.codes[status] ?? 0) + 1;
    e.bytes += bytes;
  }
  /** 0 = network error / timeout. */
  summary() {
    const secs = Math.max(1, (Date.now() - this.started) / 1000);
    return [...this.eps.entries()].map(([label, e]) => {
      const bad = Object.entries(e.codes).filter(([c]) => Number(c) === 0 || Number(c) >= 400).reduce((a, [, n]) => a + n, 0);
      return {
        endpoint: label, count: e.h.n, rps: +(e.h.n / secs).toFixed(1),
        p50: +e.h.pct(50).toFixed(1), p95: +e.h.pct(95).toFixed(1), p99: +e.h.pct(99).toFixed(1), max: +e.h.max.toFixed(1),
        errorRate: +((bad / e.h.n) * 100).toFixed(2), codes: e.codes,
      };
    });
  }
}

export class Client {
  constructor(stats, token, creds) { this.stats = stats; this.token = token; this.creds = creds; }
  async call(method, path, { body, label, base = cfg.api, headers = {}, timeout = 30000 } = {}) {
    const t0 = performance.now();
    let status = 0, bytes = 0, json;
    try {
      const res = await fetch(base + path, {
        method,
        headers: {
          'content-type': 'application/json', 'x-kasuwa-tenant': cfg.tenant,
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      status = res.status;
      const text = await res.text();
      bytes = text.length;
      try { json = JSON.parse(text); } catch { /* html or empty */ }
    } catch { status = 0; }
    this.stats.rec(label ?? `${method} ${path.split('?')[0]}`, performance.now() - t0, status, bytes);
    if (status === 401 && this.creds && !this._retry) {
      this._retry = true; // access tokens expire mid-run; sign in again once
      try { const r = await new Client(this.stats).call('POST', '/api/v1/auth/login', { body: this.creds, label: 'POST /auth/login' }); if (r.json?.accessToken) this.token = r.json.accessToken; return await this.call(method, path, { body, label, base, headers, timeout }); } finally { this._retry = false; }
    }
    return { status, json };
  }
}

export async function login(stats, email = cfg.email, password = cfg.password) {
  const c = new Client(stats);
  const r = await c.call('POST', '/api/v1/auth/login', { body: { email, password }, label: 'POST /auth/login' });
  if (r.status !== 200 || !r.json?.accessToken) throw new Error(`login failed (${r.status}) for ${email}`);
  return new Client(stats, r.json.accessToken, { email, password });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const pick = (a) => a[Math.floor(Math.random() * a.length)];

/**
 * Runs `vu(i, signal)` in a loop for `vus` virtual users until `ms` elapse.
 * Each `vu` call is one iteration; think time is the scenario's business.
 */
export async function runVus({ vus, ms, rampMs = 0, vu }) {
  const end = Date.now() + ms;
  await Promise.all(Array.from({ length: vus }, async (_, i) => {
    if (rampMs) await sleep((rampMs * i) / vus);
    while (Date.now() < end) await vu(i);
  }));
}

/**
 * Profiles from the plan. `scenario.run(stats, vus, ms)` runs one level; `expected` is the plan's user count.
 * stress: step up until error rate > 2 % or p95 > 3 s (worst endpoint), returns the break point.
 * spike: 10x for 60 s, then normal for `recoverMs`, sampling p95 every 15 s to time the recovery.
 */
export async function runProfile(scenario, profile, opts = {}) {
  const expected = opts.vus ?? scenario.expected;
  const minutes = opts.minutes ?? 20;
  const result = { scenario: scenario.name, profile, expected, startedAt: new Date().toISOString() };
  const worst = (s) => s.summary().reduce((a, e) => ({ p95: Math.max(a.p95, e.p95), err: Math.max(a.err, e.errorRate) }), { p95: 0, err: 0 });
  if (scenario.setup) result.ctx = await scenario.setup();
  const ctx = result.ctx;
  if (profile === 'baseline') {
    const s = new Stats(); await scenario.run(s, 1, opts.ms ?? 60_000, ctx); result.endpoints = s.summary();
  } else if (profile === 'load') {
    const s = new Stats(); await scenario.run(s, expected, (opts.ms ?? minutes * 60_000), ctx, 60_000); result.endpoints = s.summary();
  } else if (profile === 'stress') {
    result.steps = [];
    for (let vus = Math.max(2, Math.round(expected / 2)); vus <= expected * 12; vus = Math.round(vus * 1.5)) {
      const s = new Stats(); await scenario.run(s, vus, 60_000, ctx, 10_000);
      const w = worst(s); result.steps.push({ vus, ...w, endpoints: s.summary() });
      if (w.err > 2 || w.p95 > 3000) { result.breakPoint = { vus, ...w }; break; }
    }
  } else if (profile === 'spike') {
    result.timeline = [];
    const sample = async (label, vus, ms) => {
      const s = new Stats(); await scenario.run(s, vus, ms, ctx); result.timeline.push({ label, vus, ...worst(s) });
    };
    await sample('normal', expected, 30_000);
    await sample('spike', expected * 10, 60_000);
    for (let i = 0; i < 8; i++) await sample(`recover-${(i + 1) * 15}s`, expected, 15_000);
    const base = result.timeline[0].p95;
    const ok = result.timeline.find((t) => t.label.startsWith('recover') && t.p95 <= Math.max(base * 1.5, 100) && t.err < 0.5);
    result.recoveredAfter = ok ? ok.label : 'not within 120 s';
  } else if (profile === 'soak') {
    const s = new Stats(); await scenario.run(s, expected, (opts.ms ?? 60 * 60_000), ctx, 60_000); result.endpoints = s.summary();
  }
  result.finishedAt = new Date().toISOString();
  mkdirSync(cfg.out, { recursive: true });
  writeFileSync(join(cfg.out, `${scenario.name}-${profile}-${Date.now()}.json`), JSON.stringify(result, null, 2));
  return result;
}

export function table(rows) {
  const cols = ['endpoint', 'count', 'rps', 'p50', 'p95', 'p99', 'errorRate'];
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
  const line = (r) => cols.map((c, i) => String(r[c]).padEnd(w[i])).join('  ');
  return [line(Object.fromEntries(cols.map((c) => [c, c]))), ...rows.map(line)].join('\n');
}
