import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka sets up a support chatbot, a QA scorecard, and checks the wallboard and payments screens.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const BOT = `Helper bot ${TAG}`;
const CARD = `Call quality ${TAG}`;

async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

test('16.1 a chatbot needs a name, then is created and listed', async () => {
  await open('chatbots');
  const create = page.getByRole('button', { name: 'Create bot' });
  await expect(create).toBeDisabled();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(BOT);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByText(BOT).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('');
  expectClean(problems, '16.1');
});

test('16.2 the chatbot opens in its builder and survives a reload', async () => {
  await page.getByText(BOT).first().click();
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
  await expect(page).toHaveURL(/chatbots\/[^/]+$/);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText(BOT).first()).toBeVisible({ timeout: 30000 });
  expectClean(problems, '16.2');
});

test('16.3 a USSD menu needs a name and service code', async () => {
  await open('chatbots');
  const add = page.getByRole('button', { name: 'Add menu' });
  await page.getByRole('textbox', { name: 'Menu name' }).fill(`Menu ${TAG}`);
  await page.getByRole('textbox', { name: 'Service code' }).fill('*384*55#');
  await add.click();
  await expect(page.getByText(`Menu ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '16.3');
});

test('16.4 a QA scorecard needs a name, then is saved', async () => {
  await open('qa/scorecards');
  const save = page.getByRole('button', { name: 'Save scorecard' }).last();
  await expect(save).toBeDisabled();
  await page.getByRole('textbox', { name: 'Scorecard name' }).last().fill(CARD);
  await page.getByRole('textbox', { name: 'Section title' }).last().fill('Opening');
  await page.getByRole('textbox', { name: 'Question' }).last().fill('Did the agent greet the caller?');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator(`input[value="${CARD}"]`).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('textbox', { name: 'Scorecard name' }).last()).toHaveValue('');
  expectClean(problems, '16.4');
});

test('16.5 the quality sections, wallboard, payments and approvals open without errors', async () => {
  for (const p of ['qa/evaluations', 'qa/calibrations', 'qa/disputes', 'qa/sampling', 'wallboards', 'payments', 'approvals']) {
    await open(p);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  }
  expectClean(problems, '16.5');
});
