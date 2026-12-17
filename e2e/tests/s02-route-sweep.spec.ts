import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { watch } from './support';

// Every static page in the workspace must open for the owner without a crash,
// an error boundary, a 5xx, or an uncaught exception.
const session = JSON.parse(readFileSync('results-session.json', 'utf8')) as { slug: string; email: string; password: string };
// One signed-in session for the whole sweep (refresh tokens rotate, so contexts must not be cloned).
let ctx: BrowserContext;
let page: Page;
let problems: ReturnType<typeof watch>;
test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext();
  page = await ctx.newPage();
  problems = watch(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(session.email);
  await page.getByLabel('Password').fill(session.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 30_000 });
});
test.afterAll(async () => { await ctx.close(); });

const root = '../apps/web/src/app/(app)/[tenant]';
const routes = globSync('**/page.tsx', { cwd: root })
  .map((f) => f.replace(/\\/g, '/').replace(/\/?page\.tsx$/, ''))
  .filter((r) => !r.includes('['))
  .sort();

for (const r of routes) {
  test(`opens /${r || '(home)'}`, async () => {
    problems.pageErrors.length = 0; problems.badResponses.length = 0;
    const p = problems;
    await page.goto(`/${session.slug}/${r}`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(600);
    const text = await page.locator('body').innerText();
    expect(text, 'error boundary shown').not.toMatch(/something went wrong|application error|unexpected error|failed to load/i);
    expect(page.url(), 'redirected to sign-in').not.toMatch(/sign-in/);
    expect(text.trim().length, 'blank page').toBeGreaterThan(30);
    expect([...p.pageErrors, ...p.badResponses], 'runtime problems').toEqual([]);
  });
}
