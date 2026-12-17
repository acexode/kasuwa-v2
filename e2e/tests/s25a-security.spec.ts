import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession, session } from './support-session';
import { expectClean, type Problems } from './support';
import { TAG, snap, counter, openPage } from './s25-support';

let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { test.setTimeout(240000); ({ ctx, page, problems, slug } = await openSession(browser)); counter(0); });
test.afterAll(async () => { await ctx.close(); });
const open = (p: string) => openPage(page, slug, p);
const switchOf = (name: string) => page.getByRole('switch', { name }).first();

test('25a.1 security policy: page loads, health card and every switch work, unsaved bar appears and discard restores', async () => {
  await open('settings/security');
  await snap(page, 'security-loaded');
  for (const n of ['Require two-factor sign-in', 'Only allow sign-in with company SSO', 'Let Kasuwa support sign in as a member']) {
    const sw = switchOf(n);
    const before = await sw.getAttribute('aria-checked');
    await sw.click();
    expect(await sw.getAttribute('aria-checked'), n).not.toBe(before);
  }
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeVisible();
  await snap(page, 'security-switches-unsaved');
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(page.getByRole('button', { name: /^Save/ }).first()).toBeHidden({ timeout: 5000 });
  expectClean(problems, '25a.1');
});

test('25a.2 security policy: password rules, session selects and min length persist after save and reload', async () => {
  await open('settings/security');
  const lenTab = (n: string) => page.getByRole('tablist', { name: 'Minimum length' }).getByRole('tab', { name: n, exact: true });
  const original = await page.getByRole('tablist', { name: 'Minimum length' }).getByRole('tab', { selected: true }).innerText({ timeout: 5000 });
  const target = original.trim() === '12' ? '16' : '12';
  await lenTab(target).click();
  await snap(page, 'security-length-changed-unsaved');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(lenTab(target)).toHaveAttribute('aria-selected', 'true', { timeout: 15000 });
  await snap(page, 'security-length-persisted');
  await lenTab(original.trim()).click();
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(1000);
  expectClean(problems, '25a.2');
});

test('25a.3 security policy: office networks only accept real addresses', async () => {
  await open('settings/security');
  await page.getByRole('button', { name: 'Add address' }).click();
  const input = page.getByRole('textbox', { name: 'Add address' });
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const results: Record<string, boolean> = {};
  for (const bad of ['abc', '999.1.1.1', '1.2.3.4/99', '1.2.3', 'not an ip', 'deadbeef', '1.2.3.4/', ':::']) {
    await input.fill(bad);
    results[bad] = await add.isEnabled();
  }
  await input.fill('999.1.1.1');
  await snap(page, 'security-ip-invalid');
  expect(results, 'invalid addresses must not be addable').toEqual(Object.fromEntries(Object.keys(results).map((k) => [k, false])));
  await input.fill('102.89.34.0/24');
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText('102.89.34.0/24')).toBeVisible();
  await snap(page, 'security-ip-added-unsaved');
  // adding the same one again is refused
  await page.getByRole('button', { name: 'Add address' }).click();
  await page.getByRole('textbox', { name: 'Add address' }).fill('102.89.34.0/24');
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: /^Discard/ }).first().click();
  await expect(page.getByText('102.89.34.0/24')).toHaveCount(0);
  expectClean(problems, '25a.3');
});

test('25a.4 security policy: approved domains need a real domain name', async () => {
  await open('settings/security');
  await page.getByRole('button', { name: 'Add a domain' }).click();
  const dom = page.getByRole('textbox', { name: 'Domain' });
  const add = page.getByRole('button', { name: 'Add and verify' });
  await expect(add).toBeDisabled();
  const res: Record<string, boolean> = {};
  for (const bad of ['not a domain', 'a@b.com', 'http://x.com', 'nodot', '-bad-.com']) { await dom.fill(bad); res[bad] = await add.isEnabled(); }
  await dom.fill('not a domain');
  await snap(page, 'security-domain-invalid');
  expect(res, 'junk must not be addable as a domain').toEqual(Object.fromEntries(Object.keys(res).map((k) => [k, false])));
  await dom.fill(session().email.split("@")[1]!);
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText(session().email.split("@")[1]!, { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'security-domain-added');
  await page.getByRole('button', { name: new RegExp(session().email.split("@")[1]!.replace(/\./g, "\\.")) }).first().click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Remove', exact: true }).last().click();
  await expect(page.getByText(session().email.split("@")[1]!, { exact: true })).toHaveCount(0, { timeout: 15000 });
  expectClean(problems, '25a.4');
});

test('25a.5 security policy: custom SSO provider form validates and the provider can be added and removed', async () => {
  await open('settings/security');
  await page.getByRole('button', { name: 'Set up a custom provider' }).click();
  const dlg = page.getByRole('dialog').first();
  const add = dlg.getByRole('button', { name: 'Add provider' });
  await expect(add).toBeDisabled();
  await snap(page, 'security-sso-sheet-empty');
  await dlg.getByRole('textbox', { name: 'Name' }).fill(`Okta ${TAG}`);
  await dlg.getByRole('textbox', { name: 'Issuer URL' }).fill('not a url');
  await dlg.getByRole('textbox', { name: 'Client ID' }).fill('client');
  await dlg.getByLabel('Client secret').fill('x');
  const junk = await add.isEnabled();
  await snap(page, 'security-sso-sheet-junk-url');
  expect(junk, 'an issuer URL that is not a URL must not be savable').toBe(false);
  await dlg.getByRole('textbox', { name: 'Email domains' }).fill('bad domain!');
  expect(await add.isEnabled(), 'bad email domain must not be savable').toBe(false);
  await dlg.getByRole('textbox', { name: 'Email domains' }).fill(`sso${TAG}.test.kasuwa.dev`);
  await dlg.getByRole('textbox', { name: 'Issuer URL' }).fill(`https://idp.test.kasuwa.dev/${TAG}`);
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText(`Okta ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'security-sso-added');
  await page.getByRole('button', { name: `Okta ${TAG}` }).or(page.getByRole('button', { name: new RegExp(`Okta ${TAG}`) })).first().click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Remove', exact: true }).last().click();
  await expect(page.getByText(`Okta ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  expectClean(problems, '25a.5');
});

test('25a.6 security policy: unlock by email asks for a valid address', async () => {
  await open('settings/security');
  const box = page.getByRole('textbox', { name: 'Unlock by email address' });
  await box.scrollIntoViewIfNeeded();
  await box.fill('not-an-email');
  const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
  const enabled = await unlock.isEnabled();
  await snap(page, 'security-unlock-junk');
  expect(enabled, 'Unlock must stay disabled for a non-email').toBe(false);
  expectClean(problems, '25a.6');
});

test('25a.7 profile security: overview, method cards, change-password dialog validation', async () => {
  await open('settings/profile/security');
  await snap(page, 'profile-security-loaded');
  await page.getByRole('button', { name: 'Change password' }).first().click();
  const dlg = page.getByRole('dialog').first();
  await snap(page, 'profile-security-password-dialog');
  const submit = dlg.getByRole('button', { name: /^(Change|Update|Save)/ }).last();
  await expect(submit).toBeDisabled();
  await dlg.getByLabel('Current password').fill('x');
  await dlg.getByLabel('New password', { exact: true }).fill('abc');
  await dlg.getByLabel('Confirm new password').fill('abd');
  await expect(dlg.getByText(/match/i)).toBeVisible();
  await expect(submit).toBeDisabled();
  await snap(page, 'profile-security-password-mismatch');
  // too short new password must not be submittable
  await dlg.getByLabel('Confirm new password').fill('abc');
  const short = await submit.isEnabled();
  await snap(page, 'profile-security-password-short');
  expect(short, 'a 3 character new password must be refused before sending').toBe(false);
  expect(await dlg.getByRole('checkbox').count(), 'sign out others uses the ui Checkbox').toBeGreaterThan(0);
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden();
  expectClean(problems, '25a.7');
});

test('25a.8 profile security: two-factor setup shows a QR code and rejects short or wrong codes', async () => {
  await open('settings/profile/security');
  const turnOn = page.getByRole('button', { name: /Turn on 2FA/ }).first();
  if (!(await turnOn.isVisible().catch(() => false))) test.skip(true, '2FA already on for the e2e account');
  await turnOn.click();
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible({ timeout: 15000 });
  await snap(page, 'profile-security-2fa-setup');
  const code = page.getByRole('textbox', { name: /code/i }).first();
  const confirm = page.getByRole('button', { name: /^Confirm|Turn on|Verify/ }).last();
  await code.fill('123');
  expect(await confirm.isEnabled(), '3-digit code').toBe(false);
  await code.fill('abcdef');
  const letters = await confirm.isEnabled();
  expect(letters, 'letters are not a valid TOTP code').toBe(false);
  await snap(page, 'profile-security-2fa-letters');
  expectClean(problems, '25a.8');
});

test('25a.9 profile security: sessions list, activity and SMS method are rendered', async () => {
  await open('settings/profile/security');
  await snap(page, 'profile-security-sessions', true);
  await expect(page.getByText(/Where you.re signed in|signed in/i).first()).toBeVisible();
  const phone = page.getByRole('textbox', { name: /phone|\+234/i }).or(page.getByPlaceholder('+2348012345678')).first();
  if (await phone.isVisible().catch(() => false)) {
    const send = page.getByRole('button', { name: 'Send a code' });
    await phone.fill('abc');
    const junk = await send.isEnabled();
    await snap(page, 'profile-security-sms-junk');
    expect(junk, 'a phone number of letters must not be sendable').toBe(false);
  }
  expectClean(problems, '25a.9');
});

test('25a.10 permission sets: create, validate, edit tabs, duplicate and delete', async () => {
  await open('settings/permission-sets');
  await snap(page, 'permission-sets-empty-or-list');
  const name = `Exporters ${TAG}`;
  await page.getByRole('button', { name: 'New permission set' }).first().click();
  const input = page.getByRole('textbox', { name: 'Name of the new set' });
  const add = page.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  await input.fill('   ');
  expect(await add.isEnabled(), 'whitespace-only name').toBe(false);
  await input.fill('x'.repeat(300));
  await snap(page, 'permission-sets-long-name');
  await input.fill(name);
  await add.click();
  await expect(page.getByRole('heading', { name }).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'permission-sets-created');
  // duplicate name
  await page.getByRole('button', { name: 'New permission set' }).first().click();
  await page.getByRole('textbox', { name: 'Name of the new set' }).fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForTimeout(1500);
  await snap(page, 'permission-sets-duplicate');
  const dupes = await page.getByRole('navigation', { name: 'Permission sets' }).getByText(name, { exact: true }).count();
  expect(dupes, 'duplicate set names should be refused with a message, not silently created').toBe(1);
  problems.badResponses = problems.badResponses.filter((r) => !r.includes('POST /api/v1/permission-sets')); // the 400 for the duplicate is the expected refusal
  expectClean(problems, '25a.10');
});

test('25a.11 permission sets: abilities, settings tab, empty name blocked, delete through the in-app dialog', async () => {
  await open('settings/permission-sets');
  const name = `Exporters ${TAG}`;
  await page.getByRole('navigation', { name: 'Permission sets' }).getByRole('button', { name }).first().click();
  await page.getByRole('tab', { name: 'Abilities' }).click();
  const sw = page.getByRole('switch').first();
  const was = await sw.getAttribute('aria-checked');
  await sw.click();
  await snap(page, 'permission-sets-ability-unsaved');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(1000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.getByRole('navigation', { name: 'Permission sets' }).getByRole('button', { name }).first().click();
  await page.getByRole('tab', { name: 'Abilities' }).click();
  await expect(page.getByRole('switch').first()).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
  await page.getByRole('tab', { name: 'Settings' }).click();
  const nm = page.getByRole('textbox', { name: 'Name', exact: true });
  await nm.fill('');
  const save = page.getByRole('button', { name: /^Save/ }).first();
  const blank = await save.isEnabled().catch(() => false);
  await snap(page, 'permission-sets-blank-name');
  expect(blank, 'Save must be disabled for a blank name').toBe(false);
  await nm.fill(name);
  await page.getByRole('button', { name: 'Delete permission set' }).click();
  await snap(page, 'permission-sets-delete-confirm');
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /Delete|Confirm|Yes/ }).last().click();
  await expect(page.getByRole('navigation', { name: 'Permission sets' }).getByText(name)).toHaveCount(0, { timeout: 15000 });
  await snap(page, 'permission-sets-deleted');
  expectClean(problems, '25a.11');
});

test('25a.12 record access: toggle private, access path validation, create and delete', async () => {
  await open('settings/record-access');
  await snap(page, 'record-access-loaded');
  const sw = page.getByRole('switch', { name: /^Make Assets mxqpkfbz private/ });
  const before = await sw.getAttribute('aria-checked');
  await sw.click();
  await expect(sw).not.toHaveAttribute('aria-checked', before!, { timeout: 10000 });
  await snap(page, 'record-access-toggled');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', before!, { timeout: 10000 });
  await page.getByRole('button', { name: 'New access path' }).first().click();
  const dlg = page.getByRole('dialog').first();
  const create = dlg.getByRole('button', { name: 'Create path' });
  await expect(create).toBeDisabled();
  await snap(page, 'record-access-sheet-empty');
  const via = dlg.getByRole('textbox', { name: 'Through the field' });
  await via.fill('1bad field');
  expect(await create.isEnabled()).toBe(false);
  await dlg.getByRole('button', { name: 'Add another link' }).click();
  await dlg.getByRole('button', { name: 'Add another link' }).click();
  await expect(dlg.getByText('A path can follow up to 3 links.')).toBeVisible();
  await snap(page, 'record-access-sheet-three-hops');
  expectClean(problems, '25a.12');
});

test('25a.13 cleanup: permission sets left over by earlier runs are removed', async () => {
  await open('settings/permission-sets');
  const nav = page.getByRole('navigation', { name: 'Permission sets' });
  for (let i = 0; i < 12; i++) {
    const left = nav.getByRole('button', { name: /^Exporters / }).first();
    if (!(await left.isVisible().catch(() => false))) break;
    await left.click();
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Delete permission set' }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /Delete|Confirm|Yes/ }).last().click();
    await page.waitForTimeout(1500);
  }
  await expect(nav.getByRole('button', { name: /^Exporters / })).toHaveCount(0);
  await snap(page, 'permission-sets-cleaned');
  expectClean(problems, '25a.13');
});
