import { test, expect } from '@playwright/test';
import { watch, expectClean, newUser, signUp } from './support';
import { session } from './support-session';

// Story: real people make mistakes. Every form must say what is wrong and never half-submit.

test('7.1 sign-up refuses empty and invalid input and says why', async ({ page }) => {
  const p = watch(page);
  await page.goto('/sign-up', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/sign-up/);
  const body = async () => (await page.locator('body').innerText()).toLowerCase();
  expect(await body(), 'empty submit shows some validation message').toMatch(/required|enter|invalid|must|please|fill/);

  await page.getByLabel('Full name').fill('A');
  await page.getByLabel('Email').fill('not-an-email');
  await page.getByLabel('Password').fill('short');
  await page.getByLabel('Phone number').fill('123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/sign-up/);
  expect(p.badResponses.filter((x) => x.startsWith('5')), 'no server errors from bad input').toEqual([]);
});

test('7.2 sign-up requires the terms checkbox', async ({ page }) => {
  const u = newUser('noterms');
  await page.goto('/sign-up', { waitUntil: 'networkidle' });
  await page.getByLabel('Full name').fill(u.name);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password').fill(u.password);
  await page.getByLabel('Phone number').fill(u.phone);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/sign-up/);
});

test('7.3 an existing email cannot sign up again, with a clear message', async ({ page }) => {
  const s = session();
  const p = watch(page);
  await page.goto('/sign-up', { waitUntil: 'networkidle' });
  await page.getByLabel('Full name').fill('Duplicate Person');
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill('Another-Pw-123!');
  await page.getByLabel('Phone number').fill('+2348012345678');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForTimeout(2500);
  await expect(page).toHaveURL(/sign-up/);
  expect((await page.locator('body').innerText()).toLowerCase(), 'duplicate email message').toMatch(/already|exists|in use|taken|registered/);
  expect(p.pageErrors).toEqual([]);
});

test('7.4 wrong password is refused with a message and no session', async ({ page }) => {
  const s = session();
  await page.goto('/sign-in', { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill('definitely-wrong-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForTimeout(2000);
  await expect(page).toHaveURL(/sign-in/);
  expect((await page.locator('body').innerText()).toLowerCase()).toMatch(/incorrect|invalid|wrong|not match|try again|couldn/);
});

test('7.5 a signed-out visitor to a workspace page is sent to sign-in and returned after', async ({ page }) => {
  const s = session();
  await page.goto(`/${s.slug}/objects/person`);
  await expect(page).toHaveURL(/sign-in/);
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page, 'returns to the page they asked for').toHaveURL(new RegExp(`${s.slug}/objects/person`), { timeout: 20_000 });
});

test('7.6 unknown workspace and unknown record show a friendly page, not a crash', async ({ page }) => {
  const s = session();
  const p = watch(page);
  await page.goto('/sign-in', { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 20_000 });

  await page.goto('/no-such-workspace-xyz');
  await page.waitForTimeout(2000);
  let txt = (await page.locator('body').innerText()).toLowerCase();
  expect(txt, 'unknown workspace').not.toMatch(/application error|unhandled|stack|undefined/);

  await page.goto(`/${s.slug}/objects/person/00000000-0000-0000-0000-000000000000`);
  await page.waitForTimeout(2500);
  txt = (await page.locator('body').innerText()).toLowerCase();
  expect(txt, 'unknown record').toMatch(/not found|doesn.t exist|no longer|couldn.t find|deleted/);

  await page.goto(`/${s.slug}/objects/nonsense`);
  await page.waitForTimeout(2000);
  txt = (await page.locator('body').innerText()).toLowerCase();
  expect(txt, 'unknown object').not.toMatch(/application error|unhandled|undefined/);
  expect(p.pageErrors).toEqual([]);
});

test('7.7 create-workspace rejects a bad web address', async ({ page }) => {
  const u = newUser('badslug');
  await signUp(page, u);
  await expect(page).toHaveURL(/create-workspace/, { timeout: 20_000 });
  await page.getByLabel('Workspace name').fill('Bad Slug Co');
  await page.getByLabel('Web address').fill('Bad Slug!!');
  await page.getByText('Small business').click();
  await page.getByText('Just me').click();
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.waitForTimeout(2000);
  const url = page.url();
  const created = /\/bad-?slug/i.test(url) && !/create-workspace/.test(url);
  expect(created, `an address with spaces/symbols must not be accepted verbatim (url: ${url})`).toBe(false);
});

test('7.8 signing out ends the session: Back does not show private data', async ({ page }) => {
  const s = session();
  await page.goto('/sign-in', { waitUntil: 'networkidle' });
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 20_000 });
  await page.goto(`/${s.slug}/objects/person`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('button', { name: /EA|account|profile|user menu/i }).first().click().catch(() => {});
  const out = page.getByRole('menuitem', { name: /sign out|log out/i });
  await expect(out, 'a sign-out item exists in the user menu').toBeVisible({ timeout: 5000 });
  await out.click();
  await page.waitForURL(/sign-in/, { timeout: 15_000 });
  await page.goBack();
  await page.waitForTimeout(2500);
  expect(page.url(), 'back button must not restore the workspace').toMatch(/sign-in/);
});
