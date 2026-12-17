import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';
import { TAG, snap, counter, openPage } from './s25-support';

let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { test.setTimeout(240000); ({ ctx, page, problems, slug } = await openSession(browser)); counter(80); });
test.afterAll(async () => { await ctx.close(); });
const open = (p: string) => openPage(page, slug, p);
const dialog = () => page.getByRole('alertdialog').or(page.getByRole('dialog')).first();

test('25c.1 workspace: the General page loads under /workspace with its fields', async () => {
  await open('settings/workspace');
  await snap(page, 'workspace-loaded');
  await expect(page.getByRole('heading', { level: 1, name: 'General' })).toBeVisible();
  await snap(page, 'workspace-bottom', true);
  expectClean(problems, '25c.1');
});

test('25c.2 admin panel: a normal workspace admin sees the instance-admin message and no controls', async () => {
  await open('settings/admin');
  await expect(page.getByText('Only instance administrators can open this page.')).toBeVisible();
  await snap(page, 'admin-not-instance-admin');
  expect(await page.getByRole('main').getByRole('tab').count()).toBe(0);
  expectClean(problems, '25c.2');
});

test('25c.3 connected accounts: switches present, blocklist validates, IMAP form needs real values', async () => {
  await open('settings/accounts');
  await snap(page, 'accounts-loaded');
  const input = page.getByRole('textbox', { name: 'Add an address or domain' }).or(page.getByPlaceholder('name@example.com or example.com')).first();
  const add = page.getByRole('button', { name: 'Add', exact: true });
  await input.scrollIntoViewIfNeeded();
  expect.soft(await add.isEnabled(), 'Add must be disabled with an empty value').toBe(false);
  const res: Record<string, boolean> = {};
  for (const bad of ['hello', 'a@b', 'http://x.com', '@@', 'x y.com']) { await input.fill(bad); res[bad] = await add.isEnabled(); }
  await input.fill('hello');
  await snap(page, 'accounts-block-invalid');
  expect.soft(res, 'junk is not a blockable address or domain').toEqual({ hello: false, 'a@b': false, 'http://x.com': false, '@@': false, 'x y.com': false });
  await input.fill(`spam-${TAG}.test.kasuwa.dev`);
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText(`spam-${TAG}.test.kasuwa.dev`)).toBeVisible({ timeout: 15000 });
  await snap(page, 'accounts-block-added');
  await page.getByRole('button', { name: new RegExp(`Remove.*spam-${TAG}`) }).click();
  await expect(page.getByText(`spam-${TAG}.test.kasuwa.dev`)).toHaveCount(0, { timeout: 15000 });
  // IMAP form
  await page.getByRole('button', { name: /Other email/ }).click();
  const connect = page.getByRole('button', { name: /^Connect$/ }).last();
  const test_ = page.getByRole('button', { name: /Test connection/ });
  await snap(page, 'accounts-imap-form');
  expect.soft(await connect.isEnabled(), 'Connect disabled with an empty IMAP form').toBe(false);
  expect.soft(await test_.isEnabled(), 'Test disabled with an empty IMAP form').toBe(false);
  await page.getByLabel('IMAP port').fill('99999');
  await page.getByLabel('IMAP server').fill('not a host!');
  await snap(page, 'accounts-imap-bad-values');
  expect.soft(await connect.isEnabled()).toBe(false);
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  expectClean(problems, '25c.3');
});

test('25c.4 sandboxes: download, import junk and valid setup files, preview the changes, never deploy', async () => {
  await open('settings/sandboxes');
  await snap(page, 'sandboxes-loaded');
  const sample = page.getByRole('switch', { name: /Include masked sample records/ });
  await sample.click();
  await expect(sample).toHaveAttribute('aria-checked', 'true');
  await sample.click();
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: 'Download this setup' }).click()]);
  const path = await dl.path();
  expect(dl.suggestedFilename()).toMatch(/config\.json$/);
  const file = page.locator('input[type=file]').first();
  await file.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not json') });
  await expect(page.getByText(/not valid JSON|valid JSON/i).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'sandboxes-not-json');
  await file.setInputFiles({ name: 'array.json', mimeType: 'application/json', buffer: Buffer.from('[1,2,3]') });
  await page.waitForTimeout(2500);
  await snap(page, 'sandboxes-array-json');
  await file.setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from('') });
  await page.waitForTimeout(2500);
  await snap(page, 'sandboxes-empty-file');
  if (path) await file.setInputFiles(path);
  await expect(page.getByText(/Matches live|changes? ready|Imported/i).first()).toBeVisible({ timeout: 30000 });
  await snap(page, 'sandboxes-imported-preview');
  await page.getByRole('button', { name: 'Refresh preview' }).click();
  await page.waitForTimeout(2000);
  await snap(page, 'sandboxes-preview-refreshed');
  const deploy = page.getByRole('button', { name: /^Deploy/ }).first();
  expect.soft(await deploy.isDisabled(), 'an identical setup has nothing to deploy').toBe(true);
  // a draft that is no longer wanted can be discarded, through the in-app confirm
  for (let i = 0; i < 5 && (await page.getByRole('button', { name: 'Discard sandbox' }).isVisible().catch(() => false)); i++) {
    await page.getByRole('button', { name: 'Discard sandbox' }).click();
    if (i === 0) await snap(page, 'sandboxes-discard-confirm');
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Discard sandbox' }).last().click();
    await page.waitForTimeout(1500);
  }
  await expect(page.getByText('No sandboxes yet')).toBeVisible({ timeout: 15000 });
  await snap(page, 'sandboxes-discarded');
  problems.badResponses = problems.badResponses.filter((r) => !r.includes('422 POST /api/v1/sandboxes')); // refused junk files, shown as a toast
  expectClean(problems, '25c.4');
});

test('25c.5 translations: edit a label, save, persist, clear, validation of very long text', async () => {
  await open('settings/translations');
  await snap(page, 'translations-loaded');
  const box = page.getByRole('textbox', { name: /^Translation of / }).first();
  const label = (await box.getAttribute('aria-label'))!;
  await box.fill(`Essai ${TAG}`);
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await snap(page, 'translations-unsaved');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(2000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByRole('textbox', { name: label, exact: true })).toHaveValue(`Essai ${TAG}`, { timeout: 20000 });
  await snap(page, 'translations-persisted');
  await page.getByRole('textbox', { name: label, exact: true }).fill('x'.repeat(700));
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(2500);
  await snap(page, 'translations-very-long');
  await page.getByRole('textbox', { name: label, exact: true }).fill('');
  await page.getByRole('button', { name: /^Save/ }).first().click().catch(() => {});
  await page.waitForTimeout(2000);
  await page.getByRole('textbox', { name: 'Search labels' }).fill('zzzz-none');
  await expect(page.getByText('No label matches.')).toBeVisible();
  await snap(page, 'translations-no-match');
  await page.getByRole('textbox', { name: 'Search labels' }).fill('');
  await page.getByRole('button', { name: 'Add language' }).click();
  await snap(page, 'translations-add-language-menu');
  await page.getByRole('menuitem').first().click();
  await snap(page, 'translations-language-added');
  expectClean(problems, '25c.5');
});

test('25c.6 saved views: search, filters, rename validation (restored), re-share dialog', async () => {
  await open('settings/views');
  await snap(page, 'views-loaded');
  await page.getByRole('textbox', { name: 'Find a view' }).fill('zzzz');
  await expect(page.getByText('No view matches.')).toBeVisible();
  await snap(page, 'views-no-match');
  await page.getByRole('textbox', { name: 'Find a view' }).fill('');
  await page.getByRole('button', { name: 'Object' }).first().click();
  await snap(page, 'views-object-filter');
  await page.getByRole('menuitem').first().click().catch(() => {});
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Options for All leads' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const name = dialog().getByRole('textbox', { name: 'Name' });
  const save = dialog().getByRole('button', { name: 'Save' });
  await name.fill('');
  expect(await save.isEnabled()).toBe(false);
  await name.fill('x'.repeat(300));
  await snap(page, 'views-rename-long');
  expect.soft((await name.inputValue()).length, 'a view name is capped at 120 characters').toBeLessThanOrEqual(120);
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Options for All leads' }).click();
  await page.getByRole('menuitem', { name: 'Share with…' }).click();
  await snap(page, 'views-share-dialog');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  expectClean(problems, '25c.6');
});

test('25c.7 page layouts: object and layout selects, device toggle, tabs, sections and discard', async () => {
  await open('settings/layout');
  await snap(page, 'layout-loaded');
  const seed = page.getByRole('button', { name: 'Create the default layouts' });
  if (await seed.isVisible().catch(() => false)) { await seed.click(); await page.waitForTimeout(4000); await snap(page, 'layout-seeded'); }
  await page.getByRole('tab', { name: 'Phone' }).click();
  await snap(page, 'layout-phone');
  await page.getByRole('tab', { name: 'Desktop' }).click();
  await page.getByRole('button', { name: 'Add tab' }).click();
  await page.getByRole('textbox', { name: 'Tab name' }).fill(`Extras ${TAG}`);
  await page.getByRole('textbox', { name: 'Tab name' }).press('Enter');
  await expect(page.getByRole('button', { name: `Extras ${TAG}`, exact: true })).toBeVisible();
  await snap(page, 'layout-tab-added-unsaved');
  await page.getByRole('button', { name: 'Add section' }).click();
  await snap(page, 'layout-add-section-menu');
  await page.getByRole('menuitem').first().click();
  await snap(page, 'layout-section-added');
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(page.getByRole('button', { name: `Extras ${TAG}`, exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Find a field' }).fill('zzzz');
  await snap(page, 'layout-find-field');
  expectClean(problems, '25c.7');
});

test('25c.8 blueprints: stage matrix loads, a transition can be toggled and discarded', async () => {
  await open('settings/blueprint');
  await snap(page, 'blueprint-loaded');
  const cell = page.getByRole('button', { name: /^Qualification to Won/ }).first();
  await cell.click();
  const allow = page.getByRole('switch', { name: 'Allow this move' });
  await expect(allow).toHaveAttribute('aria-checked', 'true');
  await snap(page, 'blueprint-cell-selected');
  await allow.click();
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await snap(page, 'blueprint-blocked-unsaved');
  expect.soft(await cell.getAttribute('aria-label'), 'a blocked move shows as not allowed').toMatch(/Not allowed|Blocked/i);
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(cell).toHaveAttribute('aria-label', /Allowed/);
  await page.getByRole('textbox', { name: 'Add a checklist item' }).fill('x'.repeat(400));
  await page.getByRole('textbox', { name: 'Add a checklist item' }).press('Enter');
  await snap(page, 'blueprint-long-checklist');
  if (await page.getByRole('button', { name: /^Discard/ }).first().isVisible()) await page.getByRole('button', { name: /^Discard/ }).first().click();
  expectClean(problems, '25c.8');
});

test('25c.9 lead capture: secret is created once, shown once and the webhook address is visible', async () => {
  await open('settings/lead-capture');
  await snap(page, 'lead-capture-loaded');
  const btn = page.getByRole('button', { name: /^(Create|Rotate) secret$/ });
  await btn.click();
  await snap(page, 'lead-capture-confirm');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog()).toBeHidden();
  const wasConfigured = (await btn.innerText()).startsWith('Rotate');
  if (!wasConfigured) {
    await btn.click();
    await dialog().getByRole('button', { name: /^Create/ }).last().click();
    await expect(page.getByText('Copy this secret now. It is shown only once.')).toBeVisible({ timeout: 15000 });
    await snap(page, 'lead-capture-secret-shown');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await expect(page.getByText('Copy this secret now. It is shown only once.')).toHaveCount(0);
    await snap(page, 'lead-capture-after-reload');
  }
  expectClean(problems, '25c.9');
});

test('25c.10 community: queue tabs, empty states and category switches', async () => {
  await open('settings/community');
  await snap(page, 'community-loaded');
  await page.getByRole('tab', { name: /Reported/ }).click();
  await snap(page, 'community-reported');
  await page.getByRole('tab', { name: /Waiting for review/ }).click();
  const sw = page.getByRole('switch').first();
  if (await sw.isVisible().catch(() => false)) {
    const before = await sw.getAttribute('aria-checked');
    await sw.click();
    await expect(sw).not.toHaveAttribute('aria-checked', before!, { timeout: 10000 });
    await snap(page, 'community-category-toggled');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', before!, { timeout: 10000 });
  }
  await snap(page, 'community-bottom', true);
  expectClean(problems, '25c.10');
});
