import { test } from '@playwright/test';
import { openSession } from './support-session';
// E2E_PATHS=a,b  ; optional E2E_CLICK="a::New segment" clicks the button/link by name then dumps the page (body incl. dialogs)
test('explore', async ({ browser }) => {
  test.setTimeout(300000);
  const { page, slug } = await openSession(browser);
  for (const path of (process.env.E2E_PATHS ?? '').split(',')) {
    await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' });
    await page.locator('h1').first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(800);
    const click = (process.env.E2E_CLICK ?? '').split('||').find((c) => c.startsWith(path + '::'))?.split('::')[1];
    if (click) { await page.getByRole('button', { name: click }).or(page.getByRole('link', { name: click })).first().click(); await page.waitForTimeout(1500); }
    console.log(`\n##### ${path}${click ? ' > ' + click : ''}  url=${page.url()}\n` + (await page.locator(click ? 'body' : 'main').ariaSnapshot().catch(() => 'none')).slice(0, 3500));
  }
});
