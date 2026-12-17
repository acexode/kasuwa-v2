// Usage: node load/run.mjs <scenario> <baseline|load|stress|spike|soak> [--vus N] [--minutes M]
import { runProfile, table } from './lib.mjs';
import { scenarios } from './scenarios.mjs';

const [name, profile] = process.argv.slice(2);
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? Number(process.argv[i + 1]) : undefined; };
if (!scenarios[name] || !['baseline', 'load', 'stress', 'spike', 'soak'].includes(profile)) {
  console.error(`usage: node load/run.mjs <${Object.keys(scenarios).join('|')}> <baseline|load|stress|spike|soak> [--vus N] [--minutes M]`);
  process.exit(2);
}
const minutes = arg('minutes');
const res = await runProfile(scenarios[name], profile, { vus: arg('vus'), minutes, ms: minutes ? minutes * 60_000 : undefined });
if (res.endpoints) console.log(table(res.endpoints));
if (res.steps) for (const s of res.steps) console.log(`${String(s.vus).padStart(5)} vus  p95 ${s.p95} ms  err ${s.err}%`);
if (res.breakPoint) console.log('break point:', res.breakPoint);
if (res.timeline) { for (const t of res.timeline) console.log(`${t.label.padEnd(14)} ${String(t.vus).padStart(5)} vus  p95 ${t.p95.toFixed(0)} ms  err ${t.err}%`); console.log('recovered after:', res.recoveredAfter); }
