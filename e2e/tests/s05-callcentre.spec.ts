import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka configures how calls are handled for her client.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const Q = `Billing ${Date.now().toString(36)}`;
const LIST = `Support outcomes ${Date.now().toString(36)}`;
const SCRIPT = `Greeting ${Date.now().toString(36)}`;

async function checklistText() {
  await page.goto(`/${slug}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  return page.getByText(/\d+ of 10/).first().innerText();
}

test('5.1 creates a queue with skills and a member', async () => {
  const before = await checklistText();
  await page.goto(`/${slug}/settings/routing`);
  await page.getByRole('button', { name: 'Add a queue' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox', { name: 'Name' }).fill(Q);
  await dlg.getByRole('textbox', { name: 'Skills' }).fill('billing, igbo');
  await dlg.getByRole('textbox', { name: 'First response target' }).fill('5');
  await dlg.locator('label', { hasText: 'WhatsApp' }).click();
  await dlg.locator('label', { hasText: 'E2E amaka' }).click();
  await dlg.getByRole('button', { name: 'Create queue' }).click();
  await expect(page.getByText(Q).first()).toBeVisible();
  expectClean(problems, 'create queue');
  console.log('checklist before/after queue:', before, '->', await checklistText());
});

test('5.2 the new queue shows up on the call-centre Queues page too', async () => {
  await page.goto(`/${slug}/queues`);
  await page.getByRole('tab', { name: /^Queues/ }).click();
  await expect(page.getByText(Q).first(), 'queue created in Routing should also be on the Queues page').toBeVisible();
});

test('5.3 creates a call-outcome list', async () => {
  await page.goto(`/${slug}/settings/dispositions`);
  await page.getByRole('button', { name: 'New list' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox', { name: 'List name' }).fill(LIST);
  await dlg.getByRole('button', { name: 'Create list' }).click();
  await expect(page.getByText(LIST).first()).toBeVisible();
  expectClean(problems, 'create outcome list');
});

test('5.4 creates a script attached to the queue', async () => {
  await page.goto(`/${slug}/scripts`);
  await page.getByRole('button', { name: 'New script' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox', { name: 'Script name' }).fill(SCRIPT);
  await dlg.getByRole('combobox', { name: 'Runs on' }).click();
  await page.getByRole('option', { name: Q }).click();
  await dlg.getByRole('button', { name: 'Create script' }).click();
  await page.waitForTimeout(1500);
  console.log('after script create:', page.url());
  expectClean(problems, 'create script');
});

test('5.5 the script is listed and the Home checklist counts the new work', async () => {
  await page.goto(`/${slug}/scripts`);
  await expect(page.getByRole('table', { name: 'Scripts' }).getByText(SCRIPT)).toBeVisible();
  const txt = await checklistText();
  const done = Number(/(\d+) of 10/.exec(txt)![1]);
  // workspace, client, queue, team, script (wrap-up ticks only once a code exists; invites do not count as people yet)
  expect(done, `checklist says "${txt}"`).toBeGreaterThanOrEqual(5);
});
