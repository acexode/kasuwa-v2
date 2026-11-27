import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const shared = (p: string) => fileURLToPath(new URL(`../shared/src/${p}`, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@kasuwa/shared/app-manifest': shared('app-manifest/index.ts'), '@kasuwa/shared': shared('index.ts') } },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
});
