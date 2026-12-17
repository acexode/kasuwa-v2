import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka sets up her first client, a team and invites a supervisor.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const CLIENT = `Acme Telecom ${Date.now().toString(36)}`;
const TEAM = `Tier 1 ${Date.now().toString(36)}`;
const INVITEE = `sup-${Date.now().toString(36)}@test.kasuwa.dev`;

test('4.1 adds a client programme and it becomes selectable', async () => {
  await page.goto(`/${slug}/settings/programmes`);
  await page.getByRole('button', { name: 'Add a client' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox').fill(CLIENT);
  await dlg.getByRole('button', { name: /Add|Create|Save|OK/i }).last().click();
  await expect(page.getByRole('combobox', { name: 'Programme' })).toContainText(CLIENT);
  expectClean(problems, 'add client');
});

test('4.2 the members page does not say the signed-in owner "never signed in"', async () => {
  await page.goto(`/${slug}/settings/members`);
  const me = page.getByRole('row', { name: /· you/ });
  await expect(me).toBeVisible();
  await expect(me, 'owner is signed in right now').not.toContainText(/Never signed in|\bNever\b/);
});

test('4.3 creates a team and it is listed', async () => {
  await page.goto(`/${slug}/settings/teams`);
  await page.getByRole('button', { name: 'New team' }).first().click();
  await page.getByRole('textbox', { name: 'Team name' }).fill(TEAM);
  await page.getByRole('button', { name: 'Create team' }).click();
  await expect(page.getByText(TEAM).first()).toBeVisible();
  await page.goto(`/${slug}/settings/teams`);
  await expect(page.getByText(TEAM).first()).toBeVisible();
  expectClean(problems, 'create team');
});

test('4.4 invites a supervisor and the invite is pending', async () => {
  await page.goto(`/${slug}/settings/members`);
  await page.getByRole('button', { name: 'Invite people' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('textbox').first().fill(INVITEE);
  await dlg.getByRole('textbox').first().press('Enter');
  // Least privilege: inviting someone should not default to Admin.
  await expect(dlg.getByRole('combobox', { name: 'Role' }), 'default invite role').not.toContainText('Admin');
  await dlg.getByRole('button', { name: /Send 1 invite/ }).click();
  await expect(page.getByRole('tab', { name: /Invites 1/ })).toBeVisible({ timeout: 15_000 });
  expectClean(problems, 'invite');
});
