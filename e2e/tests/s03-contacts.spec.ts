import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka's team starts keeping customer records.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const NAME = `Ngozi Eze (e2e ${Date.now().toString(36)})`;

test('3.1 creates a contact from the list', async () => {
  await page.goto(`/${slug}/objects/person`);
  await page.getByRole('button', { name: 'New contact' }).click();
  await page.getByRole('textbox', { name: /Name of the new Contact/ }).fill(NAME);
  await page.getByRole('textbox', { name: /Name of the new Contact/ }).press('Enter');
  await expect(page.getByRole('grid', { name: 'Contacts' }).getByText(NAME)).toBeVisible();
  expectClean(problems, 'create contact');
});

test('3.2 finds the contact with search', async () => {
  await page.getByRole('searchbox', { name: 'Search in view' }).fill('Ngozi');
  await expect(page.getByRole('grid', { name: 'Contacts' }).getByText(NAME)).toBeVisible();
  await expect(page.getByText('Musa Bello')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search in view' }).fill('');
});

test('3.3 opens the record drawer and the avatar initials are letters', async () => {
  // Creating a contact opens its drawer automatically; only click if it is not already open.
  const scrim = page.locator('div.fixed.inset-0.z-dialog');
  if ((await scrim.count()) === 0) {
    await page.getByRole('grid', { name: 'Contacts' }).getByText(NAME).first().click();
  }
  await expect(page.getByPlaceholder(/Write a note/)).toBeVisible();
  const initials = await page.getByText(/^N[A-Z(]$/).first().innerText().catch(() => '');
  expect(initials, 'avatar initials should come from letters, not "(")').not.toContain('(');
});

test('3.4 saves a note on the record', async () => {
  await page.getByPlaceholder(/Write a note/).fill('Called about her SIM swap. Wants a callback Friday.');
  await page.getByRole('button', { name: /Save note/ }).click();
  await expect(page.getByText('Called about her SIM swap')).toBeVisible();
  expectClean(problems, 'save note');
});

test('3.5 edits Job title inline and it persists after reload', async () => {
  const label = page.getByText('Job title', { exact: true }).last();
  const box = (await label.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + 30); // the value cell sits under its label
  const input = page.locator('input:focus, textarea:focus');
  await expect(input, 'clicking a field value should start editing').toBeVisible();
  await input.fill('Head of CX');
  await input.press('Enter');
  await page.waitForTimeout(800);
  await page.goto(`/${slug}/objects/person`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const row = page.getByRole('row', { name: new RegExp(NAME.replace(/[()]/g, '\\$&')) });
  await expect(row.getByText('Head of CX').first()).toBeVisible();
});

test('3.6 deletes the contact through the in-app confirm (no native dialog)', async () => {
  await page.goto(`/${slug}/objects/person`);
  const row = page.getByRole('row', { name: new RegExp(NAME.replace(/[()]/g, '\\$&')) });
  await row.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^Delete/ }).first().click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await expect(dlg.first()).toBeVisible();
  await dlg.first().getByRole('button', { name: /Delete/ }).last().click();
  await expect(row).toHaveCount(0);
  expect(problems.nativeDialogs, 'browser-native dialogs used').toEqual([]);
  expectClean(problems, 'delete contact');
});
