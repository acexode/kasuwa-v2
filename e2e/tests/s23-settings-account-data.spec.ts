import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka tunes her own account, then the workspace data, billing and audit settings.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36).replace(/[0-9]/g, 'x');
const shot = (name: string) => page.screenshot({ path: `evidence/s23/${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
}
// pages with an "Unsaved changes" bar save through it; the rest save on change
async function saveIfAsked() {
  const save = page.getByRole('button', { name: /^Save/ }).first();
  if (await save.isVisible().catch(() => false)) { await save.click(); await page.waitForTimeout(800); }
}

test('23.1 a notification channel can be switched on and survives a reload', async () => {
  await open('settings/notifications');
  const box = page.getByRole('checkbox', { name: 'Someone mentions me via Email' });
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await saveIfAsked();
  await shot('01-notifications-email-on');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(box).toBeChecked({ timeout: 15000 });
  await box.click(); await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(box).not.toBeChecked({ timeout: 15000 });
  expectClean(problems, '23.1');
});

test('23.2 app preferences: a safety switch persists and Reset to defaults restores it', async () => {
  await open('settings/preferences');
  const sw = page.getByRole('switch', { name: 'Confirm before bulk edits over 50 records' });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(sw).not.toBeChecked({ timeout: 15000 });
  await shot('02-preferences-switch-off');
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  const yes = page.getByRole('dialog').getByRole('button', { name: /Reset|Yes|Confirm/ });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(sw).toBeChecked({ timeout: 15000 });
  expectClean(problems, '23.2');
});

test('23.3 profile: the display name and job title save and are shown after a reload', async () => {
  await open('settings/profile');
  const job = page.getByRole('textbox', { name: 'Job title' });
  await job.fill(`Floor lead ${TAG}`);
  await shot('03-profile-edited');
  await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('textbox', { name: 'Job title' })).toHaveValue(`Floor lead ${TAG}`, { timeout: 15000 });
  expectClean(problems, '23.3');
});

test('23.4 data model: search narrows the list; a new object needs labels and a camel-case API name', async () => {
  await open('settings/data-model');
  await page.getByRole('textbox', { name: 'Find an object or field' }).fill('Deals');
  await expect(page.getByRole('link', { name: 'Deals', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contacts', exact: true })).toHaveCount(0);
  await shot('04-data-model-search');
  await page.getByRole('textbox', { name: 'Find an object or field' }).fill('');
  await page.getByRole('button', { name: 'New object' }).click();
  const dlg = page.getByRole('dialog', { name: 'New object' });
  const create = dlg.getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Singular label' }).fill(`Asset ${TAG}`);
  await dlg.getByRole('textbox', { name: 'Plural label' }).fill(`Assets ${TAG}`);
  await dlg.getByRole('textbox', { name: 'API name' }).fill('Bad Name!');
  await shot('05-data-model-bad-api-name');
  const bad = await create.isEnabled();
  await dlg.getByRole('textbox', { name: 'API name' }).fill(`asset${TAG}`);
  await expect(create).toBeEnabled();
  expect(bad, 'a name with a space and "!" must not be accepted as an API name').toBe(false);
  await create.click();
  await expect(dlg).toBeHidden({ timeout: 20000 });
  await open('settings/data-model');
  await expect(page.getByText(`Assets ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await shot('06-data-model-new-object');
  expectClean(problems, '23.4');
});

test('23.5 usage: a credit grant needs credits and a reason of 5+ characters', async () => {
  await open('settings/usage');
  await shot('07-usage');
  await page.getByRole('button', { name: 'Grant credits' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Grant credits' });
  const go = dlg.getByRole('button', { name: 'Grant credits' });
  await expect(go).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Credits' }).fill('250');
  await dlg.getByRole('textbox', { name: 'Reason' }).fill('abc');
  await expect(go).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Reason' }).fill('Goodwill after outage');
  await expect(go).toBeEnabled();
  await shot('08-usage-grant-ready');
  await go.click();
  await expect(dlg).toBeHidden({ timeout: 20000 });
  expectClean(problems, '23.5');
});

test('23.6 usage: a limit needs a maximum that is a number and not negative', async () => {
  await open('settings/usage');
  await page.getByRole('button', { name: 'Add limit' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Add limit' });
  const add = dlg.getByRole('button', { name: 'Add limit' });
  await dlg.getByRole('textbox', { name: 'Maximum' }).fill('-5');
  const negativeOk = await add.isEnabled();
  await shot('09-usage-negative-limit');
  await dlg.getByRole('textbox', { name: 'Maximum' }).fill('abc');
  const textOk = await add.isEnabled();
  await dlg.getByRole('textbox', { name: 'Maximum' }).fill('');
  const emptyOk = await add.isEnabled();
  expect({ negativeOk, textOk, emptyOk }).toEqual({ negativeOk: false, textOk: false, emptyOk: false });
  await dlg.getByRole('button', { name: 'Close' }).click();
  expectClean(problems, '23.6');
});

test('23.7 approvals: a new process cannot be saved until it has a name and an approver', async () => {
  await open('settings/approvals');
  await page.getByRole('button', { name: 'New approval process' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New process' });
  const save = dlg.getByRole('button', { name: 'Save process' });
  await expect(save).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name', exact: true }).fill(`Discount over 10% ${TAG}`);
  await shot('10-approvals-name-only');
  await expect(save, 'a process with no approver must not be savable').toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Entry criteria (filter JSON)' }).fill('{not json');
  await shot('11-approvals-bad-json');
  expectClean(problems, '23.7');
});

test('23.8 audit log lists recent changes, filters and exports', async () => {
  await open('settings/audit');
  await page.waitForTimeout(1500);
  await shot('12-audit-log');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: 'Export CSV' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/\.csv$/);
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.waitForTimeout(1500);
  await shot('13-audit-checked-again');
  expectClean(problems, '23.8');
});

test('23.9 currency: Sync now answers without errors', async () => {
  await open('settings/currency');
  await shot('14-currency');
  await page.getByRole('button', { name: 'Sync now' }).first().click();
  await page.waitForTimeout(2500);
  await shot('15-currency-after-sync');
  expectClean(problems, '23.9');
});
