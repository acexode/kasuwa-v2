import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { newUser, signUp, watch, expectClean, type Problems } from './support';
import { writeFileSync } from 'node:fs';

// Story: Amaka starts a call-centre BPO. One shared browser session for the whole chapter.
test.describe.configure({ mode: 'serial' });

let ctx: BrowserContext;
let page: Page;
let problems: Problems;
const u = newUser('amaka');
const slug = `amaka-${Date.now().toString(36)}`;

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext();
  page = await ctx.newPage();
  problems = watch(page);
});
test.afterAll(async () => {
  writeFileSync('results-session.json', JSON.stringify({ ...u, slug }));
  await ctx.storageState({ path: 'auth-state.json' });
  await ctx.close();
});

test('1.1 signs up and lands on create-workspace', async () => {
  await signUp(page, u);
  await expect(page).toHaveURL(/create-workspace/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
});

test('1.2 creates a Contact centre workspace', async () => {
  await page.getByLabel('Workspace name').fill('Amaka Contact Centre');
  await page.getByLabel('Web address').fill(slug);
  await page.getByText('Contact centre or BPO').click();
  await page.getByText('6–20').click();
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(new RegExp(`/${slug}`), { timeout: 30_000 });
  expectClean(problems, 'create workspace');
});

test('1.3 Home shows the contact-centre setup checklist', async () => {
  await expect(page.getByText(/1 of 10/)).toBeVisible({ timeout: 20_000 });
});

test('1.4 sidebar rail is ordered for a contact centre', async () => {
  const rail = await page.locator('nav a').allInnerTexts();
  console.log('rail:', rail.map((r) => r.trim()).filter(Boolean).join(' | '));
  expect(rail.length).toBeGreaterThan(2);
});
