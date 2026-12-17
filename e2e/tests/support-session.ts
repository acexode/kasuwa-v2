import { type Page, type BrowserContext, type Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { watch } from './support';

export const session = () =>
  JSON.parse(readFileSync('results-session.json', 'utf8')) as { slug: string; email: string; password: string };

export async function openSession(browser: Browser, opts: { videoDir?: string } = {}) {
  const s = session();
  const ctx: BrowserContext = await browser.newContext(opts.videoDir ? { recordVideo: { dir: opts.videoDir, size: { width: 1280, height: 720 } }, viewport: { width: 1280, height: 720 } } : {});
  const page: Page = await ctx.newPage();
  const problems = watch(page);
  // Dev-mode hydration can lag; if the first submit is swallowed, try once more.
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.goto('/sign-in', { waitUntil: 'networkidle' }).catch(() => {});
    await page.getByLabel('Email').fill(s.email);
    await page.getByLabel('Password').fill(s.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const ok = await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 20_000 }).then(() => true, () => false);
    if (ok) break;
    if (attempt === 2) throw new Error('could not sign in after 3 attempts');
  }
  return { ctx, page, problems, slug: s.slug };
}
