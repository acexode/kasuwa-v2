import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka prices a fleet-tracking package and quotes it to a customer.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const PRODUCT = `Tracker install ${TAG}`;
const QUOTE = `Fleet quote ${TAG}`;

test('11.1 a product needs a name before it can be saved', async () => {
  await page.goto(`/${slug}/catalog`);
  await page.getByRole('button', { name: 'New product' }).click();
  const save = page.getByRole('button', { name: 'Save product' });
  await expect(save).toBeDisabled();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(PRODUCT);
  await page.getByRole('textbox', { name: 'List price' }).fill('40000');
  await expect(save).toBeEnabled();
});

test('11.2 the saved product appears in the catalogue', async () => {
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByText(PRODUCT).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '11.2');
});

test('11.3 a quote built from the product totals correctly with VAT', async () => {
  await page.goto(`/${slug}/quotes`);
  await page.getByRole('button', { name: 'New quote' }).click();
  await page.getByRole('textbox', { name: 'Quote name' }).fill(QUOTE);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('combobox', { name: 'Add a product' }).click();
  await page.getByRole('option', { name: new RegExp(PRODUCT) }).click();
  await expect(page.getByText(PRODUCT).first()).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('Step 3 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15000 });
  await page.goto(`/${slug}/quotes`);
  const row = page.getByRole('row', { name: new RegExp(QUOTE) });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row).toContainText('43,000');
  expectClean(problems, '11.3');
});

test('11.4 an empty quote cannot be sent to a customer', async () => {
  await page.getByRole('button', { name: 'New quote' }).click();
  await page.getByRole('textbox', { name: 'Quote name' }).fill(`Empty ${TAG}`);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('button', { name: 'Create and send' })).toBeDisabled();
});
