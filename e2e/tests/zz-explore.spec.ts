import { test } from '@playwright/test';
import { openSession } from './support-session';
test('explore', async ({ browser }) => {
  const { page, slug } = await openSession(browser);
  for (const path of (process.env.E2E_PATHS ?? '').split(',')) {
    await page.goto(`/${slug}/${path}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(800);
    console.log(`\n##### ${path}\n` + (await page.locator('main').ariaSnapshot().catch(() => 'no main')).slice(0, 2500));
  }
});
