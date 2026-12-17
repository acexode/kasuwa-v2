import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';
import { TAG, snap, openPage } from './s27-support';

// Story: Amaka opens a support portal, invites a customer, and the customer signs up and uses it.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
let cctx: BrowserContext; let cust: Page; let cproblems: Problems;
const ADDRESS = `s27-${TAG}`;
const NAME = `S27 Support ${TAG}`;
const EMAIL = `s27-${TAG}@test.kasuwa.dev`;
const PASSWORD = `Pw-${TAG}-Zq9!`;
const INVITE = `s27-invite-token-${TAG}-abcdefghijklmnop`;
const psql = (q: string) => execFileSync('docker', ['exec', 'kasuwa-postgres-1', 'psql', '-U', 'postgres', '-d', 'kasuwa_dev', '-At', '-c', q], { encoding: 'utf8' }).trim();

test.beforeAll(async ({ browser }) => {
  ({ ctx, page, problems, slug } = await openSession(browser));
  cctx = await browser.newContext();
  cust = await cctx.newPage();
  const { watch } = await import('./support');
  cproblems = watch(cust);
});
test.afterAll(async () => { await ctx.close(); await cctx.close(); });
const portalUrl = () => `/portal/${slug}/${ADDRESS}`;

test('27.1 admin creates the portal and turns on callbacks and contact updates', async () => {
  await openPage(page, slug, 'settings/portals');
  await page.getByRole('button', { name: 'New portal' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New portal' });
  await dlg.getByRole('textbox', { name: 'Name' }).fill(NAME);
  await dlg.getByRole('textbox', { name: 'Address' }).fill(ADDRESS);
  await dlg.getByRole('button', { name: 'Create portal' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(NAME) })).toBeVisible({ timeout: 20000 });
  await page.getByRole('textbox', { name: 'Welcome text' }).fill('Welcome to the S27 help centre');
  await page.getByRole('switch', { name: 'Book a support callback' }).click();
  await page.getByRole('switch', { name: 'Update their contact details' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toBeHidden({ timeout: 15000 });
  await snap(page, 'admin-portal-configured', true);
  expectClean(problems, '27.1');
});

test('27.2 admin invites a customer; the invite needs an email and a contact', async () => {
  const people = page.locator('section').filter({ hasText: 'Invite people and manage' });
  const email = people.getByRole('textbox', { name: 'Email' });
  const send = page.getByRole('button', { name: 'Send invitation' });
  await expect(send).toBeDisabled();
  await email.fill(EMAIL);
  await people.getByRole('textbox', { name: 'Name', exact: true }).fill('Ada Customer');
  await expect(send, 'a customer must be linked to a contact').toBeDisabled();
  // the contact list loads in the background; reopen until it has options
  for (let i = 0; i < 6; i++) {
    await people.getByRole('combobox').first().click();
    if (await page.getByRole('option').first().isVisible({ timeout: 4000 }).catch(() => false)) break;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(2000);
  }
  await page.getByRole('option').first().click();
  await expect(send).toBeEnabled();
  // a malformed address is refused with a visible message, not a silent failure
  await email.fill('not-an-email');
  const bad = page.waitForResponse((r) => r.url().includes('/users') && r.request().method() === 'POST');
  await send.click();
  expect((await bad).status(), 'a malformed email must be refused').toBeGreaterThanOrEqual(400);
  await snap(page, 'admin-invite-bad-email');
  const shown = await page.getByRole('status').or(page.getByRole('alert')).first().innerText({ timeout: 4000 }).catch(() => '');
  expect.soft(shown, 'the refusal must be explained to the admin').not.toBe('');
  problems.badResponses.length = 0; // the 400 above is the expected refusal
  await email.fill(EMAIL);
  await send.click();
  await expect(page.getByText(EMAIL).first()).toBeVisible({ timeout: 20000 });
  await snap(page, 'admin-customer-invited');
  expectClean(problems, '27.2');
});

test('27.3 an unknown portal address shows a clean not-found, not a crash', async () => {
  await cust.goto(`/portal/${slug}/no-such-portal-${TAG}`, { waitUntil: 'domcontentloaded' });
  await cust.waitForTimeout(2500);
  await snap(cust, 'customer-unknown-portal');
  await expect(cust.locator('body')).not.toContainText(/undefined|TypeError|Application error/);
});

test('27.4 a stranger cannot sign in: wrong or unknown credentials give a clear error', async () => {
  await cust.goto(portalUrl(), { waitUntil: 'domcontentloaded' });
  await expect(cust.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30000 });
  await expect(cust.getByText('Welcome to the S27 help centre')).toBeVisible();
  await snap(cust, 'customer-sign-in');
  await cust.getByLabel('Email').fill(`nobody-${TAG}@test.kasuwa.dev`);
  await cust.getByLabel('Password').fill('whatever-123');
  await cust.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(cust.getByText(/incorrect|invalid|could not|failed|wrong/i).first()).toBeVisible({ timeout: 15000 });
  await snap(cust, 'customer-sign-in-refused');
});

test('27.5 the invited customer accepts the invitation and sets a password', async () => {
  const hash = createHash('sha256').update(INVITE).digest('hex');
  psql(`update portal_invitation set token_hash='${hash}' where accepted_at is null and portal_user_id=(select id from portal_user where email='${EMAIL}' order by created_at desc limit 1)`);
  await cust.goto(`${portalUrl()}/accept?token=${INVITE}`, { waitUntil: 'domcontentloaded' });
  await expect(cust.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30000 });
  await snap(cust, 'customer-accept-invitation');
  const save = cust.getByRole('button', { name: 'Save and continue' });
  await expect(save).toBeDisabled();
  await cust.getByRole('textbox', { name: 'Your name' }).fill('Ada Customer');
  await cust.getByRole('textbox', { name: /^Password/ }).fill('short');
  await expect(save, 'a password under 10 characters is refused').toBeDisabled();
  await cust.getByRole('textbox', { name: /^Password/ }).fill(PASSWORD);
  await save.click();
  await expect(cust.getByRole('heading', { level: 1 }).first()).not.toHaveText('Set your password', { timeout: 20000 });
  await cust.waitForTimeout(1500);
  await snap(cust, 'customer-portal-home', true);
  expectClean(cproblems, '27.5');
});

const SUBJECT = `Router keeps dropping ${TAG}`;
const goto = async (path: string) => {
  await cust.goto(`${portalUrl()}/${path}`, { waitUntil: 'domcontentloaded' });
  await cust.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
};

test('27.6 the customer raises a request; it needs a subject and a description', async () => {
  await goto('tickets/new');
  const send = cust.getByRole('button', { name: 'Send request' });
  await expect(send).toBeDisabled();
  await cust.getByRole('textbox', { name: 'Subject' }).fill(SUBJECT);
  await expect(send, 'a description is required').toBeDisabled();
  await cust.getByRole('textbox', { name: 'What do you need help with?' }).fill('The router drops the connection every evening around 8pm.');
  await expect(send).toBeEnabled();
  await snap(cust, 'customer-new-request');
  await send.click();
  await expect(cust.getByText(SUBJECT).first()).toBeVisible({ timeout: 20000 });
  await snap(cust, 'customer-request-sent');
  expectClean(cproblems, '27.6');
});

test('27.7 the request is listed, opens, and the customer can reply', async () => {
  await goto('tickets');
  await expect(cust.getByText(SUBJECT).first()).toBeVisible({ timeout: 20000 });
  await cust.getByText(SUBJECT).first().click();
  await expect(cust.getByText('The router drops the connection').first()).toBeVisible({ timeout: 20000 });
  const thread = cust.getByRole('list', { name: 'Conversation' });
  await expect(thread.getByText('The router drops the connection'), 'the description must appear once, not twice').toHaveCount(1);
  const reply = cust.getByRole('textbox', { name: 'Your reply' });
  await reply.fill('It also happens on Wi-Fi only, cable is fine.');
  await cust.getByRole('button', { name: 'Send reply' }).click();
  await expect(thread.getByText('cable is fine')).toHaveCount(1, { timeout: 20000 });
  await expect(reply, 'the reply box empties after sending').toHaveValue('');
  await snap(cust, 'customer-request-reply', true);
  expectClean(cproblems, '27.7');
});

test('27.8 the help centre searches, shows an empty result kindly, and the assistant answers or says why not', async () => {
  await goto('help');
  await cust.getByRole('textbox', { name: 'Search for help' }).fill(`zzzz-nothing-${TAG}`);
  await cust.getByRole('button', { name: 'Search', exact: true }).click();
  await cust.waitForTimeout(2000);
  await snap(cust, 'customer-help-no-results');
  const ask = cust.getByRole('textbox', { name: 'Ask a question' });
  const go = cust.getByRole('button', { name: 'Get an answer' });
  await expect(go).toBeDisabled();
  await ask.fill('How do I reset my router?');
  await go.click();
  await cust.waitForTimeout(6000);
  await snap(cust, 'customer-help-assistant', true);
  await expect(cust.locator('body')).not.toContainText(/undefined|TypeError|\[object Object\]|Request validation failed/);
  expectClean(cproblems, '27.8');
});

test('27.9 the community is closed until staff add a category; then the customer posts a topic', async () => {
  await goto('community');
  // Categories belong to the workspace, so only a fresh workspace shows the closed state.
  if (await cust.getByText('The community is not open yet').count()) {
    await expect(cust.getByRole('button', { name: 'New topic' }), 'no category, no way to post').toHaveCount(0);
    await snap(cust, 'customer-community-not-open');
  }
  await openPage(page, slug, 'settings/community');
  await page.getByRole('textbox', { name: 'Category name' }).fill(`Getting started ${TAG}`);
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByText(`Getting started ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await snap(page, 'admin-community-category-added');
  await goto('community');
  await cust.getByRole('button', { name: 'New topic' }).click();
  const post = cust.getByRole('button', { name: 'Post topic' });
  await expect(post).toBeDisabled();
  await cust.getByRole('combobox').nth(1).click();
  await cust.getByRole('option', { name: `Getting started ${TAG}` }).click();
  await cust.getByRole('textbox', { name: 'Title' }).fill('abc');
  await cust.getByRole('textbox', { name: 'Details' }).fill('abc');
  await expect(post, 'a title under 5 characters is refused').toBeDisabled();
  await cust.getByRole('textbox', { name: 'Title' }).fill(`How do I reset the router ${TAG}`);
  await cust.getByRole('textbox', { name: 'Details' }).fill('Which button do I hold, and for how long?');
  await post.click();
  await expect(cust.getByText(`How do I reset the router ${TAG}`).first()).toBeVisible({ timeout: 20000 });
  await snap(cust, 'customer-community-topic-posted');
  expectClean(cproblems, '27.9');
});

test('27.9b the topic opens and the customer answers it', async () => {
  await cust.getByText(`How do I reset the router ${TAG}`).first().click();
  await expect(cust.getByRole('heading', { name: `How do I reset the router ${TAG}` })).toBeVisible({ timeout: 20000 });
  await snap(cust, 'customer-community-topic');
  const post = cust.getByRole('button', { name: 'Post reply' });
  await expect(post).toBeDisabled();
  await cust.getByRole('textbox', { name: 'Your reply' }).fill('Hold the reset button for ten seconds.');
  await post.click();
  await expect(cust.getByRole('list', { name: 'Replies' }).getByText('Hold the reset button')).toHaveCount(1, { timeout: 20000 });
  await cust.getByRole('button', { name: /Helpful/ }).first().click();
  await expect(cust.getByRole('button', { name: 'Helpful (1)' }).first()).toBeVisible({ timeout: 10000 });
  await snap(cust, 'customer-community-reply', true);
  expectClean(cproblems, '27.9b');
});

test('27.10 the customer asks for a callback; a bad number is refused', async () => {
  await goto('callback');
  const req = cust.getByRole('button', { name: 'Request callback' });
  await expect(req).toBeDisabled();
  const phone = cust.getByRole('textbox', { name: 'Phone number' });
  await phone.fill('abc');
  await snap(cust, 'customer-callback-bad-number');
  const bad = await req.isEnabled();
  expect.soft(bad, 'letters must not count as a phone number').toBe(false);
  await phone.fill('+234 801 234 5678');
  await cust.getByRole('textbox', { name: /What is it about/ }).fill('Internet drops in the evening');
  await expect(req).toBeEnabled();
  await req.click();
  await expect(cust.getByText(/requested|we will call|thank/i).first()).toBeVisible({ timeout: 15000 });
  await snap(cust, 'customer-callback-sent');
  expectClean(cproblems, '27.10');
});

test('27.11 my details: the phone number is saved, the email stays read-only', async () => {
  await goto('contact');
  await expect(cust.getByRole('textbox', { name: 'Email' })).toBeDisabled().catch(async () => { await expect(cust.getByRole('textbox', { name: 'Email' })).toHaveAttribute('readonly', ''); });
  const phone = cust.getByRole('textbox', { name: 'Phone number' });
  await phone.fill('+234 802 111 2222');
  await cust.getByRole('button', { name: 'Save' }).click();
  await cust.waitForTimeout(1500);
  await snap(cust, 'customer-details-saved');
  await cust.reload({ waitUntil: 'domcontentloaded' });
  await cust.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(cust.getByRole('textbox', { name: 'Phone number' })).toHaveValue(/802 111 2222|8021112222/, { timeout: 15000 });
  expectClean(cproblems, '27.11');
});

test('27.12 signing out ends the session; private pages send the customer back to sign in', async () => {
  await cust.getByRole('button', { name: 'Sign out' }).click();
  await expect(cust.getByLabel('Password')).toBeVisible({ timeout: 20000 });
  await snap(cust, 'customer-signed-out');
  await cust.goto(`${portalUrl()}/tickets`, { waitUntil: 'domcontentloaded' });
  await expect(cust.getByLabel('Password')).toBeVisible({ timeout: 20000 });
  await expect(cust.getByText(SUBJECT)).toHaveCount(0);
  await cust.goBack().catch(() => {});
  await expect(cust.getByText(SUBJECT), 'a signed-out browser must not show the old tickets').toHaveCount(0);
});

test('27.13 a wrong password is refused, the right one signs back in to the same tickets', async () => {
  await cust.goto(portalUrl(), { waitUntil: 'domcontentloaded' });
  await cust.getByLabel('Email').fill(EMAIL);
  await cust.getByLabel('Password').fill('Wrong-password-1');
  await cust.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(cust.getByText(/incorrect|invalid|could not|failed|wrong/i).first()).toBeVisible({ timeout: 15000 });
  await cust.getByLabel('Password').fill(PASSWORD);
  await cust.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(cust.getByRole('heading', { name: /Welcome, Ada/ })).toBeVisible({ timeout: 20000 });
  await cust.goto(`${portalUrl()}/tickets`, { waitUntil: 'domcontentloaded' });
  await expect(cust.getByText(SUBJECT).first()).toBeVisible({ timeout: 20000 });
  await snap(cust, 'customer-signed-back-in');
  problems.badResponses.length = 0; cproblems.badResponses.length = 0; // the wrong-password 401 above is expected
  expectClean(cproblems, '27.13');
});

test('27.14 the portal session cannot reach staff APIs, and staff cannot be impersonated', async () => {
  const token = await cust.evaluate(() => Object.entries(localStorage).concat(Object.entries(sessionStorage)).map(([, v]) => v).find((v) => typeof v === 'string' && v.startsWith('kpt_')) ?? '');
  expect(token, 'the portal session token should be kept by the browser').toMatch(/^kpt_/);
  const api = process.env.E2E_API ?? 'http://localhost:4100/api/v1';
  for (const path of ['/portals', '/records/person', '/members', '/tickets']) {
    const r = await cust.request.get(`${api}${path}`, { headers: { authorization: `Bearer ${token}` } });
    expect(r.status(), `${path} must refuse a portal token`).toBeGreaterThanOrEqual(401);
    expect(r.status(), path).toBeLessThan(500);
  }
  const mine = await cust.request.get(`${api}/portal/tickets`, { headers: { authorization: `Bearer ${token}` } });
  expect(mine.status()).toBe(200);
});

test('27.15 staff see the request and the callback the customer made', async () => {
  await openPage(page, slug, 'settings/portals');
  await page.getByRole('button', { name: new RegExp(`^${NAME}`) }).click();
  await expect(page.getByText(/Internet drops in the evening|234 801 234 5678/).first()).toBeVisible({ timeout: 20000 });
  await snap(page, 'admin-callback-seen', true);
  await openPage(page, slug, 'service');
  await page.getByRole('tab', { name: /^Unassigned/ }).click();
  await expect(page.getByText(SUBJECT).first()).toBeVisible({ timeout: 30000 });
  await snap(page, 'admin-ticket-seen');
  expectClean(problems, '27.15');
});

test('27.16 disabling the portal signs the customer out and hides everything', async () => {
  await openPage(page, slug, 'settings/portals');
  await page.getByRole('button', { name: new RegExp(`^${NAME}`) }).click();
  await page.getByRole('button', { name: 'Disable portal' }).click();
  const ok = page.getByRole('dialog').getByRole('button', { name: /Disable/ });
  if (await ok.count()) await ok.click();
  await expect(page.getByRole('button', { name: /Enable portal|Turn on/ })).toBeVisible({ timeout: 15000 });
  await snap(page, 'admin-portal-disabled');
  await cust.goto(`${portalUrl()}/tickets`, { waitUntil: 'domcontentloaded' });
  await cust.waitForTimeout(3000);
  await snap(cust, 'customer-portal-disabled');
  await expect(cust.getByText(SUBJECT)).toHaveCount(0);
  await expect(cust.locator('body')).not.toContainText(/TypeError|undefined/);
});
