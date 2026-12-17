import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: a prospect asks Amaka's team for a bigger contract.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const DEAL = `Renewal ${Date.now().toString(36)}`;

test('6.1 creates a deal in the Proposal stage', async () => {
  await page.goto(`/${slug}/pipelines`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('button', { name: 'New deal' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('textbox', { name: 'Name' }).fill(DEAL);
  await dlg.getByRole('combobox', { name: 'Stage' }).click();
  await page.getByRole('option', { name: 'Proposal' }).click();
  await dlg.getByRole('textbox', { name: 'Amount', exact: true }).fill('800000');
  // The Next dev badge can sit over Save in dev mode, so submit from the keyboard.
  await dlg.getByRole('textbox', { name: 'Amount', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'Proposal' }).getByText(DEAL)).toBeVisible();
  expectClean(problems, 'create deal');
});

test('6.2 the stage total and weighted value are consistent (50% stage)', async () => {
  const txt = await page.getByRole('region', { name: 'Proposal' }).innerText();
  const m = /₦([\d.]+)([mk])\s*₦([\d.]+)([mk]) weighted/.exec(txt.replace(/\n/g, ' '));
  expect(m, `could not read totals from "${txt.slice(0, 120)}"`).toBeTruthy();
  const n = (v: string, u: string) => Number(v) * (u === 'm' ? 1e6 : 1e3);
  const total = n(m![1]!, m![2]!), weighted = n(m![3]!, m![4]!);
  expect(total).toBeGreaterThanOrEqual(3_300_000);
  expect(Math.abs(weighted - total * 0.5)).toBeLessThan(120_000); // rounding to 0.1m
});

test('6.3 moves the deal to Negotiation', async () => {
  await page.keyboard.press('Escape'); // close the drawer opened by the create
  await page.waitForTimeout(500);
  const card = page.getByRole('listitem').filter({ hasText: DEAL });
  await card.getByRole('button', { name: 'Move deal' }).click();
  console.log('MOVE MENU\n' + (await page.locator('[role=menu], [role=dialog], [role=listbox]').last().ariaSnapshot().catch(() => 'none')).slice(0, 800));
  await page.getByRole('menuitem', { name: /Negotiation/ }).click();
  await expect(page.getByRole('region', { name: 'Negotiation' }).getByText(DEAL)).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByRole('region', { name: 'Negotiation' }).getByText(DEAL), 'stage change must persist').toBeVisible();
  expectClean(problems, 'move deal');
});
