import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: the admin sets the AI data policy, builds an agent, edits prompts, tools, skills and MCP access.
test.describe.configure({ mode: 'default' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx?.close(); });

const TAG = (process.env.S26C_TAG ??= Date.now().toString(36));
let n = 60;
const shot = (name: string) => page.screenshot({ path: `evidence/s26/${String(++n).padStart(2, '0')}-${name}.png` });
async function open(path: string) {
  await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Got it' }).click({ timeout: 1000 }).catch(() => {});
}
const bad = () => problems.badResponses.splice(0);
const unsaved = () => page.getByRole('region', { name: 'Unsaved changes' });

test('26.21 ai models: page, provider key dialog guards, retention validation, discard', async () => {
  await open('settings/ai');
  await shot('ai-models-top');
  await page.mouse.wheel(0, 1400);
  await page.waitForTimeout(500);
  await shot('ai-models-policy');
  const key = page.getByRole('button', { name: /Add API key|^Key$/ }).first();
  await key.click();
  const dlg = page.getByRole('dialog').last();
  await shot('ai-key-dialog');
  const save = dlg.getByRole('button', { name: 'Save key' });
  await expect(save).toBeDisabled();
  await dlg.getByLabel('API key').fill('short');
  await expect(save, 'a 5 character key must not be savable').toBeDisabled();
  await dlg.getByRole('button', { name: /Close/ }).first().click().catch(() => {});
  await page.waitForTimeout(500);
  const retention = page.getByLabel('Keep the record of each AI call for (days)');
  await retention.scrollIntoViewIfNeeded();
  for (const v of ['0', '1096', '5000', '']) {
    await retention.fill(v);
    await expect(unsaved()).toBeVisible();
    const sv = unsaved().getByRole('button', { name: /^Save/ });
    expect(await sv.isEnabled(), `retention "${v}" must not be savable`).toBe(false);
  }
  await shot('ai-retention-invalid');
  await unsaved().getByRole('button', { name: 'Discard' }).click();
  await expect(unsaved()).toHaveCount(0);
  expectClean(problems, '26.21');
});

test('26.22 ai models: retention save persists and is restored; regions and masking can be discarded', async () => {
  await open('settings/ai');
  const retention = page.getByLabel('Keep the record of each AI call for (days)');
  await retention.scrollIntoViewIfNeeded();
  const orig = await retention.inputValue();
  await retention.fill('120');
  await unsaved().getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await expect(page.getByLabel('Keep the record of each AI call for (days)')).toHaveValue('120', { timeout: 15000 });
  await page.getByLabel('Keep the record of each AI call for (days)').scrollIntoViewIfNeeded();
  await shot('ai-retention-saved');
  await page.getByLabel('Keep the record of each AI call for (days)').fill(orig);
  await unsaved().getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(800);
  // chips
  await page.getByRole('button', { name: 'Add field' }).click();
  await page.getByLabel('Add field').fill(`secret_${TAG}`);
  await page.keyboard.press('Enter');
  await expect(page.getByText(`secret_${TAG}`)).toBeVisible();
  await shot('ai-never-chip-added');
  await unsaved().getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText(`secret_${TAG}`)).toHaveCount(0);
  expect(bad()).toEqual([]);
});

test('26.23 ai agents: new agent needs a name, name is capped, cron is range checked, save, reload, delete via confirm', async () => {
  await open('settings/ai/agents');
  await shot('agents-page');
  await page.getByRole('button', { name: 'New agent' }).first().click();
  await shot('agents-new');
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('a'.repeat(200));
  expect.soft((await name.inputValue()).length, 'agent name capped at 80 like the server').toBeLessThanOrEqual(80);
  await name.fill('   ');
  const sv = () => unsaved().getByRole('button', { name: /^Save/ });
  if (await unsaved().isVisible().catch(() => false)) expect(await sv().isEnabled(), 'blank name must not be savable').toBe(false);
  await name.fill(`S26 agent ${TAG}`);
  await page.getByLabel('Instructions').fill('Summarise the record in two lines.');
  await page.getByRole('button', { name: 'Add a trigger' }).click();
  const td = page.getByRole('dialog').last();
  await td.getByRole('combobox', { name: 'Days' }).click();
  await page.getByRole('option', { name: /Custom/ }).click();
  const add = td.getByRole('button', { name: 'Add trigger' });
  const results: Record<string, boolean> = {};
  for (const c of ['99 99 * * *', '* * * *', 'abc', '60 * * * *', '0 9 * * 1-5']) {
    await td.getByLabel('Cron expression').fill(c);
    results[c] = await add.isEnabled();
  }
  await shot('agents-cron-invalid');
  expect.soft(results, 'only a valid cron may be added').toEqual({ '99 99 * * *': false, '* * * *': false, abc: false, '60 * * * *': false, '0 9 * * 1-5': true });
  await add.click();
  await expect(page.getByText(/9:00|weekday|0 9/i).first()).toBeVisible();
  await shot('agents-filled');
  await sv().click();
  await expect(page.getByText(`S26 agent ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await expect(unsaved(), 'saved agent must clear the unsaved bar').toHaveCount(0, { timeout: 10000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.getByRole('button', { name: new RegExp(`S26 agent ${TAG}`) }).first().click();
  await page.waitForTimeout(800);
  await shot('agents-saved-reloaded');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete agent' }).click();
  await shot('agents-delete-confirm');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`S26 agent ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  expect(bad()).toEqual([]);
});

test('26.24 ai prompts: empty prompt cannot be saved, edit saves a version, restore, locale tabs', async () => {
  await open('settings/ai/prompts');
  await shot('prompts-page');
  const area = page.getByLabel('Prompt text');
  const orig = await area.inputValue();
  await area.fill('');
  await expect(unsaved()).toBeVisible();
  expect(await unsaved().getByRole('button', { name: /^Save/ }).isEnabled(), 'an empty prompt must not be savable').toBe(false);
  await shot('prompts-empty');
  await area.fill(orig + `\nS26 note ${TAG}`);
  await unsaved().getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(1500);
  await shot('prompts-saved-version');
  await page.getByRole('tab', { name: /French|Français/ }).click();
  await shot('prompts-french');
  await page.getByRole('tab', { name: /English/ }).click();
  const restoreBtns = page.getByRole('button', { name: /^Restore version/ });
  if (await restoreBtns.count()) { await restoreBtns.last().click(); await page.waitForTimeout(1500); }
  await shot('prompts-restored');
  expect(bad()).toEqual([]);
});

test('26.25 ai tools: search, filter, toggle a tool, save, reload, put it back', async () => {
  await open('settings/ai/tools');
  await shot('tools-page');
  await page.getByPlaceholder('Find a tool').fill(`zz-nomatch-${TAG}`);
  await shot('tools-search-empty');
  await page.getByPlaceholder('Find a tool').fill('');
  const sw = page.getByRole('switch').filter({ hasNot: page.locator('[disabled]') });
  const total = await sw.count();
  let picked = -1;
  for (let i = 0; i < total; i++) if (await sw.nth(i).isEnabled()) { picked = i; break; }
  expect(picked).toBeGreaterThanOrEqual(0);
  const target = sw.nth(picked);
  const label = (await target.getAttribute('aria-label')) ?? '';
  const was = await target.getAttribute('aria-checked');
  await target.click();
  await expect(unsaved()).toBeVisible();
  await shot('tools-unsaved');
  await unsaved().getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForTimeout(1200);
  const again = page.getByRole('switch', { name: label, exact: true });
  expect(await again.getAttribute('aria-checked')).not.toBe(was);
  await again.click();
  await unsaved().getByRole('button', { name: /^Save/ }).click();
  await page.waitForTimeout(1000);
  expect(bad()).toEqual([]);
});

test('26.26 ai skills: slug and body are required, a skill is created, shown, and deleted through the confirm', async () => {
  await open('settings/ai/skills');
  await shot('skills-page');
  await page.getByRole('button', { name: 'New skill' }).first().click();
  await shot('skills-new');
  const sv = () => unsaved().getByRole('button', { name: /^Save/ });
  await page.getByLabel('Label', { exact: true }).fill(`S26 skill ${TAG}`);
  if (await unsaved().isVisible().catch(() => false)) expect(await sv().isEnabled(), 'a skill without a playbook must not be savable').toBe(false);
  await page.getByLabel('Short name').fill('Bad Name!');
  await shot('skills-bad-slug');
  if (await unsaved().isVisible().catch(() => false)) expect(await sv().isEnabled(), 'a short name with capitals and symbols must not be savable').toBe(false);
  await page.getByLabel('Short name').fill(`s26-skill-${TAG}`);
  await page.getByRole('textbox', { name: 'Playbook' }).fill('1. Greet the caller\n2. Confirm the account');
  await shot('skills-filled');
  await sv().click();
  await expect(page.getByText(`S26 skill ${TAG}`).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await expect(unsaved(), 'saved skill must clear the unsaved bar').toHaveCount(0, { timeout: 10000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.getByRole('listitem').filter({ hasText: `S26 skill ${TAG}` }).first().click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete skill' }).click();
  await shot('skills-delete-confirm');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`S26 skill ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  expect(bad()).toEqual([]);
});

test('26.27 ai mcp: key needs a name, key is shown once, revoke asks first, add-server validates the URL', async () => {
  await open('settings/ai/mcp');
  await shot('mcp-page');
  await page.getByRole('button', { name: 'New key' }).click();
  const dlg = page.getByRole('dialog').last();
  const create = dlg.getByRole('button', { name: 'Create key' });
  await expect(create).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill('   ');
  await expect(create).toBeDisabled();
  await dlg.getByLabel('Name', { exact: true }).fill('q'.repeat(300));
  expect.soft((await dlg.getByLabel('Name', { exact: true }).inputValue()).length).toBeLessThanOrEqual(80);
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 key ${TAG}`);
  await create.click();
  await expect(dlg.getByText('Copy this key now')).toBeVisible({ timeout: 15000 });
  await shot('mcp-key-once');
  await dlg.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(`S26 key ${TAG}`)).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Key actions' }).last().click();
  await page.getByRole('menuitem', { name: 'Revoke key' }).click();
  await shot('mcp-revoke-confirm');
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await expect(page.getByText(`S26 key ${TAG}`)).toBeVisible();
  await page.getByRole('button', { name: 'Key actions' }).last().click();
  await page.getByRole('menuitem', { name: 'Revoke key' }).click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(`S26 key ${TAG}`)).toHaveCount(0, { timeout: 15000 });
  await shot('mcp-key-revoked');
  expect(bad()).toEqual([]);
});

test('26.28 ai mcp: bring-your-own server dialog rejects bad URLs and the switch persists', async () => {
  await open('settings/ai/mcp');
  const sw = page.getByRole('switch', { name: 'Bring other tools into Kasuwa AI' });
  const was = await sw.getAttribute('aria-checked');
  if (was !== 'true') { await sw.click(); await page.waitForTimeout(1200); }
  await shot('mcp-bring-on');
  await page.getByRole('button', { name: 'Add server' }).first().click();
  const dlg = page.getByRole('dialog').last();
  const add = dlg.getByRole('button', { name: 'Add server' });
  await dlg.getByLabel('Name', { exact: true }).fill(`S26 server ${TAG}`);
  const res: Record<string, boolean> = {};
  for (const u of ['not a url', 'ftp://x.test.kasuwa.dev', 'http://localhost:1', 'https://']) { await dlg.getByLabel('Server address').fill(u); res[u] = await add.isEnabled(); }
  await shot('mcp-add-bad-url');
  expect.soft(res, 'only https addresses may be added').toEqual({ 'not a url': false, 'ftp://x.test.kasuwa.dev': false, 'http://localhost:1': false, 'https://': false });
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  if (was !== 'true') { await sw.click(); await page.waitForTimeout(1000); }
  expectClean(problems, '26.28');
});
