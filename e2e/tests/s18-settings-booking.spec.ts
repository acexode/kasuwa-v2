import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka tidies her sidebar and opens a public booking page for customers.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const TITLE = `Onboarding call ${TAG}`;
const ADDRESS = `onboard-${TAG}`;

const sidebarLink = (name: string) => page.getByRole('navigation', { name: 'Kasuwa navigation' }).getByRole('link', { name, exact: true });

async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

test('18.1 hiding a link in Navigation removes it from the sidebar, and showing it brings it back', async () => {
  await open('settings/navigation');
  const sw = page.getByRole('switch', { name: 'Show Wallboard' }).first();
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  const save = page.getByRole('button', { name: /^Save/ });
  await save.first().click();
  await page.waitForTimeout(1500);
  await open('');
  await expect(sidebarLink('Wallboard')).toHaveCount(0);
  expectClean(problems, '18.1');
});

test('18.2 the link is restored', async () => {
  await open('settings/navigation');
  const sw = page.getByRole('switch', { name: 'Show Wallboard' }).first();
  await expect(sw).not.toBeChecked();
  await sw.click();
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.waitForTimeout(1500);
  await open('');
  await expect(sidebarLink('Wallboard')).toBeVisible();
  expectClean(problems, '18.2');
});

test('18.3 a booking page needs title, address and host email', async () => {
  await open('settings/booking-pages');
  await page.getByRole('button', { name: 'New booking page' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New booking page' });
  const create = dlg.getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Title' }).fill(TITLE);
  const address = dlg.getByRole('textbox', { name: 'Address name' });
  await address.fill('Bad Address!');
  await expect(address).toHaveValue('bad-address');
  await address.fill(ADDRESS);
  await dlg.getByRole('textbox', { name: 'Host email' }).fill('not-an-email');
  await expect(create, 'an invalid host email must not be accepted').toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Host email' }).fill(`host-${TAG}@test.kasuwa.dev`);
  await expect(create).toBeEnabled();
});

test('18.4 the booking page is created and listed', async () => {
  await page.getByRole('dialog', { name: 'New booking page' }).getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText(TITLE).first()).toBeVisible({ timeout: 20000 });
  expectClean(problems, '18.4');
});

test('18.5 a customer opens the public booking page without signing in and sees the offered times', async ({ browser }) => {
  const visitor = await browser.newContext(); const vp = await visitor.newPage();
  const errs: string[] = []; vp.on('pageerror', (e) => errs.push(e.message));
  await vp.goto(`/book/${slug}/${ADDRESS}`, { waitUntil: 'domcontentloaded' });
  await expect(vp.getByText(TITLE).first()).toBeVisible({ timeout: 30000 });
  await vp.getByRole('button', { name: '17', exact: true }).click();
  await vp.getByRole('button', { name: '10:00' }).click();
  await vp.waitForTimeout(1000);
  await vp.getByRole('button', { name: 'Continue with 10:00' }).click();
  const confirm = vp.getByRole('button', { name: 'Confirm booking' });
  await expect(confirm).toBeDisabled();
  await vp.getByRole('textbox', { name: 'Your name' }).fill('Chidi Visitor');
  await vp.getByRole('textbox', { name: 'Your email' }).fill('nope');
  await expect(confirm, 'a bad email must not be accepted').toBeDisabled();
  await vp.getByRole('textbox', { name: 'Your email' }).fill(`chidi-${TAG}@test.kasuwa.dev`);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(vp.getByText(/confirmed|booked|you're all set/i).first()).toBeVisible({ timeout: 20000 });
  expect(errs).toEqual([]);
  await visitor.close();
});
