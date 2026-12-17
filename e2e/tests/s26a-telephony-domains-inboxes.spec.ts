import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: the admin wires telephony, email domains and a shared inbox, trying junk input on the way.
test.describe.configure({ mode: 'default' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = (process.env.S26A_TAG ??= Date.now().toString(36));
let n = 0;
const shot = (name: string) => page.screenshot({ path: `evidence/s26/${String(++n).padStart(2, '0')}-${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' }).catch(async () => { await page.waitForTimeout(1500); await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' }); });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1000 }).catch(() => {});
}
const bad = () => problems.badResponses.splice(0);

test('26.1 telephony: page, new connection sheet, junk URL is not accepted', async () => {
  await open('settings/telephony');
  await shot('telephony-page');
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dlg = page.getByRole('dialog').last();
  await expect(dlg).toBeVisible();
  await shot('telephony-new-sheet');
  const create = dlg.getByRole('button', { name: 'Create connection' });
  await expect(create).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 phone ${TAG}`);
  await expect(create).toBeEnabled();
  await dlg.getByLabel('Name', { exact: true }).fill('x'.repeat(400));
  await shot('telephony-long-name');
  const longLen = (await dlg.getByLabel('Name', { exact: true }).inputValue()).length;
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 phone ${TAG}`);
  const base = dlg.getByLabel('Platform API address');
  await base.fill('not a url');
  await shot('telephony-junk-url');
  const junkEnabled = await create.isEnabled();
  expect.soft(junkEnabled, 'a base URL that is not a URL must disable Create').toBe(false);
  expect.soft(longLen, 'name must be capped').toBeLessThanOrEqual(120);
  expectClean(problems, '26.1');
});

test('26.2 telephony: create a fake connection, secret shown once, settings sheet, recording policy', async () => {
  await open('settings/telephony');
  await page.getByRole('button', { name: 'New connection' }).first().click();
  const dlg = page.getByRole('dialog').last();
  await dlg.getByRole('combobox').first().click();
  await shot('telephony-provider-options');
  await page.getByRole('option', { name: /Test driver/ }).first().click();
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 phone ${TAG}`);
  await dlg.getByRole('button', { name: 'Create connection' }).click();
  await expect(page.getByTestId('webhook-secret')).toBeVisible({ timeout: 20000 });
  await shot('telephony-secret-once');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(`S26 phone ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await shot('telephony-listed');
  expect(bad(), 'create must not return 4xx').toEqual([]);
});

test('26.3 telephony: edit, rename blank blocked, rotate secret, recording policy persists, delete via confirm', async () => {
  await open('settings/telephony');
  const card = page.locator('div', { hasText: `S26 phone ${TAG}` }).filter({ has: page.getByRole('button', { name: 'Settings' }) }).last();
  await card.getByRole('button', { name: 'Settings' }).click();
  const dlg = page.getByRole('dialog').last();
  await dlg.getByLabel('Name', { exact: true }).fill('   ');
  await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 phone ${TAG} b`);
  await shot('telephony-edit-sheet');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`S26 phone ${TAG} b`).first()).toBeVisible({ timeout: 15000 });
  await page.locator('[data-state=open]').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  await card.getByRole('button', { name: 'Settings' }).click();
  await dlg.getByRole('button', { name: /Rotate/ }).waitFor();
  await dlg.getByRole('button', { name: /Rotate/ }).click();
  await expect(page.getByTestId('webhook-secret')).toBeVisible({ timeout: 15000 });
  await page.getByRole('dialog').last().getByRole('button', { name: 'Done' }).click();
  // recording policy
  await page.getByRole('tab', { name: /^180/ }).click();
  await expect(page.getByText('Unsaved changes').first()).toBeVisible();
  await shot('telephony-unsaved-bar');
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);
  await page.getByRole('tab', { name: /^90/ }).click();
  const save90 = page.getByRole('button', { name: /^Save/ }).first();
  if (await save90.isVisible().catch(() => false)) {
    await save90.click();
    await expect(page.getByText('Unsaved changes')).toHaveCount(0, { timeout: 15000 });
  }
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1200);
  await shot('telephony-after-reload');
  const sel = page.getByRole('tab', { name: /^90/ });
  expect(await sel.getAttribute('aria-selected')).toBe('true');
  await page.getByRole('tab', { name: /^365/ }).click();
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0, { timeout: 15000 });
  expect(bad()).toEqual([]);
  expectClean(problems, '26.3');
});

test('26.4 telephony: removing connections goes through the in-app confirm', async () => {
  await open('settings/telephony');
  const names = page.getByText(/^S26 phone /);
  let guard = 0;
  while ((await names.count()) > 0 && guard++ < 8) {
    const row = names.first();
    const card = page.locator('section, div').filter({ has: row }).filter({ has: page.getByRole('button', { name: 'Connection actions' }) }).last();
    await card.getByRole('button', { name: 'Connection actions' }).click();
    await page.getByRole('menuitem', { name: /Delete|Remove/ }).click();
    if (guard === 1) await shot('telephony-delete-confirm');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.waitForTimeout(1500);
  }
  await expect(names).toHaveCount(0, { timeout: 15000 });
  await shot('telephony-deleted');
  expectClean(problems, '26.4');
});

test('26.5 sending domains: bad domains, duplicate, DNS records, remove', async () => {
  await open('settings/sending-domains');
  await shot('domains-empty');
  const input = page.getByRole('textbox', { name: 'Domain' });
  const add = page.getByRole('button', { name: 'Add domain' });
  await expect(add).toBeDisabled();
  const results: Record<string, boolean> = {};
  for (const junk of ['not a domain', 'http://foo.com', 'foo', '-bad-.com', 'a@b.com', 'x'.repeat(300) + '.com', 'under_score.com']) {
    await input.fill(junk);
    results[junk.slice(0, 20)] = await add.isEnabled();
  }
  await shot('domains-junk');
  
  expect.soft(results, 'junk domains must not be addable').toEqual(Object.fromEntries(Object.keys(results).map((k) => [k, false])));
  await input.fill(`${TAG}.test.kasuwa.dev`);
  await add.click();
  await expect(page.getByText(`${TAG}.test.kasuwa.dev`).first()).toBeVisible({ timeout: 20000 });
  await expect(input).toHaveValue('');
  await shot('domains-added-records');
  await input.fill(`${TAG}.test.kasuwa.dev`);
  await expect(add).toBeDisabled();
  await expect(page.getByRole('alert').filter({ hasText: /already added/ })).toBeVisible();
  await shot('domains-duplicate');
  await input.fill('');
  await page.getByRole('button', { name: 'Check now' }).first().click();
  await page.waitForTimeout(1500);
  await shot('domains-check-now');
});

test('26.6 sending domains: remove with confirm (cancel first), until none are left', async () => {
  await open('settings/sending-domains');
  await page.getByRole('button', { name: 'Domain actions' }).first().click();
  await page.getByRole('menuitem', { name: /Remove/ }).click();
  await shot('domains-remove-confirm');
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await expect(page.getByText(`${TAG}.test.kasuwa.dev`).first()).toBeVisible();
  let guard = 0;
  while ((await page.getByRole('button', { name: 'Domain actions' }).count()) > 0 && guard++ < 8) {
    await page.getByRole('button', { name: 'Domain actions' }).first().click();
    await page.getByRole('menuitem', { name: /Remove/ }).click();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.waitForTimeout(1500);
  }
  await expect(page.getByRole('button', { name: 'Domain actions' })).toHaveCount(0);
  await shot('domains-removed');
  bad();
});

test('26.7 sending domains: topics tab and sending settings tab', async () => {
  await open('settings/sending-domains/topics');
  await shot('topics-page');
  await open('settings/sending-domains/settings');
  await shot('sending-settings-page');
  const inputs = page.locator('main input');
  const count = await inputs.count();
  for (let i = 0; i < count; i++) {
    const el = inputs.nth(i);
    if ((await el.getAttribute('type')) === 'email') { await el.fill('not-an-email'); }
  }
  await shot('sending-settings-junk');
  const save = page.getByRole('button', { name: /^Save/ }).first();
  if (await save.isVisible().catch(() => false)) expect.soft(await save.isEnabled(), 'invalid email must not be savable').toBe(false);
  // leave no dirty form behind: the unsaved-changes guard would block the next navigation
  await page.getByRole('button', { name: /^Discard/ }).first().click().catch(() => {});
  expectClean(problems, '26.7');
});

test('26.8 shared inboxes: validation, create, listed, copy, open, reload', async () => {
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForTimeout(3000);
  await open('settings/shared-inboxes');
  await shot('inboxes-page');
  await page.getByRole('button', { name: 'New shared inbox' }).first().click();
  const dlg = page.getByRole('dialog').last();
  const create = dlg.getByRole('button', { name: 'Create inbox' });
  await expect(create).toBeDisabled();
  const addr = dlg.getByRole('textbox').first();
  for (const j of ['sales', 'sales@', 'a b@c.com']) { await addr.fill(j); expect(await create.isEnabled(), j).toBe(false); }
  await shot('inboxes-sheet-junk');
  await addr.fill(`s26-${TAG}@test.kasuwa.dev`);
  await dlg.getByRole('textbox').nth(1).fill(`S26 inbox ${TAG}`);
  await shot('inboxes-sheet-valid');
  await create.click();
  await expect(page.getByText(`S26 inbox ${TAG}`).first()).toBeVisible({ timeout: 20000 });
  await shot('inboxes-listed');
  // duplicate address
  await page.getByRole('button', { name: 'New shared inbox' }).first().click();
  const d2 = page.getByRole('dialog').last();
  await d2.getByRole('textbox').first().fill(`s26-${TAG}@test.kasuwa.dev`);
  await d2.getByRole('button', { name: 'Create inbox' }).click();
  await page.waitForTimeout(1500);
  await shot('inboxes-duplicate');
  const dupErr = bad();
  expect.soft(dupErr.filter((x) => x.startsWith('5')), 'duplicate must not 500').toEqual([]);
  await d2.getByRole('button', { name: 'Cancel' }).click().catch(() => {});
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByText(`S26 inbox ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Open' }).first().click();
  await shot('inboxes-opened-empty');
});
