import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka launches a customer portal, starts a win-back journey and drafts a broadcast.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const PORTAL = `Help ${TAG}`;
const ADDRESS = `help-${TAG}`;

async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

test('17.1 a portal needs a name and a valid address', async () => {
  await open('settings/portals');
  await page.getByRole('button', { name: 'New portal' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New portal' });
  const create = dlg.getByRole('button', { name: 'Create portal' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(PORTAL);
  const address = dlg.getByRole('textbox', { name: 'Address' });
  // typing is tidied to lower-case letters, digits and dashes
  await address.fill('Bad Address!');
  await expect(address).toHaveValue('bad-address');
  await address.fill('a');
  await expect(create).toBeDisabled();
  await address.fill(ADDRESS);
  await expect(create).toBeEnabled();
});

test('17.2 the portal is created and listed', async () => {
  const dlg = page.getByRole('dialog', { name: 'New portal' });
  if (await dlg.count()) { await expect(dlg.getByRole('button', { name: 'Create portal' })).toBeEnabled(); await dlg.getByRole('button', { name: 'Create portal' }).click(); }
  await expect(page.getByText(PORTAL).first()).toBeVisible({ timeout: 20000 });
  expectClean(problems, '17.2');
});

test('17.3 a journey is started from a template and appears in the list', async () => {
  await open('marketing/journeys');
  await page.getByRole('button', { name: /Win back lapsed customers/ }).click();
  await expect(page.getByRole('row', { name: /Win back lapsed customers/ }).first()).toBeVisible({ timeout: 20000 });
  expectClean(problems, '17.3');
});

test('17.4 a broadcast cannot be saved or sent until it has a name and audience', async () => {
  await open('marketing/broadcasts/new');
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send now' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Broadcast name' }).fill(`Promo ${TAG}`);
  // a draft is only saved once it has an audience
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await page.getByRole('button', { name: '3 Audience' }).click();
  await page.getByRole('combobox', { name: 'Segment' }).click();
  await page.getByRole('option').first().click();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Send now' })).toBeDisabled();
  expectClean(problems, '17.4');
});

test('17.5 a knowledge article is created as a draft', async () => {
  await open('knowledge');
  await page.getByRole('button', { name: /New article/ }).click();
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
  expectClean(problems, '17.5');
});
