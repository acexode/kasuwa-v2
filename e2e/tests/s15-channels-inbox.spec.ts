import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';

// Story: Amaka connects web chat so customers can reach the team, then checks the inbox.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); });
test.afterAll(async () => { await ctx.close(); });

const TAG = Date.now().toString(36);
let chatToken = ''; let visitorSession = '';
const CHANNEL = `Support web chat ${TAG}`;

test('15.1 the inbox opens with nothing selected and Pull next is off while offline', async () => {
  await page.goto(`/${slug}/inbox`);
  await expect(page.getByRole('heading', { name: 'Conversations', level: 1 })).toBeVisible();
  await expect(page.getByText('Pick a conversation')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pull next' })).toBeDisabled();
  expectClean(problems, '15.1');
});

test('15.2 connecting a channel needs a name and a sender', async () => {
  await page.goto(`/${slug}/settings/channels`);
  await page.getByRole('button', { name: 'Connect a channel' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Connect a channel' });
  await dlg.getByRole('radio', { name: 'Web chat' }).click();
  await dlg.getByRole('button', { name: 'Continue' }).click();
  const connect = dlg.getByRole('button', { name: 'Connect', exact: true });
  await expect(connect).toBeDisabled();
  await dlg.getByRole('textbox', { name: 'Name' }).fill(CHANNEL);
  console.log('after name only: connect enabled =', await connect.isEnabled());
  await dlg.getByRole('textbox', { name: 'Number or sender ID' }).fill(`chat-${TAG}`);
  await expect(connect).toBeEnabled();
});

test('15.3 the connected channel is listed', async () => {
  const dlg = page.getByRole('dialog', { name: 'Connect a channel' });
  const created = page.waitForResponse((r) => /channels?\/accounts|channel-accounts|settings\/channels/.test(r.url()) && r.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
  await dlg.getByRole('button', { name: 'Connect', exact: true }).click();
  const cr = await created; chatToken = ((await cr?.json())?.data?.webhookUrl ?? '').split('/').pop() ?? '';
  await expect(page.getByRole('dialog', { name: 'Connect a channel' })).toBeHidden({ timeout: 15000 });
  await expect(page.getByText(CHANNEL).first()).toBeVisible({ timeout: 15000 });
  expectClean(problems, '15.3');
});

test('15.4 a website visitor starts a chat and the team sees it in the inbox', async ({ playwright }) => {
  expect(chatToken).toBeTruthy();
  const api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' });
  const start = await api.post(`/api/v1/public/webchat/${chatToken}/sessions`, { data: { name: `Visitor ${TAG}`, email: `visitor-${TAG}@example.com` } });
  expect(start.status()).toBe(201);
  const session = (await start.json()).data.sessionToken as string;
  visitorSession = session;
  // an empty message is refused
  const empty = await api.post('/api/v1/public/webchat/messages', { headers: { 'x-webchat-session': session }, data: { text: '   ' } });
  expect(empty.status()).toBe(400);
  const sent = await api.post('/api/v1/public/webchat/messages', { headers: { 'x-webchat-session': session }, data: { text: `Hello, my tracker is offline ${TAG}` } });
  expect(sent.status()).toBe(201);
  // a forged session token is refused
  const forged = await api.post('/api/v1/public/webchat/messages', { headers: { 'x-webchat-session': 'nope' }, data: { text: 'hi' } });
  expect([400, 401, 403, 404]).toContain(forged.status());
  await page.goto(`/${slug}/inbox`);
  await page.getByRole('tab', { name: /^All/ }).click();
  await expect(page.getByText(`my tracker is offline ${TAG}`).first()).toBeVisible({ timeout: 20000 });
});

test('15.5 the list names the visitor, and the agent opens the conversation', async () => {
  await expect(page.getByRole('button', { name: `Select conversation with Visitor ${TAG}` })).toBeVisible();
  await page.getByRole('button', { name: `Select conversation with Visitor ${TAG}` }).click();
  await expect(page.getByRole('heading', { name: `Visitor ${TAG}`, level: 2 })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Messages' })).toContainText(`my tracker is offline ${TAG}`);
});

test('15.6 a reply needs text, then appears in the thread', async () => {
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole('textbox', { name: 'Reply' }).fill(`Thanks ${TAG}, we are checking the tracker.`);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByRole('log', { name: 'Messages' })).toContainText(`we are checking the tracker`, { timeout: 15000 });
  expectClean(problems, '15.6');
});

test('15.7 an internal note stays internal (marked as a note)', async () => {
  await page.getByRole('button', { name: 'Internal note' }).click();
  const conv = page.getByRole('region', { name: 'Conversation', exact: true });
  console.log((await conv.ariaSnapshot()).split('\n').slice(-14).join('\n'));
  await conv.getByRole('textbox').fill(`Check firmware ${TAG}`);
  await conv.getByRole('button', { name: /^(Add note|Send|Save note)/ }).first().click();
  await expect(page.getByRole('log', { name: 'Messages' })).toContainText(`Check firmware ${TAG}`, { timeout: 15000 });
  // the visitor sees the reply but never the internal note
  const api = await (await import('@playwright/test')).request.newContext({ baseURL: 'http://localhost:4100' });
  const seen = JSON.stringify(await (await api.get('/api/v1/public/webchat/messages', { headers: { 'x-webchat-session': visitorSession } })).json());
  expect(seen).toContain('we are checking the tracker');
  expect(seen).not.toContain(`Check firmware ${TAG}`);
});

test('15.8 resolving the conversation takes it out of the open list', async () => {
  await page.getByRole('button', { name: /^Resolve/ }).click();
  await expect(page.getByRole('button', { name: `Select conversation with Visitor ${TAG}` })).toBeHidden({ timeout: 15000 });
  expectClean(problems, '15.8');
});
