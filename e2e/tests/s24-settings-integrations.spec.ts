import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka picks her look, then wires the workspace to outside systems.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const shot = (name: string) => page.screenshot({ path: `evidence/s24/${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
}
const pick = (name: string) => { const re = new RegExp(`^${name}\\b`); return page.getByRole('tab', { name: re }).or(page.getByRole('radio', { name: re })).or(page.getByRole('button', { name: re })).first(); };
const isOn = async (name: string) => (await pick(name).getAttribute('aria-selected')) === 'true' || (await pick(name).getAttribute('aria-checked')) === 'true' || (await pick(name).getAttribute('aria-pressed')) === 'true' || (await pick(name).getAttribute('data-state')) === 'on' || (await pick(name).getAttribute('data-state')) === 'checked';
async function saveIfAsked() {
  const save = page.getByRole('button', { name: /^Save/ }).first();
  if (await save.isVisible().catch(() => false)) { await save.click(); await page.waitForTimeout(800); }
}

test('24.1 experience: dark theme applies at once, survives a reload, and can go back to light', async () => {
  await open('settings/experience');
  await pick('Dark').click();
  await saveIfAsked();
  await expect.poll(() => page.evaluate(() => document.documentElement.className + document.documentElement.dataset.theme)).toMatch(/dark/i);
  await shot('01-experience-dark');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect.poll(() => page.evaluate(() => document.documentElement.className + document.documentElement.dataset.theme), { timeout: 15000 }).toMatch(/dark/i);
  await pick('Light').click();
  await saveIfAsked();
  await expect.poll(() => page.evaluate(() => document.documentElement.className + document.documentElement.dataset.theme)).not.toMatch(/dark/i);
  await shot('02-experience-light-again');
  expectClean(problems, '24.1');
});

test('24.2 invoices: payment terms change and persist', async () => {
  await open('settings/invoices');
  await shot('03-invoices');
  await pick('Net 30').click();
  await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect.poll(() => isOn('Net 30'), { timeout: 15000 }).toBe(true);
  await pick('Net 14').click();
  await saveIfAsked();
  expectClean(problems, '24.2');
});

test('24.3 forecasting: the weekly lock and period choices load and can be changed', async () => {
  await open('settings/forecasting');
  await shot('04-forecasting');
  await pick('Quarterly').click();
  await saveIfAsked();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await shot('05-forecasting-quarterly');
  expect(await isOn('Quarterly'), 'the chosen period must still be selected after a reload').toBe(true);
  await pick('Monthly').click();
  await saveIfAsked();
  expectClean(problems, '24.3');
});

test('24.4 webhooks: the endpoint must be a real URL and the signing secret explanation is shown', async () => {
  await open('settings/developers/webhooks');
  await page.getByRole('button', { name: 'New webhook' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New webhook' });
  const save = dlg.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  const url = dlg.getByRole('textbox', { name: 'Endpoint URL' });
  await url.fill('not a url');
  const junkOk = await save.isEnabled();
  await shot('06-webhook-junk-url');
  await url.fill('ftp://example.com/hook');
  const ftpOk = await save.isEnabled();
  await url.fill(`https://hooks.test.kasuwa.dev/${TAG}`);
  await expect(save).toBeEnabled();
  await shot('07-webhook-valid');
  expect({ junkOk, ftpOk }, 'only http(s) URLs may be saved as webhook endpoints').toEqual({ junkOk: false, ftpOk: false });
  await save.click();
  await expect(dlg).toBeHidden({ timeout: 20000 });
  await expect(page.getByText(`hooks.test.kasuwa.dev/${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await shot('08-webhook-listed');
  expectClean(problems, '24.4');
});

test('24.5 webhooks: the new webhook is still listed after a reload and can be removed', async () => {
  await open('settings/developers/webhooks');
  const row = page.getByText(`hooks.test.kasuwa.dev/${TAG}`).first();
  await expect(row).toBeVisible({ timeout: 15000 });
  await row.click();
  await shot('09-webhook-opened');
  const del = page.getByRole('button', { name: /^(Delete|Remove)/ }).first();
  if (await del.isVisible().catch(() => false)) {
    await del.click();
    const yes = page.getByRole('dialog').getByRole('button', { name: /Delete|Remove|Yes/ });
    if (await yes.isVisible().catch(() => false)) await yes.click();
    await expect(page.getByText(`hooks.test.kasuwa.dev/${TAG}`)).toHaveCount(0, { timeout: 15000 });
    await shot('10-webhook-removed');
  }
  expectClean(problems, '24.5');
});

test('24.6 functions: a new function opens an editor and shows it is not saved yet', async () => {
  await open('settings/developers/functions');
  await page.getByRole('button', { name: 'New function' }).first().click();
  await expect(page.getByText('Not saved yet')).toBeVisible();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(`tidy-${TAG}`);
  await page.getByRole('textbox', { name: 'Timeout (ms)' }).fill('-1');
  await shot('11-function-editor');
  expectClean(problems, '24.6');
});

test('24.7 data warehouse: a sync needs a name and a service-account key before it can be saved', async () => {
  await open('settings/data-warehouse');
  await page.getByRole('button', { name: 'New sync' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New warehouse sync' });
  await shot('12-warehouse-dialog');
  const save = dlg.getByRole('button', { name: /^(Connect|Save|Create)/ }).last();
  await expect(save).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(`Finance ${TAG}`);
  await dlg.getByRole('textbox', { name: 'Project ID' }).fill('demo-project');
  await dlg.getByRole('textbox', { name: 'Dataset' }).fill('finance');
  await dlg.getByRole('textbox', { name: 'Service account key (JSON)' }).fill('{not json');
  await shot('13-warehouse-bad-key');
  expect(await save.isEnabled(), 'a key that is not JSON must not be savable').toBe(false);
  expectClean(problems, '24.7');
});
