import { test, type Page, type BrowserContext } from '@playwright/test';
import { readFileSync, globSync, writeFileSync } from 'node:fs';
import { openSession } from './support-session';

// Looks for the problems a human tester spots by eye: overflow, unlabelled controls,
// raw browser form controls, untranslated text, console warnings, broken images.
test.describe.configure({ mode: 'serial' });
test.setTimeout(30 * 60_000);

const root = '../apps/web/src/app/(app)/[tenant]';
const from = process.env.E2E_FROM ?? '';
const routes = globSync('**/page.tsx', { cwd: root })
  .map((f) => f.replace(/\\/g, '/').replace(/\/?page\.tsx$/, ''))
  .filter((r) => !r.includes('['))
  .sort()
  .filter((r) => r >= from);

type Issue = { route: string; viewport: string; kind: string; detail: string };
const issues: Issue[] = [];
let ctx: BrowserContext; let page: Page; let slug: string;
const consoleBuf: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ ctx, page, slug } = await openSession(browser));
  page.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error') consoleBuf.push(`${m.type()}: ${m.text().slice(0, 220)}`);
  });
});
test.afterAll(async () => {
  writeFileSync(process.env.E2E_FROM ? 'ui-audit-2.json' : 'ui-audit.json', JSON.stringify(issues, null, 1));
  await ctx.close();
});

const IGNORE_CONSOLE = /Download the React DevTools|Fast Refresh|Failed to load resource: the server responded with a status of (401|404)|favicon/;

async function audit(route: string, viewport: string) {
  consoleBuf.length = 0;
  await page.goto(`/${slug}/${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(500);
  const add = (kind: string, detail: string) => issues.push({ route: route || '(home)', viewport, kind, detail: detail.slice(0, 240) });

  const r = await page.evaluate(() => {
    const out: Record<string, string[]> = { overflow: [], unnamed: [], rawControls: [], i18n: [], images: [], dupIds: [], noH1: [] };
    const de = document.documentElement;
    if (de.scrollWidth > window.innerWidth + 2) out.overflow!.push(`page ${de.scrollWidth}px > viewport ${window.innerWidth}px`);
    const vis = (e: Element) => { const b = (e as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (e: Element) => ((e as HTMLButtonElement).labels?.length ? 'labelled' : '') || e.closest('label')?.textContent?.trim() || (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e as HTMLElement).innerText || e.getAttribute('title') || e.getAttribute('placeholder') || '').trim();
    document.querySelectorAll('button, a[href], [role=button], [role=switch], [role=combobox]').forEach((e) => {
      if (vis(e) && !name(e) && !e.querySelector('img[alt]:not([alt=""])') && !e.closest('[hidden], [aria-hidden=true]')) out.unnamed!.push(`${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).slice(0, 50)}`);
    });
    document.querySelectorAll('input:not([type=hidden]):not([type=file])').forEach((e) => {
      const el = e as HTMLInputElement;
      if (vis(e) && !name(e) && !(el.id && document.querySelector(`label[for="${el.id}"]`)) && !el.closest('label')) out.unnamed!.push(`input[type=${el.type}]`);
    });
    document.querySelectorAll('select, textarea, input[type=checkbox]:not(.sr-only), input[type=radio]:not(.sr-only), input[type=date]').forEach((e) => {
      if (vis(e) && !(e as HTMLElement).classList.contains('sr-only')) out.rawControls!.push(`${e.tagName.toLowerCase()}${(e as HTMLInputElement).type ? '[' + (e as HTMLInputElement).type + ']' : ''}`);
    });
    const txt = document.body.innerText;
    const m = txt.match(/MISSING_MESSAGE[^\n]*|\b[a-z][A-Za-z]+\.[a-z][A-Za-z]+\.[a-zA-Z.]+\b(?=\s|$)/g);
    if (m) out.i18n!.push(...[...new Set(m)].filter((x) => !/\.(dev|json|com|ng|local|app|io|org|net|ts|js|png|svg)$/i.test(x)).slice(0, 5));
    document.querySelectorAll('img').forEach((i) => { if (vis(i) && i.complete && i.naturalWidth === 0) out.images!.push(i.src.slice(-60)); if (vis(i) && !i.hasAttribute('alt')) out.images!.push('no alt: ' + i.src.slice(-50)); });
    const ids = new Map<string, number>(); document.querySelectorAll('[id]').forEach((e) => ids.set(e.id, (ids.get(e.id) ?? 0) + 1));
    ids.forEach((n, id) => { if (n > 1 && !/^_r_|radix/.test(id)) out.dupIds!.push(`${id} x${n}`); });
    if (!document.querySelector('h1')) out.noH1!.push('no <h1>');
    return out;
  });
  if (r.overflow!.length) add('horizontal overflow', r.overflow!.join('; '));
  if (r.unnamed!.length) add('control without accessible name', `${r.unnamed!.length}: ${[...new Set(r.unnamed!)].slice(0, 4).join(', ')}`);
  if (r.rawControls!.length) add('raw browser form control', [...new Set(r.rawControls!)].join(', '));
  if (r.i18n!.length) add('untranslated text', r.i18n!.join(' | '));
  if (r.images!.length) add('image problem', r.images!.slice(0, 3).join(' | '));
  if (r.dupIds!.length) add('duplicate ids', r.dupIds!.slice(0, 3).join(', '));
  if (r.noH1!.length && viewport === 'desktop') add('page has no heading', '');
  for (const c of consoleBuf.filter((c) => !IGNORE_CONSOLE.test(c))) add('console', c);
}

test('audit every page at desktop and phone width', async () => {
  for (const route of routes) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await audit(route, 'desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    await audit(route, 'phone');
  }
  const by: Record<string, number> = {};
  for (const i of issues) by[i.kind] = (by[i.kind] ?? 0) + 1;
  console.log('AUDIT SUMMARY', JSON.stringify(by));
});
