import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { openSession } from './support-session';
import { expectClean, type Problems } from './support';
import { TAG, snap, openPage, counter } from './s27-support';

// Story: Amaka builds a shop assistant bot, tests the conversation in the preview, then takes it live.
test.describe.configure({ mode: 'serial' });
let ctx: BrowserContext; let page: Page; let problems: Problems; let slug: string;
const BOT = `Shop helper ${TAG}`;
test.beforeAll(async ({ browser }) => { ({ ctx, page, problems, slug } = await openSession(browser)); counter(50); });
test.afterAll(async () => { await ctx.close(); });

test('27.20 create the bot and open its builder', async () => {
  await openPage(page, slug, 'chatbots');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(BOT);
  await page.getByRole('button', { name: 'Create bot' }).click();
  await expect(page.getByText(BOT).first()).toBeVisible({ timeout: 15000 });
  await page.getByText(BOT).first().click();
  await expect(page.getByRole('heading', { name: BOT })).toBeVisible({ timeout: 30000 });
  await snap(page, 'bot-empty-builder');
});

test('27.21 an empty flow cannot go live', async () => {
  await page.getByRole('button', { name: 'Go live' }).click();
  await page.waitForTimeout(2500);
  await snap(page, 'bot-go-live-empty-refused');
  const status = await page.getByText(/^(Draft|Live|Off)$/).first().innerText();
  expect(status, 'a flow with no start step must not be allowed to go live').toBe('Draft');
  problems.badResponses.length = 0; // the 422 is the expected refusal
});

const step = () => page.getByRole('complementary');
const addStep = async (type: string) => {
  await page.getByRole('button', { name: 'Insert a step' }).last().click();
  await page.getByRole('menuitem', { name: type, exact: true }).click();
  await expect(step().getByText(`Step · ${type}`)).toBeVisible({ timeout: 10000 });
};

test('27.22 build the flow: welcome, ask the order number, offer a menu', async () => {
  await addStep('Message');
  await step().getByRole('textbox', { name: 'Message' }).fill('Welcome to Kasuwa Shop! I can help with your order.');
  await addStep('Question');
  await step().getByRole('textbox', { name: 'Message' }).fill('What is your order number?');
  await step().getByRole('textbox', { name: 'Variable' }).fill('orderNo');
  await addStep('Buttons');
  await step().getByRole('textbox', { name: 'Message' }).fill('What would you like to do?');
  await step().getByRole('textbox', { name: 'Button 1' }).fill('Track my order');
  await step().getByRole('textbox', { name: 'Button 2' }).fill('Talk to a person');
  const inserts = page.getByRole('button', { name: 'Insert a step' });
  await expect(inserts).toHaveCount(5);
  // second branch: hand over to an agent; first branch: confirm and end
  await inserts.nth(4).click();
  await page.getByRole('menuitem', { name: 'Hand off', exact: true }).click();
  await step().getByRole('textbox', { name: 'Message' }).fill('Connecting you to a team member now.');
  await inserts.nth(3).click();
  await page.getByRole('menuitem', { name: 'Message', exact: true }).click();
  await step().getByRole('textbox', { name: 'Message' }).fill('Thanks! Your order is on its way.');
  await expect(page.getByText('Chatbot · 5 steps')).toBeVisible();
  await snap(page, 'bot-flow-built', true);
});

test('27.23 saving keeps the flow; a reload shows the same steps', async () => {
  await page.getByRole('button', { name: 'Save flow' }).click();
  await expect(page.getByRole('button', { name: 'Save flow' })).toBeDisabled({ timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: BOT })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Chatbot · 5 steps')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('bot-node-message_1')).toContainText('Welcome to Kasuwa Shop!');
  await snap(page, 'bot-flow-saved', true);
  const warn = await page.getByRole('alert').allInnerTexts();
  expect(warn.join(' '), 'a complete flow shows no start-node warning').not.toMatch(/no start node/i);
  expectClean(problems, '27.23');
});

const phone = () => page.getByTestId('bot-preview');
const say = async (text: string) => {
  const box = page.getByRole('textbox', { name: 'Customer replies' });
  await expect(box).toBeEnabled({ timeout: 15000 });
  await box.fill(text);
  await box.press('Enter');
};

test('27.24 preview: the customer is welcomed and asked for the order number', async () => {
  await page.getByRole('tab', { name: 'Preview' }).click();
  await expect(phone()).toContainText('Welcome to Kasuwa Shop!', { timeout: 15000 });
  await expect(phone()).toContainText('What is your order number?');
  await snap(page, 'bot-preview-welcome');
});

test('27.25 preview: the order number is kept, the menu appears and Track my order finishes', async () => {
  await say('ORD-1001');
  await expect(phone()).toContainText('What would you like to do?', { timeout: 15000 });
  await expect(phone()).toContainText('Track my order');
  await expect(phone()).toContainText('Talk to a person');
  await snap(page, 'bot-preview-menu');
  await say('Track my order');
  await expect(phone()).toContainText('Your order is on its way', { timeout: 15000 });
  await snap(page, 'bot-preview-finished');
  await page.getByRole('tab', { name: /Test log/ }).click();
  await expect(page.getByRole('list', { name: 'Test transcript' })).toContainText('Finished');
  await snap(page, 'bot-test-log');
  await expect(page.getByRole('list', { name: 'Test transcript' })).toContainText('ORD-1001');
});

test('27.26 preview: restart, then Talk to a person hands off to an agent', async () => {
  await page.getByRole('tab', { name: 'Preview' }).click();
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(phone()).toContainText('What is your order number?', { timeout: 15000 });
  await say('ORD-2002');
  await say('Talk to a person');
  await expect(phone()).toContainText('Connecting you to a team member now.', { timeout: 15000 });
  await snap(page, 'bot-preview-handoff');
  await page.getByRole('tab', { name: /Test log/ }).click();
  await expect(page.getByRole('list', { name: 'Test transcript' })).toContainText('Handed off to an agent');
  await snap(page, 'bot-log-handoff');
  await page.getByRole('tab', { name: 'Preview' }).click();
});

test('27.27 preview: an unrecognised menu answer does not crash the bot', async () => {
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(phone()).toContainText('What is your order number?', { timeout: 15000 });
  await say('ORD-3003');
  await say('banana');
  await page.waitForTimeout(2000);
  await snap(page, 'bot-preview-unrecognised');
  await expect(phone()).not.toContainText(/undefined|error|TypeError/i);
  // still waiting for a valid answer: the customer can then pick properly
  await say('Track my order');
  await expect(phone()).toContainText('Your order is on its way', { timeout: 15000 });
  expectClean(problems, '27.27');
});

test('27.28 the bot goes live, shows Live after a reload, and can be turned off', async () => {
  await page.getByRole('button', { name: 'Go live' }).click();
  await expect(page.getByText('Live', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: BOT })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();
  await snap(page, 'bot-live');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Off', { exact: true }).first()).toBeVisible({ timeout: 15000 });
  await openPage(page, slug, 'chatbots');
  await expect(page.getByText(BOT).first()).toBeVisible();
  await snap(page, 'bot-list-off');
  expectClean(problems, '27.28');
});
