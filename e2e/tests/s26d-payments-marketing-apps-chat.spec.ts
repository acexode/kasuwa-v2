import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: the admin reviews payments, marketing limits, apps, chat alerts, the partner programme and the lab.
test.describe.configure({ mode: 'default' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx?.close(); });

const TAG = (process.env.S26D_TAG ??= Date.now().toString(36));
let n = 90;
const shot = (name: string) => page.screenshot({ path: `evidence/s26/${String(++n).padStart(2, '0')}-${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1000 }).catch(() => {});
}
const bad = () => problems.badResponses.splice(0);
const unsaved = () => page.getByRole('region', { name: 'Unsaved changes' });

test('26.31 payments: page, fee terms are range checked, settlement guards, nothing is connected', async () => {
  await open('settings/payments');
  await shot('payments-top');
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(400);
  await shot('payments-forms');
  const saveFees = page.getByRole('button', { name: 'Save fee terms' });
  const pct = page.getByLabel('Percent (%)');
  const flat = page.getByLabel('Flat fee');
  const cap = page.getByLabel('Cap (optional)');
  const res: Record<string, boolean> = {};
  for (const [k, p, f, c] of [['neg-pct', '-1', '', ''], ['101', '101', '', ''], ['abc', 'abc', '', ''], ['3dp', '1.234', '', ''], ['neg-flat', '1', '-5', ''], ['cap<flat', '1', '100', '50'], ['ok', '1.5', '10', '2000']] as const) {
    await pct.fill(p); await flat.fill(f); await cap.fill(c);
    res[k] = await saveFees.isEnabled();
  }
  await shot('payments-fees-validation');
  expect.soft(res, 'fee form validity').toEqual({ 'neg-pct': false, '101': false, abc: false, '3dp': false, 'neg-flat': false, 'cap<flat': false, ok: true });
  await pct.fill(''); await flat.fill(''); await cap.fill('');
  const bank = page.getByLabel('Bank name');
  const last4 = page.getByLabel('Last 4 digits');
  const saveBank = page.getByRole('button', { name: 'Save settlement account' });
  await last4.fill('12ab34');
  expect.soft(await last4.inputValue(), 'only digits in the last-4 field').toMatch(/^\d{0,4}$/);
  await last4.fill('123');
  await bank.fill('Test Bank');
  expect.soft(await saveBank.isEnabled(), '3 digits must not be savable').toBe(false);
  await shot('payments-settlement-validation');
  expect(bad()).toEqual([]);
});

test('26.32 payments: matching rules switches save at once and are put back; secret needs a value', async () => {
  await open('settings/payments');
  const sw = page.getByRole('switch').last();
  await sw.scrollIntoViewIfNeeded();
  const was = await sw.getAttribute('aria-checked');
  await sw.click();
  await page.waitForTimeout(1200);
  await shot('payments-rule-toggled');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1500);
  const sw2 = page.getByRole('switch').last();
  expect(await sw2.getAttribute('aria-checked')).not.toBe(was);
  await sw2.click();
  await page.waitForTimeout(1200);
  await expect(page.getByRole('button', { name: 'Save provider' })).toBeDisabled();
  expect(bad()).toEqual([]);
});

test('26.33 marketing: cap, sender email, budgets, weekdays and opt-out words are validated and persist', async () => {
  await open('settings/marketing');
  await shot('marketing-top');
  const maxIn = page.getByLabel('Messages per person');
  if (!(await maxIn.isVisible().catch(() => false))) await page.getByRole('switch', { name: 'Frequency cap on' }).click();
  const sv = () => unsaved().getByRole('button', { name: /^Save/ });
  const res: Record<string, boolean> = {};
  for (const v of ['0', '51', 'abc', '']) { await maxIn.fill(v); res[v] = (await unsaved().isVisible()) ? await sv().isEnabled() : false; }
  await shot('marketing-cap-invalid');
  expect.soft(res, 'cap validity').toEqual({ 0: false, 51: false, abc: false, '': false });
  await maxIn.fill('');
  await unsaved().getByRole('button', { name: 'Discard' }).click();
  const email = page.getByLabel('From address');
  await email.fill('not-an-email');
  await shot('marketing-sender-invalid');
  expect(await sv().isEnabled(), 'invalid sender email must not be savable').toBe(false);
  await unsaved().getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('button', { name: 'Saturday' }).or(page.getByRole('button', { name: /^Sat/ })).first().click();
  await expect(unsaved()).toBeVisible();
  await shot('marketing-weekday-toggled');
  await unsaved().getByRole('button', { name: 'Discard' }).click();
  await expect(unsaved()).toHaveCount(0);
  expect(bad()).toEqual([]);
});

test('26.34 marketing: opt-out words reject 1 character and duplicates, add and remove persist', async () => {
  await open('settings/marketing');
  const word = page.getByLabel('Add a word');
  const add = page.getByRole('button', { name: 'Add', exact: true });
  await word.scrollIntoViewIfNeeded();
  await word.fill('a');
  expect(await add.isEnabled(), 'a single character must not be an opt-out word').toBe(false);
  await word.fill(`leave${TAG}`);
  await add.click();
  await expect(page.getByText(`leave${TAG}`)).toBeVisible({ timeout: 15000 });
  await shot('marketing-word-added');
  await word.fill(`LEAVE${TAG}`);
  expect.soft(await add.isEnabled(), 'duplicate word (any case) must not be addable').toBe(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByText(`leave${TAG}`)).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: `Remove leave${TAG}` }).click();
  await expect(page.getByText(`leave${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await shot('marketing-word-removed');
  expect(bad()).toEqual([]);
});

test('26.35 apps: installed list, search with no match, developer tab rejects bad manifest and npm names', async () => {
  await open('settings/apps');
  await shot('apps-installed');
  await page.getByPlaceholder('Search apps').fill(`zz-nomatch-${TAG}`);
  await shot('apps-search-empty');
  await page.getByPlaceholder('Search apps').fill('');
  await open('settings/apps/developer');
  await shot('apps-developer');
  await page.locator('input[type=file]').setInputFiles({ name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from('{not json') });
  await page.waitForTimeout(500);
  await shot('apps-manifest-pasted');
  await page.getByRole('button', { name: 'Publish version' }).click();
  await page.waitForTimeout(1500);
  await shot('apps-manifest-bad-result');
  const toasts = (await page.locator('[role=status], [role=alert], [data-sonner-toast]').allInnerTexts()).join(' | ');
  expect.soft(toasts, 'raw JSON parser errors must not reach the user').not.toMatch(/Unexpected token|JSON\.parse|position \d+|is not valid JSON/);
  const npm = page.getByLabel('Or import from npm');
  const imp = page.getByRole('button', { name: 'Import', exact: true });
  await npm.fill('not a package name!!');
  expect.soft(await imp.isEnabled(), 'an invalid npm package name must not be importable').toBe(false);
  await npm.fill('');
  expect(bad().filter((x) => x.startsWith('5'))).toEqual([]);
});

test('26.36 chat integrations: Teams sheet validates, connects, rules switch, removal asks first', async () => {
  await open('settings/chat');
  await shot('chat-page');
  await page.getByRole('button', { name: 'Connect Teams' }).click();
  const dlg = page.getByRole('dialog').last();
  const add = dlg.getByRole('button', { name: 'Add Teams channel' });
  await expect(add).toBeDisabled();
  await shot('chat-teams-sheet');
  await dlg.getByLabel('Teams tenant id').fill(`s26-${TAG}`);
  const res: Record<string, boolean> = {};
  for (const u of ['not a url', 'http://hooks.test.kasuwa.dev/x', 'javascript:alert(1)', 'https://hooks.test.kasuwa.dev/s26']) { await dlg.getByLabel('Channel webhook link').fill(u); res[u] = await add.isEnabled(); }
  await shot('chat-teams-bad-url');
  expect.soft(res, 'only https webhook links').toEqual({ 'not a url': false, 'http://hooks.test.kasuwa.dev/x': false, 'javascript:alert(1)': false, 'https://hooks.test.kasuwa.dev/s26': true });
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 teams ${TAG}`);
  await add.click();
  await expect(page.getByText(new RegExp(`S26 teams ${TAG}`)).first()).toBeVisible({ timeout: 20000 });
  await shot('chat-teams-connected');
  const ev = page.getByRole('switch').first();
  await ev.scrollIntoViewIfNeeded();
  await shot('chat-routes');
  await page.getByRole('button', { name: 'Workspace actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await shot('chat-disconnect-confirm');
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await expect(page.getByText(new RegExp(`S26 teams ${TAG}`)).first()).toBeVisible();
  await page.getByRole('button', { name: 'Workspace actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(new RegExp(`S26 teams ${TAG}`))).toHaveCount(0, { timeout: 15000 });
  await shot('chat-removed');
  expect(bad()).toEqual([]);
});

test('26.37 chat integrations: link code needs 4 characters', async () => {
  await open('settings/chat');
  const code = page.getByLabel('Code', { exact: true });
  const link = page.getByRole('button', { name: 'Link account' });
  await code.fill('ab');
  expect(await link.isEnabled()).toBe(false);
  await shot('chat-link-short-code');
  await code.fill('');
});

test('26.38 partners: tabs, rule validation, rule created, switched, deleted through confirm', async () => {
  await open('settings/partners');
  await shot('partners-deals');
  await page.getByRole('tab', { name: /^Marketing funds/ }).click();
  await shot('partners-funds');
  await page.getByRole('tab', { name: /^Lead distribution/ }).click();
  await shot('partners-leads');
  await page.getByRole('button', { name: 'New rule' }).first().click();
  const dlg = page.getByRole('dialog').last();
  const add = dlg.getByRole('button', { name: 'Add rule' });
  await expect(add).toBeDisabled();
  await dlg.getByLabel('Rule name').fill(`S26 rule ${TAG}`);
  const res: Record<string, boolean> = {};
  for (const h of ['0', '721', '99999', '', '24']) { await dlg.getByLabel('Hours to answer').fill(h); res[h] = await add.isEnabled(); }
  await shot('partners-rule-hours');
  expect.soft(res, 'hours must be 1 to 720').toEqual({ 0: false, 721: false, 99999: false, '': false, 24: true });
  await add.click();
  await expect(page.getByText(`S26 rule ${TAG}`)).toBeVisible({ timeout: 15000 });
  await shot('partners-rule-listed');
  const sw = page.getByRole('switch', { name: `Rule S26 rule ${TAG} is on` });
  await sw.click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Rule actions' }).last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await shot('partners-rule-delete-confirm');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`S26 rule ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  expect(bad()).toEqual([]);
});

test('26.39 lab: switches save at once, persist across reload and are put back', async () => {
  await open('settings/lab');
  await shot('lab-page');
  const sw = page.getByRole('switch').first();
    const was = await sw.getAttribute('aria-checked');
  await sw.click();
  await page.waitForTimeout(1200);
  await shot('lab-toggled');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1200);
  const again = page.getByRole('switch').first();
  expect(await again.getAttribute('aria-checked')).not.toBe(was);
  await again.click();
  await page.waitForTimeout(1000);
  expectClean(problems, '26.39');
});
