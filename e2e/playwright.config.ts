import { defineConfig } from '@playwright/test';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';

// Reuse the Chromium already cached on this machine instead of downloading one.
const cached = `${homedir()}/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe`;

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3100',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: existsSync(cached) ? { executablePath: cached } : {},
  },
  outputDir: 'results',
});
