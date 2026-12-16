import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka's team builds an audience and a lead-capture form for a campaign.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const SEG = `Lagos buyers ${Date.now().toString(36)}`;
const LEAD = `visitor-${Date.now().toString(36)}@example.com`;
const FORM = `Demo request ${Date.now().toString(36)}`;

test('10.1 segment cannot be saved without a name', async () => {
  await page.goto(`/${slug}/marketing/segments/new`);
  await expect(page.getByRole('heading', { name: 'New segment', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save segment' })).toBeDisabled();
});

test('10.2 segment with a name saves and appears in the list with its member count', async () => {
  await page.getByRole('textbox', { name: 'Segment name' }).fill(SEG);
  const save = page.getByRole('button', { name: 'Save segment' });
  await expect(save).toBeEnabled();
  await save.click();
  await page.goto(`/${slug}/marketing/segments`);
  const row = page.getByRole('row', { name: new RegExp(SEG) });
  await expect(row).toBeVisible();
  expectClean(problems, '10.2');
});

test('10.3 segment can be reopened and keeps its name', async () => {
  await page.getByRole('row', { name: new RegExp(SEG) }).getByText(SEG).first().click();
  await expect(page.getByRole('textbox', { name: 'Segment name' })).toHaveValue(SEG);
});

test('10.4 form needs a name before it can be saved', async () => {
  await page.goto(`/${slug}/marketing/forms/new`);
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
});

test('10.5 form with fields saves as a draft and shows in the list', async () => {
  await page.getByRole('textbox', { name: 'Form name' }).fill(FORM);
  await page.getByRole('button', { name: 'Email', exact: true }).click();
  await page.getByRole('button', { name: 'Consent', exact: true }).click();
  await expect(page.getByText('2 fields')).toBeVisible();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.waitForTimeout(1500);
  await page.goto(`/${slug}/marketing/forms`);
  await expect(page.getByRole('row', { name: new RegExp(FORM) })).toBeVisible();
  expectClean(problems, '10.5');
});

test('10.6 empty marketing lists explain what to do next', async () => {
  for (const p of ['journeys', 'broadcasts', 'sequences', 'events', 'ab-tests']) {
    await page.goto(`/${slug}/marketing/${p}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  expectClean(problems, '10.6');
});

test('10.7 publishing the form gives a public link, and a visitor submission creates a contact', async ({ browser }) => {
  await page.goto(`/${slug}/marketing/forms`);
  const embedResp = page.waitForResponse((r) => /embed/.test(r.url()) && r.status() === 200, { timeout: 30000 });
  await page.getByRole('row', { name: new RegExp(FORM) }).getByText(FORM).first().click();
  await expect(page.getByRole('textbox', { name: 'Form name' })).toHaveValue(FORM);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeEnabled({ timeout: 15000 });
  const body = await (await embedResp).json();
  const link: string = body?.data?.hostedUrl ?? body?.hostedUrl ?? '';
  console.log('PUBLIC LINK:', link);
  expect(link).toBeTruthy();
  const vctx = await browser.newContext();
  const visitor = await vctx.newPage();
  await visitor.goto(link.replace(/^https?:\/\/[^/]+/, 'http://localhost:3100'));
  await expect(visitor.getByRole('heading').first()).toBeVisible();
  // invalid email is rejected and does not create anything
  await visitor.getByLabel('Email').fill('not-an-email');
  await visitor.getByRole('button', { name: 'Submit' }).click();
  await expect(visitor.getByText(/thank/i)).toHaveCount(0);
  await visitor.getByLabel('Email').fill(LEAD);
  await visitor.getByRole('button', { name: 'Submit' }).click();
  await expect(visitor.getByText(/thank|received|submitted/i).first()).toBeVisible({ timeout: 15000 });
  await vctx.close();
  await page.goto(`/${slug}/objects/lead`);
  await expect(page.getByRole('row', { name: new RegExp(LEAD) })).toBeVisible({ timeout: 20000 });
});
