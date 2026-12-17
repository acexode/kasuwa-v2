import { expect, type Page, type Response } from '@playwright/test';

export type Problems = { console: string[]; pageErrors: string[]; badResponses: string[]; nativeDialogs: string[] };

/** Collects everything a user would never see but that signals a bug. */
export function watch(page: Page): Problems {
  const p: Problems = { console: [], pageErrors: [], badResponses: [], nativeDialogs: [] };
  // Browser-native dialogs are forbidden by CLAUDE.md; dismiss and record them.
  page.on('dialog', (d) => { p.nativeDialogs.push(`${d.type()}: ${d.message().slice(0, 120)}`); void d.dismiss(); });
  page.on('console', (m) => {
    if (m.type() === 'error') p.console.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => p.pageErrors.push(String(e).slice(0, 300)));
  page.on('response', (r: Response) => {
    const u = r.url();
    if (r.status() >= 500 || (r.status() >= 400 && u.includes('/api/v1') && ![401, 404].includes(r.status()))) {
      p.badResponses.push(`${r.status()} ${r.request().method()} ${u.replace(/^https?:\/\/[^/]+/, '')}`);
    }
  });
  return p;
}

export function expectClean(p: Problems, label: string) {
  const all = [...p.nativeDialogs.map((x) => `native dialog: ${x}`), ...p.pageErrors.map((x) => `pageerror: ${x}`), ...p.badResponses.map((x) => `http: ${x}`)];
  expect(all, `${label}: runtime problems`).toEqual([]);
}

/** Unique, obviously-fake account for this run (test domain, localhost only). */
export function newUser(tag: string) {
  const id = `${tag}-${Date.now().toString(36)}`;
  return {
    name: `E2E ${tag}`,
    email: `${id}@test.kasuwa.dev`,
    password: `Pw-${id}-Aa1!`,
    phone: '+2348012345678',
  };
}

export async function signUp(page: Page, u: ReturnType<typeof newUser>) {
  await page.goto('/sign-up');
  await page.getByLabel('Full name').fill(u.name);
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password').fill(u.password);
  await page.getByLabel('Phone number').fill(u.phone);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
}
