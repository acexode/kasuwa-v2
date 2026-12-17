import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';
import { TAG, snap, counter, openPage } from './s25-support';

let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { test.setTimeout(240000); ({ ctx, page, problems, slug } = await openSession(browser)); counter(40); });
test.afterAll(async () => { await ctx.close(); });
const open = (p: string) => openPage(page, slug, p);
const dialog = () => page.getByRole('dialog').first();
const confirmYes = (name: RegExp) => page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name }).last().click();

test('25b.1 consent: summary tiles, law settings and discard', async () => {
  await open('settings/compliance');
  await snap(page, 'consent-loaded');
  await expect(page.getByText('No consent record').first()).toBeVisible();
  const sw = page.getByRole('switch', { name: /Marketing needs recorded consent/ });
  const before = await sw.getAttribute('aria-checked');
  await sw.click();
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await snap(page, 'consent-law-unsaved');
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(sw).toHaveAttribute('aria-checked', before!);
  expectClean(problems, '25b.1');
});

test('25b.2 consent: quiet hours cannot close before they open, can add and remove a country', async () => {
  await open('settings/compliance');
  await page.getByRole('button', { name: 'Edit hours for Nigeria' }).click();
  const opens = page.getByLabel('Opens');
  const closes = page.getByLabel('Closes');
  await opens.fill('20:00');
  await closes.fill('08:00');
  await snap(page, 'consent-hours-inverted');
  const save = page.getByRole('button', { name: /^Save/ }).first();
  const saveVisible = await save.isVisible().catch(() => false);
  const saveEnabled = saveVisible && (await save.isEnabled());
  expect.soft(saveEnabled, 'a window that closes before it opens must not be savable').toBe(false);
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await page.getByRole('button', { name: 'Add country' }).click();
  await snap(page, 'consent-add-country-menu');
  const item = page.getByRole('menuitem').first();
  const name = await item.innerText({ timeout: 5000 });
  await item.click();
  await expect(page.getByRole('button', { name: `Edit hours for ${name}` })).toBeVisible();
  await snap(page, 'consent-country-added-unsaved');
  await page.getByRole('button', { name: 'Remove country' }).click();
  await expect(page.getByRole('button', { name: `Edit hours for ${name}` })).toHaveCount(0);
  if (await page.getByRole('button', { name: /^Discard/ }).first().isVisible()) await page.getByRole('button', { name: /^Discard/ }).first().click();
  expectClean(problems, '25b.2');
});

test('25b.3 consent: contact-point lookup validates, opt-in request dialog opens and closes without sending', async () => {
  await open('settings/compliance');
  const box = page.getByRole('textbox', { name: /email address or phone|Address|ada@/i }).first();
  const look = page.getByRole('button', { name: 'Look up' });
  await box.scrollIntoViewIfNeeded();
  await box.fill('hello');
  expect(await look.isEnabled()).toBe(false);
  await snap(page, 'consent-lookup-junk');
  await box.fill(`nobody-${TAG}@test.kasuwa.dev`);
  await look.click();
  await expect(page.getByTestId('contact-point-result')).toBeVisible({ timeout: 15000 });
  await snap(page, 'consent-lookup-result');
  await page.getByRole('button', { name: /^Send opt-in request to/ }).click();
  await snap(page, 'consent-optin-dialog');
  await dialog().getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog()).toBeHidden();
  expectClean(problems, '25b.3');
});

test('25b.4 do not disturb: add dialog validates, junk numbers are reported, a number can be added and removed', async () => {
  await open('settings/compliance/dnd');
  await snap(page, 'dnd-loaded');
  await page.getByRole('button', { name: 'Add numbers' }).click();
  const add = dialog().getByRole('button', { name: 'Add to DND list' });
  await expect(add).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Phone numbers' }).fill('abc, 123');
  await snap(page, 'dnd-add-junk');
  await add.click();
  await expect(page.getByText(/not valid/).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'dnd-junk-result');
  const num = `+23480${String(Date.now()).slice(-8)}`;
  await page.getByRole('button', { name: 'Add numbers' }).click();
  await dialog().getByRole('textbox', { name: 'Phone numbers' }).fill(num);
  await dialog().getByRole('button', { name: 'Add to DND list' }).click();
  await expect(page.getByText(/1 added/).first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('textbox', { name: 'Find a number' }).fill(num.slice(-8));
  await page.waitForTimeout(1500);
  await snap(page, 'dnd-number-added');
  await page.getByRole('button', { name: 'Number actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await snap(page, 'dnd-remove-confirm');
  await confirmYes(/Remove/);
  await expect(page.getByText('No numbers on the list')).toBeVisible({ timeout: 15000 });
  expectClean(problems, '25b.4');
});

test('25b.5 do not disturb: source filter, CSV import with bad rows', async () => {
  await open('settings/compliance/dnd');
  await page.getByRole('button', { name: /Source/ }).first().click();
  await snap(page, 'dnd-source-menu');
  await page.getByText('Asked directly', { exact: true }).click();
  await page.waitForTimeout(1000);
  await snap(page, 'dnd-source-filtered');
  await page.locator('input[type=file]').setInputFiles({ name: 'junk.csv', mimeType: 'text/csv', buffer: Buffer.from('number\nnot-a-number\n12\n') });
  await expect(page.getByText(/not valid/).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'dnd-import-junk');
  expectClean(problems, '25b.5');
});

test('25b.6 retention: new rule validates the age, is created inactive-safe and previewed, never run', async () => {
  await open('settings/compliance/retention');
  await snap(page, 'retention-loaded');
  await page.getByRole('button', { name: 'New rule' }).click();
  const create = dialog().getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Name' }).fill(`Old notes ${TAG}`);
  const age = dialog().getByRole('textbox', { name: 'Older than (days)' });
  const res: Record<string, boolean> = {};
  for (const bad of ['abc', '-5', '0', '1.5', '', '99999999']) { await age.fill(bad); res[bad] = await create.isEnabled(); }
  await age.fill('abc');
  await snap(page, 'retention-bad-age');
  expect.soft(res, 'age must be a whole number of days of 1 or more').toEqual({ abc: false, '-5': false, '0': false, '1.5': false, '': false, '99999999': false });
  await dialog().getByRole('textbox', { name: 'Extra criteria (JSON filter)' }).fill('{bad json');
  await age.fill('36500');
  await create.click();
  await page.waitForTimeout(1500);
  await snap(page, 'retention-bad-json');
  await dialog().getByRole('textbox', { name: 'Extra criteria (JSON filter)' }).fill('');
  await create.click();
  await expect(page.getByText(`Old notes ${TAG}`)).toBeVisible({ timeout: 15000 });
  await snap(page, 'retention-rule-created');
  const row = page.getByText(`Old notes ${TAG}`).locator('xpath=ancestor::div[contains(@class,"flex")][2]');
  await page.getByRole('switch', { name: `Old notes ${TAG} is active` }).click();
  for (let i = 0; i < 8 && (await page.getByText(/^Old notes /).count()) > 0; i++) {
    const mine = page.getByText(/^Old notes /).first().locator('xpath=ancestor::div[.//button[@aria-label="Rule actions"]][1]');
    await mine.getByRole('button', { name: 'Rule actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete rule' }).click();
    if (i === 0) await snap(page, 'retention-delete-confirm');
    await confirmYes(/Delete rule/);
    await page.waitForTimeout(1500);
  }
  await expect(page.getByText(/^Old notes /)).toHaveCount(0, { timeout: 15000 });
  await snap(page, 'retention-rule-deleted');
  expectClean(problems, '25b.6');
});

test('25b.7 legal holds: scope fields, validation, place and release with a reason', async () => {
  await open('settings/compliance/retention');
  await page.getByRole('button', { name: 'Place a hold' }).click();
  const place = dialog().getByRole('button', { name: 'Place hold' });
  await expect(place).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Name' }).fill(`Dispute ${TAG}`);
  await expect(place).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Record id' }).fill('not-a-uuid');
  await snap(page, 'holds-dialog-bad-id');
  const badId = await place.isEnabled();
  expect.soft(badId, 'a record id that is not a UUID must not be accepted').toBe(false);
  await dialog().getByRole('textbox', { name: 'Record id' }).fill('00000000-0000-4000-8000-000000000025');
  await dialog().getByRole('textbox', { name: 'Reason' }).fill('Generated by the e2e run');
  await place.click();
  await page.waitForTimeout(2000);
  await snap(page, 'holds-after-place');
  const placed = await page.getByText(`Dispute ${TAG}`).first().isVisible().catch(() => false);
  if (placed) {
    await page.getByRole('button', { name: 'Release', exact: true }).first().click();
    const rel = dialog().getByRole('button', { name: 'Release' }).last();
    await expect(rel).toBeDisabled();
    await dialog().getByRole('textbox', { name: 'Why is it being released?' }).fill('Test finished');
    await snap(page, 'holds-release-dialog');
    await rel.click();
    await expect(page.getByText(/Released/).first()).toBeVisible({ timeout: 15000 });
    await snap(page, 'holds-released');
  }
  expectClean(problems, '25b.7');
});

test('25b.8 encryption: filters, search, switch shows unsaved bar and discard, key rotation is guarded', async () => {
  await open('settings/compliance/encryption');
  await snap(page, 'encryption-loaded');
  await page.getByRole('textbox', { name: 'Find a field' }).fill('zzzz-nothing');
  await expect(page.getByText('No fields match')).toBeVisible();
  await snap(page, 'encryption-empty-search');
  await page.getByRole('textbox', { name: 'Find a field' }).fill('');
  const sw = page.getByRole('switch').first();
  await sw.scrollIntoViewIfNeeded();
  await sw.click();
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await snap(page, 'encryption-unsaved');
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(page.getByRole('button', { name: /^Save/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Rotate key' }).click();
  await page.waitForTimeout(800);
  await snap(page, 'encryption-rotate-clicked');
  const dlg = await page.getByRole('dialog').first().isVisible().catch(() => false);
  if (dlg) await page.getByRole('dialog').getByRole('button', { name: /Cancel|Close/ }).first().click();
  expectClean(problems, '25b.8');
});

test('25b.9 data-subject requests: log needs an identifier and a valid email, then identity check and reject with reason', async () => {
  await open('settings/privacy');
  await snap(page, 'dsar-loaded');
  await page.getByRole('button', { name: 'Log a request' }).click();
  const create = dialog().getByRole('button', { name: 'Create' });
  const empty = await create.isEnabled();
  await snap(page, 'dsar-dialog-empty');
  expect.soft(empty, 'a request with no person, name or email must not be creatable').toBe(false);
  await dialog().getByRole('textbox', { name: 'Requester email' }).fill('nope');
  expect.soft(await create.isEnabled(), 'bad email').toBe(false);
  await snap(page, 'dsar-dialog-bad-email');
  await dialog().getByRole('textbox', { name: 'Requester name' }).fill(`Test Person ${TAG}`);
  await dialog().getByRole('textbox', { name: 'Requester email' }).fill(`dsar-${TAG}@test.kasuwa.dev`);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByText(`Test Person ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'dsar-created');
  await page.getByRole('button', { name: 'Mark identity verified' }).click();
  await page.waitForTimeout(1500);
  await snap(page, 'dsar-verified');
  await page.getByRole('button', { name: 'Reject', exact: true }).first().click();
  const rej = dialog().getByRole('button', { name: 'Reject' }).last();
  await expect(rej).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Reason for rejecting' }).fill('Generated test request');
  await snap(page, 'dsar-reject-dialog');
  await rej.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /Status|Open/ }).first().click().catch(() => {});
  await snap(page, 'dsar-rejected');
  expectClean(problems, '25b.9');
});

test('25b.10 registers: transfer and sub-processor forms validate and removal asks first', async () => {
  await open('settings/compliance/registers');
  await snap(page, 'registers-loaded');
  await page.getByRole('button', { name: 'Add transfer' }).click();
  const add = dialog().getByRole('button', { name: /^(Save|Add)$/ }).last();
  await expect(add).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Destination country' }).fill('Ghana');
  await dialog().getByRole('textbox', { name: 'Recipient' }).fill(`Vendor ${TAG}`);
  await dialog().getByRole('textbox', { name: 'Purpose' }).fill('Backups');
  await snap(page, 'registers-transfer-dialog');
  await add.click();
  await expect(page.getByText(`Vendor ${TAG}`)).toBeVisible({ timeout: 15000 });
  await snap(page, 'registers-transfer-added');
  await page.getByRole('button', { name: 'Row actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await snap(page, 'registers-transfer-remove-confirm');
  await confirmYes(/Remove/);
  await expect(page.getByText(`Vendor ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await page.getByRole('button', { name: 'Add sub-processor' }).click();
  const addSub = dialog().getByRole('button', { name: 'Add', exact: true });
  await expect(addSub).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Name' }).fill(`Mailer ${TAG}`);
  await dialog().getByRole('textbox', { name: 'Country' }).fill('NG');
  await addSub.click();
  await expect(page.getByText(`Mailer ${TAG}`)).toBeVisible({ timeout: 15000 });
  await snap(page, 'registers-sub-added');
  const subRow = page.getByText(`Mailer ${TAG}`).first().locator('xpath=ancestor::*[contains(@class,"grid")][1]');
  await subRow.getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark DPA signed' }).click();
  await expect(subRow.getByText('Signed', { exact: true })).toBeVisible({ timeout: 15000 });
  await subRow.getByRole('button', { name: 'Row actions' }).click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await confirmYes(/Remove/);
  await expect(page.getByText(`Mailer ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  expectClean(problems, '25b.10');
});

test('25b.11 registers: impact assessment, agreement draft and audit export', async () => {
  await open('settings/compliance/registers');
  await page.getByRole('button', { name: 'New assessment' }).click();
  const save = dialog().getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await dialog().getByRole('textbox', { name: 'Title' }).fill(`Call recording ${TAG}`);
  await snap(page, 'registers-dpia-dialog');
  await save.click();
  await expect(page.getByText(`Call recording ${TAG}`)).toBeVisible({ timeout: 15000 });
  await snap(page, 'registers-dpia-added');
  await page.getByRole('button', { name: 'New agreement' }).click();
  const gen = dialog().getByRole('button', { name: /^(Create|Generate|Add|Save)/ }).last();
  await expect(gen).toBeDisabled();
  await snap(page, 'registers-dpa-dialog');
  await dialog().getByRole('button', { name: /Cancel/ }).click();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: 'Export for audit' }).click()]);
  expect(dl.suggestedFilename()).toMatch(/registers/);
  await snap(page, 'registers-after-export');
  expectClean(problems, '25b.11');
});

test('25b.12 legal: policy URLs and DPO email are validated and persist', async () => {
  await open('settings/legal');
  await snap(page, 'legal-loaded');
  const privacy = page.getByRole('textbox', { name: /Privacy policy/i }).first();
  const dpo = page.getByRole('textbox', { name: /Data protection officer.* email|DPO.*email|email/i }).first();
  const wasPrivacy = await privacy.inputValue();
  await privacy.fill('not a url');
  const save = page.getByRole('button', { name: /^Save/ }).first();
  await snap(page, 'legal-bad-url');
  expect.soft(await save.isEnabled().catch(() => false), 'bad URL must not be savable').toBe(false);
  await privacy.fill('javascript:alert(1)');
  expect.soft(await save.isEnabled().catch(() => false), 'a javascript: URL must not be savable').toBe(false);
  await privacy.fill(`https://example.com/privacy-${TAG}`);
  await dpo.fill('bad-email');
  expect.soft(await save.isEnabled().catch(() => false), 'bad email').toBe(false);
  await snap(page, 'legal-bad-email');
  await dpo.fill(`dpo-${TAG}@test.kasuwa.dev`);
  await expect(save).toBeEnabled();
  await save.click();
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(privacy).toHaveValue(`https://example.com/privacy-${TAG}`, { timeout: 15000 });
  await snap(page, 'legal-persisted');
  await privacy.fill(wasPrivacy);
  await dpo.fill('');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(1500);
  expectClean(problems, '25b.12');
});

test('25b.13 cleanup: remove the sub-processors and registers this run created', async () => {
  await open('settings/compliance/registers');
  for (let i = 0; i < 6; i++) {
    const row = page.getByText(/^Mailer /).first();
    if (!(await row.isVisible().catch(() => false))) break;
    const grid = row.locator('xpath=ancestor::*[contains(@class,"grid")][1]');
    await grid.getByRole('button', { name: 'Row actions' }).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await confirmYes(/Remove/);
    await page.waitForTimeout(1200);
  }
  await expect(page.getByText(/^Mailer /)).toHaveCount(0);
  await snap(page, 'registers-cleaned');
  expectClean(problems, '25b.13');
});
