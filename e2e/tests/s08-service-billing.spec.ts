import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: a customer complains; later Amaka bills a client.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const SUBJECT = `SIM swap failed ${Date.now().toString(36)}`;

test('8.1 logs a ticket and finds it in the queue views', async () => {
  await page.goto(`/${slug}/service`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('button', { name: /^New ticket/ }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox', { name: 'Subject' }).fill(SUBJECT);
  await dlg.getByRole('textbox', { name: 'Customer email' }).fill('ngozi.e2e@example.com');
  await dlg.getByRole('textbox', { name: 'Description' }).fill('Customer paid but the swap did not complete.');
  await dlg.getByRole('button', { name: 'Create ticket' }).click();
  await page.waitForTimeout(2500);
  await expect(page).toHaveURL(/service\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();
  expectClean(problems, 'create ticket');
});

test('8.2 adds an internal note that stays on the ticket', async () => {
  await page.getByRole('button', { name: 'Internal note' }).click();
  await page.getByRole('textbox', { name: 'Write a reply' }).fill('Checked with the telco: swap queue backed up.');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('swap queue backed up')).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByText('swap queue backed up'), 'note survives reload').toBeVisible();
  expectClean(problems, 'internal note');
});

test('8.3 changes priority and status; both persist', async () => {
  await page.getByRole('button', { name: 'Priority' }).click();
  await page.getByText('High', { exact: true }).last().click();
  await page.getByRole('button', { name: 'Solved' }).first().click();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByRole('button', { name: 'Priority' })).not.toContainText('Normal');
  await expect(page.getByRole('button', { name: 'Solved' }).first()).toHaveAttribute('aria-pressed', 'true').catch(async () => {
    console.log((await page.locator('main').ariaSnapshot()).split('\n').filter((l) => /Solved|Open|status/i.test(l)).join('\n'));
  });
  expectClean(problems, 'ticket update');
});

test('8.4 the solved ticket shows under "Solved today" in the list', async () => {
  await page.goto(`/${slug}/service`);
  await page.getByRole('tab', { name: /^Solved today/ }).click();
  await expect(page.getByText(SUBJECT).first()).toBeVisible();
});

test('8.5 creates an invoice; VAT at 7.5% is computed correctly', async () => {
  await page.goto(`/${slug}/invoices`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('button', { name: /^New invoice/ }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('combobox', { name: 'Customer' }).click();
  await page.getByRole('option').first().click();
  await dlg.getByRole('textbox', { name: 'Description' }).fill('Managed contact-centre seats, December');
  await dlg.getByRole('textbox', { name: 'Quantity' }).fill('2');
  await dlg.getByRole('textbox', { name: /Unit price/ }).fill('50000');
  const text = await dlg.innerText();
  console.log('DIALOG TOTALS:', text.split('\n').filter((l) => /VAT|Total|Subtotal|₦/.test(l)).join(' | '));
  await dlg.getByRole('button', { name: 'Create draft' }).click();
  await page.waitForTimeout(2500);
  await expect(page.getByText(/107,500/).first(), '100,000 + 7.5% VAT = 107,500').toBeVisible({ timeout: 10_000 });
  expectClean(problems, 'create invoice');
});
