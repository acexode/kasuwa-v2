import { type Page } from '@playwright/test';

export const TAG = process.env.S25_TAG ?? Date.now().toString(36);
let n = 0;
/** Numbered evidence screenshot at 1440x900 under evidence/s25. */
export async function snap(page: Page, name: string, fullPage = false) {
  n += 1;
  await page.screenshot({ path: `evidence/s25/${String(n).padStart(2, '0')}-${name}.png`, fullPage });
}
export function counter(start: number) { n = start; }
export async function openPage(page: Page, slug: string, path: string) {
  for (let a = 0; a < 3; a++) {
    const ok = await page.goto(`/${slug}/${path}`, { waitUntil: 'domcontentloaded' }).then(() => true, () => false);
    if (ok) break;
    await page.waitForTimeout(4000);
  }
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
}
