import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: day-to-day tools around the desk: tasks, help articles, automations.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const TASK = `Call back Kano Fresh ${TAG}`;
const ARTICLE = `How to reset a tracker ${TAG}`;
const FLOW = `Assign new tickets ${TAG}`;

test('13.1 a task needs text before it can be added', async () => {
  await page.goto(`/${slug}/tasks`);
  await expect(page.getByRole('button', { name: 'Add task' })).toBeDisabled();
});

test('13.2 a task is added, can be completed, and moves to "Show completed"', async () => {
  await page.getByRole('textbox', { name: 'Task', exact: true }).fill(TASK);
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByText(TASK)).toBeVisible({ timeout: 15000 });
  await page.getByRole('checkbox', { name: new RegExp(TASK) }).first().click();
  await expect(page.getByText(TASK)).toBeHidden({ timeout: 10000 });
  await page.getByRole('switch', { name: 'Show completed' }).click();
  await expect(page.getByText(TASK)).toBeVisible();
  expectClean(problems, '13.2');
});

test('13.3 an article is written, saved as a draft and listed', async () => {
  await page.goto(`/${slug}/knowledge`);
  await page.getByRole('button', { name: /^New article/ }).click();
  await expect(page.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Title' }).fill(ARTICLE);
  await page.getByRole('textbox', { name: 'Summary' }).fill('Hold the button for ten seconds.');
  await page.getByRole('textbox', { name: 'Article text' }).click();
  await page.keyboard.type('Hold the reset button for ten seconds, then wait for the light.');
  await page.keyboard.press('Control+s');
  await expect(page.getByText('Unsaved changes')).toBeHidden({ timeout: 15000 });
  await page.goto(`/${slug}/knowledge`);
  await expect(page.getByText(ARTICLE).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '13.3');
});

test('13.4 a workflow needs a name, then opens in the builder', async () => {
  await page.goto(`/${slug}/workflows`);
  await page.getByRole('button', { name: 'New workflow' }).click();
  const dlg = page.getByRole('dialog', { name: 'New workflow' });
  await expect(dlg.getByRole('button', { name: 'Create' })).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(FLOW);
  await dlg.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/workflows\/[0-9a-f-]{8,}/, { timeout: 15000 });
  await expect(page.getByText(FLOW).first()).toBeVisible();
  await page.goto(`/${slug}/workflows`);
  await expect(page.getByText(FLOW).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '13.4');
});
