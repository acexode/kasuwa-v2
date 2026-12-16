import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: after a ticket is solved Amaka asks for feedback, then books a review meeting.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
const SURVEY = `Support CSAT ${TAG}`;
const EVENT = `Quarterly review ${TAG}`;

test('14.1 a survey needs a name; the question is optional', async () => {
  await page.goto(`/${slug}/surveys`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  const direct = page.getByRole('button', { name: 'New survey' });
  if (await direct.count()) await direct.first().click();
  else { await page.getByRole('button', { name: 'Switch survey' }).click(); await page.getByRole('menuitem', { name: /New survey/ }).click(); }
  const dlg = page.getByRole('dialog', { name: 'New survey' });
  const create = dlg.getByRole('button', { name: 'Create survey' });
  await expect(create).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(SURVEY);
  await expect(create).toBeEnabled();
  // the question is optional (a standard one is used when blank); a custom one is accepted too
  await dlg.getByRole('textbox', { name: 'Question' }).fill('How did we do?');
  await expect(create).toBeEnabled();
});

test('14.2 the survey is created and selectable', async () => {
  await page.getByRole('dialog', { name: 'New survey' }).getByRole('button', { name: 'Create survey' }).click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15000 });
  await expect(page.getByText(SURVEY).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '14.2');
});

test('14.3 an event needs title, start and end before it can be saved', async () => {
  await page.goto(`/${slug}/calendar`);
  await page.getByRole('button', { name: 'New event' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'New event' });
  const save = dlg.getByRole('button', { name: 'Save and invite' });
  await expect(save).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Title' }).fill(EVENT);
  await expect(save).toBeDisabled();
  const pick = async (which: 'Starts' | 'Ends', day: string) => {
    await dlg.getByRole('button', { name: which }).click();
    await page.getByRole('gridcell', { name: day }).last().click();
    await dlg.getByRole('heading', { name: 'New event' }).click(); // click away closes the picker
  };
  await pick('Starts', 'Tue Dec 22 2026');
  // the end follows the start (an hour later), so the form is complete
  await expect(save).toBeEnabled();
  await pick('Ends', 'Mon Dec 21 2026');
  // end before start must not be saveable, and says why
  await expect(save).toBeDisabled();
  await expect(dlg.getByText('The end must be after the start.')).toBeVisible();
  // picking the start already moves the end to an hour later, so the form is valid again after re-picking start
  await pick('Starts', 'Wed Dec 23 2026');
  await expect(save).toBeEnabled();
});

test('14.4 the saved event shows on the calendar', async () => {
  const dlg = page.getByRole('dialog', { name: 'New event' });
  const resp = page.waitForResponse((r) => /calendar\/events/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
  await dlg.getByRole('button', { name: 'Save and invite' }).click();
  const r = await resp; console.log('EVENT POST', r?.status(), (await r?.text())?.slice(0, 300));
  await expect(page.getByRole('dialog', { name: 'New event' })).toBeHidden({ timeout: 15000 });
  await expect(page.getByText(EVENT).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '14.4');
});
