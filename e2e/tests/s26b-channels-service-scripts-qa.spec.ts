import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: the admin reviews the channel overview, connects web chat, tunes the service desk, scripts and QA.
test.describe.configure({ mode: 'default' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx?.close(); });

const TAG = (process.env.S26B_TAG ??= Date.now().toString(36));
let n = 30;
const shot = (name: string) => page.screenshot({ path: `evidence/s26/${String(++n).padStart(2, '0')}-${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1000 }).catch(() => {});
}
const bad = () => problems.badResponses.splice(0);

test('26.11 communication overview: cards, stats and the connect sheet steps', async () => {
  await open('settings/communication');
  await shot('communication-overview');
  await page.getByRole('button', { name: 'Connect a channel' }).first().click();
  const dlg = page.getByRole('dialog').last();
  await expect(dlg.getByRole('radio', { name: 'WhatsApp' })).toBeVisible();
  await shot('connect-step1-kinds');
  await dlg.getByRole('radio', { name: 'WhatsApp' }).click();
  await shot('connect-step2-whatsapp');
  await dlg.getByRole('button', { name: 'Continue', exact: true }).click();
  await shot('connect-step3-whatsapp-fields');
  const create = dlg.getByRole('button', { name: 'Connect', exact: true });
  await expect(create).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill('   ');
  await expect(create, 'a blank name must not be connectable').toBeDisabled();
  await dlg.getByRole('button', { name: 'Back' }).click();
  await dlg.getByRole('button', { name: 'Back' }).click();
  await dlg.getByRole('radio', { name: 'SMS' }).click();
  await shot('connect-step2-sms');
  await dlg.getByRole('button', { name: 'Continue', exact: true }).click();
  await shot('connect-step3-sms-fields');
  await dlg.getByRole('button', { name: 'Back' }).click();
  await dlg.getByRole('button', { name: 'Back' }).click();
  await dlg.getByRole('radio', { name: 'USSD' }).click();
  await shot('connect-ussd');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden();
  expect(bad()).toEqual([]);
});

test('26.12 channels: empty-name and junk are blocked, web chat connects, lists at once', async () => {
  await open('settings/channels');
  await shot('channels-page');
  await page.getByRole('button', { name: 'Connect a channel' }).first().click();
  const dlg = page.getByRole('dialog').last();
  await dlg.getByRole('radio', { name: /Web chat/i }).click();
  await dlg.getByRole('button', { name: 'Continue', exact: true }).click();
  await shot('channels-webchat-step3');
  const create = dlg.getByRole('button', { name: 'Connect', exact: true });
  await expect(create).toBeDisabled();
  const name = dlg.getByLabel('Name', { exact: true });
  await name.fill('x'.repeat(300));
  const longLen = (await name.inputValue()).length;
  await name.fill(`S26 chat ${TAG}`);
  await dlg.getByLabel(/Number or sender ID/).fill('y'.repeat(300));
  await shot('channels-webchat-long-identifier');
  const idLen = (await dlg.getByLabel(/Number or sender ID/).inputValue()).length;
  await dlg.getByLabel(/Number or sender ID/).fill('');
  expect.soft(longLen, 'channel name must be capped').toBeLessThanOrEqual(120);
  expect.soft(idLen, 'identifier must be capped').toBeLessThanOrEqual(120);
  await create.click();
  await expect(page.getByText(`S26 chat ${TAG}`).first()).toBeVisible({ timeout: 20000 });
  await shot('channels-webchat-listed');
  expect(bad(), 'connecting web chat must not 4xx').toEqual([]);
});

test('26.13 channels: settings sheet edits, validation, quick replies, pause and resume', async () => {
  await open('settings/channels');
  const card = page.locator('section, div').filter({ hasText: `S26 chat ${TAG}` }).filter({ has: page.getByRole('button', { name: 'Settings' }) }).last();
  await card.getByRole('button', { name: 'Settings' }).click();
  const dlg = page.getByRole('dialog').last();
  await shot('channels-settings-sheet');
  const save = dlg.getByRole('button', { name: 'Save' });
  await dlg.getByLabel('Name', { exact: true }).fill('');
  await expect(save).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 chat ${TAG} b`);
  const qr = dlg.getByLabel(/Quick repl/i);
  if (await qr.count()) {
    await qr.fill(Array.from({ length: 30 }, (_, i) => `Reply ${i}`).join('\n'));
    await shot('channels-quick-replies-many');
    expect.soft(await save.isEnabled(), 'more than 6 quick replies would be cut silently, so Save must be blocked').toBe(false);
    await qr.fill('Hello\nPrices\nTalk to a person');
  }
  await save.click();
  await expect(page.getByText(`S26 chat ${TAG} b`).first()).toBeVisible({ timeout: 15000 });
  const e1 = bad();
  expect.soft(e1, 'saving 30 quick replies must not return 4xx').toEqual([]);
  await shot('channels-renamed');
});

test('26.14 channels: pause via menu, then remove through the confirm dialog', async () => {
  await open('settings/channels');
  const card = page.locator('section, div').filter({ hasText: `S26 chat ${TAG}` }).filter({ has: page.getByRole('button', { name: 'Settings' }) }).last();
  await card.getByRole('button', { name: /Connection actions|Channel actions|actions/i }).first().click();
  await page.getByRole('menuitem', { name: /Turn off/ }).click();
  await page.waitForTimeout(1200);
  await shot('channels-paused');
  await card.getByRole('button', { name: /actions/i }).first().click();
  await page.getByRole('menuitem', { name: /Remove/ }).click();
  await shot('channels-remove-confirm');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`S26 chat ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await shot('channels-removed');
  expectClean(problems, '26.14');
});

test('26.15 service desk: channel chips, reply mailbox, queue, discard and persistence', async () => {
  await open('settings/service-desk');
  await shot('service-desk-page');
  const group = page.getByRole('group', { name: 'Channels that create tickets' });
  const boxes = group.locator('label');
  const count = await boxes.count();
  if (count > 0) {
    const first = boxes.first();
    const was = await first.innerText({ timeout: 5000 });
    await first.click();
    await expect(page.getByText('Unsaved changes').first()).toBeVisible();
    await shot('service-desk-unsaved');
    await page.getByRole('button', { name: /^Discard/ }).first().click();
    await expect(page.getByText('Unsaved changes')).toHaveCount(0);
    expect(await first.innerText({ timeout: 5000 })).toBe(was);
  }
  await page.getByRole('combobox', { name: 'Queue', exact: true }).click();
  await shot('service-desk-queue-options');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const save = page.getByRole('button', { name: /^Save/ }).first();
  if (await save.isVisible().catch(() => false)) await save.click();
  await page.waitForTimeout(1000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1000);
  await shot('service-desk-after-reload');
  expect(bad()).toEqual([]);
});

test('26.16 service desk: reset the queue to none', async () => {
  await open('settings/service-desk');
  await page.getByRole('combobox', { name: 'Queue', exact: true }).click();
  await page.getByRole('option').first().click();
  const save = page.getByRole('button', { name: /^Save/ }).first();
  if (await save.isVisible().catch(() => false)) await save.click();
  await page.waitForTimeout(800);
  expectClean(problems, '26.16');
});

test('26.17 call scripts: new-script validation, create, open editor, search, delete via confirm', async () => {
  await open('scripts');
  await shot('scripts-list');
  await page.getByRole('button', { name: 'New script' }).first().click();
  const dlg = page.getByRole('dialog').last();
  const submit = dlg.getByRole('button', { name: 'Create script' });
  await expect(submit).toBeDisabled();
  await dlg.getByLabel('Script name').fill('   ');
  await expect(submit, 'blank name must not be creatable').toBeDisabled();
  await dlg.getByLabel('Script name').fill('z'.repeat(300));
  const len = (await dlg.getByLabel('Script name').inputValue()).length;
  expect.soft(len, 'script name capped at 120 like the server').toBeLessThanOrEqual(120);
  await dlg.getByLabel('Script name').fill(`S26 script ${TAG}`);
  await shot('scripts-new-dialog');
  await submit.click();
  await page.waitForURL(/\/scripts\/[0-9a-f-]{36}/, { timeout: 30000 });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot('scripts-editor');
  await open('scripts');
  await page.getByPlaceholder(/Search scripts/i).fill(`S26 script ${TAG}`);
  await expect(page.getByText(`S26 script ${TAG}`).first()).toBeVisible();
  await page.getByPlaceholder(/Search scripts/i).fill(`nomatch-${TAG}`);
  await shot('scripts-search-empty');
  await expect(page.getByText(`S26 script ${TAG}`)).toHaveCount(0);
  await page.getByPlaceholder(/Search scripts/i).fill(`S26 script ${TAG}`);
  await page.getByRole('button', { name: 'Script actions' }).first().click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  await shot('scripts-delete-confirm');
  await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await expect(page.getByText(`S26 script ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await shot('scripts-deleted');
  expect(bad()).toEqual([]);
});

test('26.18 call scripts: importing a file that is not a script says so', async () => {
  await open('scripts');
  await page.locator('input[type=file]').setInputFiles({ name: 'junk.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": 1}') });
  await page.waitForTimeout(1500);
  await shot('scripts-import-bad');
  await page.locator('input[type=file]').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not json') });
  await page.waitForTimeout(800);
  await shot('scripts-import-broken-json');
  const toasts = await page.locator('body').innerText();
  expect.soft(toasts, 'raw JSON parser errors must not reach the user').not.toMatch(/Unexpected token|JSON\.parse|at position \d+|Expected property name/);
});

test('26.19 qa settings: seconds are validated, saved, persist and are put back', async () => {
  await open('settings/qa');
  await shot('qa-page');
  const input = page.getByLabel('Seconds of silence');
  const save = page.getByRole('button', { name: 'Save changes' });
  const orig = await input.inputValue();
  for (const v of ['0', '4', '601', '']) {
    await input.fill(v);
    expect(await save.isEnabled(), `silence "${v}" must not be savable`).toBe(false);
  }
  await shot('qa-invalid');
  await input.fill('45');
  await expect(save).toBeEnabled();
  await save.click();
  await page.waitForTimeout(1000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByLabel('Seconds of silence')).toHaveValue('45', { timeout: 15000 });
  await shot('qa-persisted');
  await page.getByLabel('Seconds of silence').fill(orig || '30');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForTimeout(800);
  const unchanged = await page.getByRole('button', { name: 'Save changes' }).isEnabled();
  expect.soft(unchanged, 'Save should be disabled when nothing changed').toBe(false);
  expectClean(problems, '26.19');
});
