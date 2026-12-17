// Works out which message paths (a namespace or a sub-tree such as `shell.nav`) each route can reach, so the root
// layout only ships those to the browser. A route's paths = everything referenced by the files its layouts and page
// import (statically or dynamically) plus what shared packages reference. It deliberately over-includes: any string
// literal that starts with a real namespace and a dot counts as a path, so keys built from config tables (nav items,
// command palette) are covered, and `useTranslations('a.b')` pulls in the whole `a.b` sub-tree.
// Usage: `node scripts/route-namespaces.mjs` (writes src/i18n/route-namespaces.generated.json; runs as `prebuild`).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(WEB, 'src');
const APP = join(SRC, 'app');
const SHARED_DIRS = [join(WEB, '..', '..', 'packages', 'shared', 'src'), join(WEB, '..', '..', 'packages', 'ui', 'src')];
const CODE = /\.(tsx?|mjs)$/;
const SPECIAL = new Set(['layout', 'page', 'template', 'loading', 'error', 'not-found', 'global-error', 'default']);

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.next') walk(p, out); }
    else if (CODE.test(e.name) && !/\.(test|spec)\./.test(e.name)) out.push(p);
  }
  return out;
}

const read = (f) => readFileSync(f, 'utf8');

export function namespaceNames(locale = 'en') {
  return readdirSync(join(WEB, 'messages', locale)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
}

/** Message paths one file mentions: useTranslations('x.y'), getTranslations({namespace:'x'}) and any 'x.y.key' literal. */
export function pathsIn(source, names) {
  const out = new Set();
  const add = (raw) => {
    const clean = raw.match(/^[A-Za-z0-9_.]*/)[0].replace(/\.+$/, '');
    if (clean && names.has(clean.split('.')[0])) out.add(clean);
  };
  for (const m of source.matchAll(/(?:useTranslations|getTranslations)\(\s*(?:\{[^)]*?namespace:\s*)?['"`]([^'"`\n]+)['"`]/g)) add(m[1]);
  for (const m of source.matchAll(/['"`]([A-Za-z0-9_]+\.[^'"`\n]{0,120})['"`]/g)) add(m[1]);
  return out;
}

/** Drops paths that do not exist in the catalog and paths already covered by a shorter one. */
export function minimise(paths, tree) {
  const exists = (p) => { let n = tree; for (const k of p.split('.')) { if (n === null || typeof n !== 'object' || !(k in n)) return false; n = n[k]; } return true; };
  const kept = [...paths].filter(exists).sort((a, b) => a.length - b.length);
  const out = [];
  for (const p of kept) if (!out.some((q) => p === q || p.startsWith(`${q}.`))) out.push(p);
  return out.sort();
}

export function loadCatalog(locale = 'en') {
  const tree = {};
  for (const f of readdirSync(join(WEB, 'messages', locale)).filter((f) => f.endsWith('.json'))) tree[f.slice(0, -5)] = JSON.parse(read(join(WEB, 'messages', locale, f)));
  return tree;
}

function importsOf(source) {
  const specs = new Set();
  for (const m of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) specs.add(m[1]);
  return specs;
}

function resolveSpec(spec, from) {
  let base;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(c) && CODE.test(c)) return c;
  return null;
}

/** Next URL pattern for an app-dir folder: groups vanish, [x] matches one segment, [...x] the rest. */
function routePattern(dirRel) {
  const segs = dirRel.split(sep).filter((s) => s && !(s.startsWith('(') && s.endsWith(')')));
  const re = segs.map((s) => (/^\[\[?\.\.\./.test(s) ? '.*' : /^\[/.test(s) ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return { source: `^/${re.join('/')}${re.length ? '/?' : ''}$`, statics: segs.filter((s) => !s.startsWith('[')).length };
}

export function buildManifest() {
  const catalog = loadCatalog();
  const names = new Set(Object.keys(catalog));
  const cache = new Map();
  const own = (f) => {
    let v = cache.get(f);
    if (!v) cache.set(f, (v = { ns: pathsIn(read(f), names), deps: [...importsOf(read(f))].map((s) => resolveSpec(s, f)).filter(Boolean) }));
    return v;
  };
  const reach = (roots) => {
    const seen = new Set();
    const ns = new Set();
    const stack = [...roots];
    while (stack.length) {
      const f = stack.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      const o = own(f);
      o.ns.forEach((n) => ns.add(n));
      stack.push(...o.deps);
    }
    return ns;
  };

  const shared = new Set();
  for (const d of SHARED_DIRS) if (existsSync(d)) for (const f of walk(d)) pathsIn(read(f), names).forEach((n) => shared.add(n));

  const specials = walk(APP).filter((f) => SPECIAL.has(f.split(sep).pop().replace(/\.\w+$/, '')));
  const byDir = new Map();
  for (const f of specials) { const d = dirname(f); (byDir.get(d) ?? byDir.set(d, []).get(d)).push(f); }

  const routes = [];
  for (const [dir, files] of byDir) {
    if (!files.some((f) => /[\\/]page\.\w+$/.test(f))) continue;
    // Every layout/template/loading/error from the app root down to this folder applies.
    const chain = [];
    for (let d = dir; d.startsWith(APP); d = dirname(d)) {
      chain.push(...(byDir.get(d) ?? []).filter((f) => !/[\\/]page\.\w+$/.test(f) || d === dir));
      if (d === APP) break;
    }
    const ns = reach(chain);
    shared.forEach((n) => ns.add(n));
    const { source, statics } = routePattern(relative(APP, dir));
    routes.push({ source, statics, paths: minimise(ns, catalog) });
  }
  // Most specific pattern first: more static segments win over dynamic ones.
  routes.sort((a, b) => b.statics - a.statics || b.source.length - a.source.length);
  return { generatedFor: [...names].length, routes: routes.map(({ source, paths }) => ({ source, paths })) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const catalog = loadCatalog();
  const m = buildManifest();
  writeFileSync(join(SRC, 'i18n', 'route-namespaces.generated.json'), JSON.stringify(m));
  const bytes = (r) => r.paths.reduce((n, p) => n + JSON.stringify(p.split('.').reduce((t, k) => t[k], catalog)).length, 0);
  const sizes = m.routes.map(bytes).sort((a, b) => a - b);
  console.log(`route-namespaces: ${m.routes.length} routes; message bytes per route: min ${sizes[0]}, median ${sizes[sizes.length >> 1]}, max ${sizes.at(-1)} (full catalog ${JSON.stringify(catalog).length})`);
}
