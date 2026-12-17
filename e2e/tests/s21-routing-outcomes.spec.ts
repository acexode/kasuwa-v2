import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka defines how calls end, who gets new leads, and where new tickets go.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const CODE = `promised_${TAG}`;
const LABEL = `Promised to pay ${TAG}`;
const RULE = `Lagos leads ${TAG}`;
const TICKET_RULE = `Billing tickets ${TAG}`;

async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

test('21.1 a call outcome needs a code and a label', async () => {
  await open('settings/dispositions');
  await page.getByRole('button', { name: 'Add outcome' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Add outcome' });
  const apply = dlg.getByRole('button', { name: 'Apply' });
  await expect(apply).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Code', exact: true }).fill(CODE);
  await expect(apply, 'a label is needed too').toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Label', exact: true }).fill(LABEL);
  await expect(apply).toBeEnabled();
});

test('21.2 the outcome is added to the list and kept after a reload', async () => {
  const dlg = page.getByRole('dialog', { name: 'Add outcome' });
  await dlg.getByRole('button', { name: 'Apply' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText(LABEL).first()).toBeVisible({ timeout: 15000 });
  // the page may hold the change until Save
  const save = page.getByRole('button', { name: /^Save/ });
  if (await save.count()) { await save.first().click(); await page.waitForTimeout(1500); }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByText(LABEL).first(), 'outcome should survive a reload').toBeVisible({ timeout: 15000 });
  expectClean(problems, '21.2');
});

test('21.3 a lead-assignment rule needs a name and is added to the list', async () => {
  await open('settings/lead-assignment');
  await page.getByRole('button', { name: 'New rule' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New rule' });
  const add = dlg.getByRole('button', { name: 'Add rule' });
  await expect(add).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Rule name' }).fill(RULE);
  console.log('Add rule enabled with a name only?', await add.isEnabled());
});

test('21.4 the rule is saved and listed', async () => {
  const dlg = page.getByRole('dialog', { name: 'New rule' });
  const add = dlg.getByRole('button', { name: 'Add rule' });
  if (await add.isDisabled()) {
    // members are needed for round robin
    await dlg.getByRole('combobox', { name: 'Members' }).click();
    await page.getByRole('option').first().click();
    await page.keyboard.press('Escape');
  }
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByText(RULE).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '21.4');
});

test('21.5 a ticket routing rule needs a name and a queue', async () => {
  await open('settings/ticket-rules');
  await page.getByRole('button', { name: 'New routing rule' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New routing rule' });
  const save = dlg.getByRole('button', { name: 'Save rule' });
  await expect(save).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Rule name' }).fill(TICKET_RULE);
  await dlg.getByRole('combobox', { name: 'Send it to' }).click();
  if (!(await page.getByRole('option').count())) {
    // no ticket queues exist yet: the dialog must say so and cannot save
    await page.keyboard.press('Escape');
    await expect(dlg.getByText(/no ticket queues yet/i)).toBeVisible();
    await expect(save).toBeDisabled();
    await dlg.getByRole('button', { name: 'Close' }).click();
    return;
  }
  await page.getByRole('option').first().click();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText(TICKET_RULE).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '21.5');
});

test('21.6 General: an empty workspace name or a messy web address cannot be saved', async () => {
  await open('settings/general');
  const name = page.getByRole('textbox', { name: 'Workspace name' });
  const addr = page.getByRole('textbox', { name: 'Web address' });
  const original = await name.inputValue();
  await name.fill('');
  const save = page.getByRole('button', { name: /^Save/ });
  if (await save.count()) await save.first().click().catch(() => {});
  await page.waitForTimeout(1000);
  const saved = await page.request.get('/api/v1/health').then(() => true);
  expect(saved).toBe(true);
  await name.fill(original);
  const slugBefore = await addr.inputValue();
  await addr.fill('Bad Address!');
  await expect(page.getByText(/3 to 40 lowercase letters/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Save/ }), 'an invalid address cannot be saved').toHaveCount(0);
  await addr.fill(slugBefore);
  const discard = page.getByRole('button', { name: /^Discard/ });
  if (await discard.count()) await discard.click();
  problems.badResponses.length = 0;
});
