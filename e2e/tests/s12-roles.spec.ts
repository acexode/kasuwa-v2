import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka creates a Supervisor role that can see contacts but not delete anything.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const ROLE = `Supervisor ${Date.now().toString(36)}`;
const roleBtn = () => page.getByRole('navigation', { name: 'Role hierarchy' }).getByRole('button', { name: new RegExp(`^${ROLE}`) });

test('12.1 built-in roles are protected', async () => {
  await page.goto(`/${slug}/settings/roles`);
  await page.getByRole('navigation', { name: 'Role hierarchy' }).getByRole('button', { name: /^Admin/ }).click();
  await expect(page.getByText('This is a built-in role and cannot be changed.').first()).toBeVisible();
});

test('12.2 a new role needs a name, and appears once added', async () => {
  await page.getByRole('button', { name: 'New role' }).click();
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await page.getByRole('textbox', { name: 'New role' }).fill(ROLE);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(roleBtn()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '12.2');
});

test('12.3 a role name cannot be reused', async () => {
  await page.getByRole('button', { name: 'New role' }).click();
  await page.getByRole('textbox', { name: 'New role' }).fill(ROLE);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/already exists/i).first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('navigation', { name: 'Role hierarchy' }).getByRole('button', { name: new RegExp(`^${ROLE}`) })).toHaveCount(1);
  problems.badResponses.length = 0; // the 409 above is the expected answer
});

test('12.4 granting "See contacts" is saved and survives a reload', async () => {
  await page.goto(`/${slug}/settings/roles`);
  await roleBtn().click();
  await expect(page.getByRole('heading', { name: ROLE, level: 2 })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Contacts See: —' }).click({ timeout: 15000 });
  await page.waitForTimeout(500);
  console.log('MENU', await page.getByRole('menuitem').allInnerTexts().catch(() => []), await page.getByRole('option').allInnerTexts().catch(() => []));
  await page.getByRole('menuitem', { name: /all records/i }).or(page.getByRole('option', { name: /all records/i })).first().click();
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByText('Unsaved changes')).toBeHidden({ timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await roleBtn().click();
  await expect(page.getByRole('button', { name: /Contacts See: (?!—)/ })).toBeVisible({ timeout: 15000 });
  expectClean(problems, '12.4');
});

test('12.5 a special ability switch persists', async () => {
  const sw = page.getByRole('switch', { name: 'Export to CSV' });
  await sw.click();
  await expect(sw).toBeChecked();
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByText('Unsaved changes')).toBeHidden({ timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await roleBtn().click();
  await expect(page.getByRole('switch', { name: 'Export to CSV' })).toBeChecked({ timeout: 15000 });
});
