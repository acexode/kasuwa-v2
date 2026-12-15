import { type Page, type BrowserContext, type Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { watch } from './support';

export const session = () =>
  JSON.parse(readFileSync('results-session.json', 'utf8')) as { slug: string; email: string; password: string };

export async function openSession(browser: Browser) {
  const s = session();
  const ctx: BrowserContext = await browser.newContext();
  const page: Page = await ctx.newPage();
  const problems = watch(page);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.includes('sign-in'), { timeout: 30_000 });
  return { ctx, page, problems, slug: s.slug };
}
