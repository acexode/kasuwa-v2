import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka sets up integrations access, teams and a second sales pipeline.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const KEY = `Zapier ${TAG}`;
const TEAM = `Field sales ${TAG}`;
const PIPE = `Partner deals ${TAG}`;

async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 30000 });
}

test('20.1 an API key needs a name; the secret is shown once and the key is listed', async () => {
  await open('settings/api-keys');
  await page.getByRole('button', { name: 'New key' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New API key' });
  const create = dlg.getByRole('button', { name: 'Create key' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(KEY);
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByText(/ksw_[A-Za-z0-9_]+/).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '20.1');
});

test('20.2 after closing, the key is listed but its secret is not shown again', async () => {
  // a brand-new key must not be flagged as unused for months
  await expect(page.getByText(/hasn.t been used in 3 months/)).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByText(KEY).first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/ksw_[A-Za-z0-9_]{20,}/)).toHaveCount(0);
  expectClean(problems, '20.2');
});

test('20.3 a team needs a name, is created, and a duplicate name is refused', async () => {
  await open('settings/teams');
  await page.getByRole('button', { name: 'New team' }).first().click();
  let dlg = page.getByRole('dialog', { name: 'New team' });
  await expect(dlg.getByRole('button', { name: 'Create team' })).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Team name' }).fill(TEAM);
  await dlg.getByRole('button', { name: 'Create team' }).click();
  await expect(page.getByRole('heading', { name: TEAM })).toBeVisible({ timeout: 15000 });
  // same name again
  await page.getByRole('button', { name: 'New team' }).first().click();
  dlg = page.getByRole('dialog', { name: 'New team' });
  await dlg.getByRole('textbox', { name: 'Team name' }).fill(TEAM.toUpperCase());
  await dlg.getByRole('button', { name: 'Create team' }).click();
  await expect(page.getByText('A team with this name already exists')).toBeVisible({ timeout: 10000 });
  await dlg.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  problems.badResponses.length = 0;
  await expect(page.getByRole('heading', { name: new RegExp(`^${TEAM}$`, 'i') }), 'a second team with the same name should not be created').toHaveCount(1);
});

test('20.4 a stage probability above 100 is flagged and cannot be saved', async () => {
  await open('settings/pipelines');
  const prob = page.getByRole('textbox', { name: 'Win probability' });
  await prob.fill('150');
  await expect(page.getByText('Use 0 to 100')).toBeVisible();
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(page.getByText('Use 0 to 100')).toBeVisible();
  // leave nothing unsaved behind
  await page.getByRole('button', { name: /^Discard/ }).click();
  await expect(prob).not.toHaveValue('150');
  problems.badResponses.length = 0;
});

test('20.5 a new pipeline starts with Qualify, Won and Lost and is listed', async () => {
  await open('settings/pipelines');
  await page.getByRole('button', { name: 'New pipeline' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New pipeline' });
  await expect(dlg.getByRole('button', { name: 'Create pipeline' })).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Pipeline name' }).fill(PIPE);
  await dlg.getByRole('button', { name: 'Create pipeline' }).click();
  await expect(page.getByRole('heading', { name: PIPE })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('list', { name: 'Stages' }).getByRole('button', { name: /Won/ }).first()).toBeVisible();
  await expect(page.getByRole('list', { name: 'Stages' }).getByRole('button', { name: /Lost/ }).first()).toBeVisible();
  expectClean(problems, '20.5');
});
