// Measures gzipped critical-path JS per route from the Next build manifests. Run after `npm run build -w @kasuwa/web`.
// Budget: shell routes must stay under 300 KB gzipped.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = join(process.cwd(), process.env.NEXT_DIST_DIR ?? '.next');
const app = JSON.parse(readFileSync(join(dist, 'app-build-manifest.json'), 'utf8')).pages;
const root = JSON.parse(readFileSync(join(dist, 'build-manifest.json'), 'utf8'));
const base = [...(root.rootMainFiles ?? [])];
const gz = (f) => gzipSync(readFileSync(join(dist, f))).length;
const BUDGET = 300 * 1024;
let worst = 0;

for (const [page, files] of Object.entries(app)) {
  if (!page.endsWith('/page')) continue;
  const js = [...new Set([...base, ...files])].filter((f) => f.endsWith('.js'));
  const total = js.reduce((n, f) => n + gz(f), 0);
  worst = Math.max(worst, total);
  console.log(`${(total / 1024).toFixed(1).padStart(7)} KB  ${page}`);
}
console.log(`\nworst route: ${(worst / 1024).toFixed(1)} KB gzipped (budget ${BUDGET / 1024} KB)`);
if (worst > BUDGET) {
  console.error('Over budget');
  process.exit(1);
}
