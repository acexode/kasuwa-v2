import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const pkg = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));

export default defineConfig({
  resolve: { alias: { '@kasuwa/shared/app-manifest': pkg('shared/src/app-manifest/index.ts'), '@kasuwa/shared': pkg('shared/src/index.ts'), '@kasuwa/sdk': pkg('sdk/src/index.ts') } },
  test: { environment: 'node', include: ['src/**/*.test.ts'], testTimeout: 30000 },
});
