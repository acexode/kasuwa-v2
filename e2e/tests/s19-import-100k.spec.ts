import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

// Story: a client hands Amaka a spreadsheet of 100,000 contacts (with typos) and she imports it.
// One test per file type; screenshots and a video of each run land in e2e/evidence/import-<type>/.
const FILE = process.env.IMPORT_FILE ?? 'contacts-100k.csv';
const KIND = FILE.endsWith('xlsx') ? 'xlsx' : 'csv';
const OUT = path.resolve(process.env.IMPORT_OUT ?? `evidence/import-${KIND}`);
test.setTimeout(70 * 60_000);

let ctx: BrowserContext; let page: Page; let slug: string;
const timings: Record<string, number | string> = {};
let n = 0;
const shot = async (name: string) => { await page.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}-${name}.png` }); };

test(`import 100k contacts from ${FILE}`, async ({ browser }) => {
  ({ ctx, page, slug } = await openSession(browser, { videoDir: OUT }));
  const bad: string[] = []; page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^.*\/api\/v1/, '')}`); });
  page.on('pageerror', (e) => bad.push(`pageerror ${e.message}`));
  try {
    await page.goto(`/${slug}/objects/person/import`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60000 });
    await shot('upload-step');

    let t0 = Date.now();
    await page.getByLabel('Choose a file', { exact: false }).first().setInputFiles(path.resolve('fixtures', FILE));
    await page.getByRole('heading', { level: 1 }).filter({ hasNotText: /upload|choose/i }).first().waitFor({ timeout: 10 * 60_000 }).catch(() => {});
    await page.getByRole('table').or(page.locator('table')).first().waitFor({ timeout: 10 * 60_000 });
    timings.uploadAndPreviewSeconds = (Date.now() - t0) / 1000;
    await shot('preview-after-upload');

    await page.getByRole('button', { name: /^next|continue/i }).first().click();
    await page.getByRole('combobox').first().waitFor({ timeout: 60000 });
    await shot('column-mapping');
    console.log('MAP STEP:\n' + (await page.locator('main').innerText()).slice(0, 1800));

    // dry run over a sample
    t0 = Date.now();
    const check = page.getByRole('button', { name: /check|validate|test/i }).first();
    if (await check.count()) {
      await check.click();
      await page.getByRole('status').filter({ hasText: /problem|fine|look/i }).first().waitFor({ timeout: 5 * 60_000 });
      timings.validateSeconds = (Date.now() - t0) / 1000;
      await shot('validation-result');
      console.log('VALIDATION:\n' + (await page.getByRole('status').first().innerText()));
    }

    if (process.env.IMPORT_DEDUP === 'skip') {
      await page.getByText('Skip the row').click();
      await expect(page.getByRole('combobox', { name: /match/i })).not.toHaveText(/Choose a field/);
      await shot('dedup-skip-chosen');
      console.log('MATCH ON: ' + (await page.getByRole('combobox', { name: /match/i }).innerText().catch(() => '(none)')));
    }
    t0 = Date.now();
    await page.getByRole('button', { name: /^import /i }).last().click();
    let last = ''; let k = 0;
    const end = Date.now() + 60 * 60_000;
    while (Date.now() < end) {
      const done = await page.getByRole('button', { name: /view records/i }).count();
      const txt = (await page.locator('[aria-live=polite]').first().innerText({ timeout: 1500 }).catch(() => '')).replace(/\s+/g, ' ');
      if (txt && txt !== last && k++ % 3 === 0) await shot('progress');
      if (txt !== last) { last = txt; console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${txt}`); }
      if (done) break;
      await page.waitForTimeout(1500);
    }
    timings.importSeconds = (Date.now() - t0) / 1000;
    await shot('results');
    const summary = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 600);
    timings.summary = summary; console.log('RESULT: ' + summary);

    const rej = page.getByRole('button', { name: /rejected|download/i }).first();
    if (await rej.count()) {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), rej.click()]);
      await dl.saveAs(`${OUT}/rejected-rows.csv`);
      timings.rejectedFile = 'saved';
    }
  } finally {
    timings.badResponses = bad.slice(0, 20).join(' | ');
    writeFileSync(`${OUT}/timings.json`, JSON.stringify(timings, null, 2));
    await page.close(); await ctx.close();
  }
});
