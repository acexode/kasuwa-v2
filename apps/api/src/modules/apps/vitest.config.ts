import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Own config until @kasuwa/shared exports `./app-manifest`; mirrors apps/api/vitest.config.ts plus aliases.
const at = (p: string) => fileURLToPath(new URL(`../../../../../${p}`, import.meta.url));
const apiRoot = fileURLToPath(new URL('../../../', import.meta.url));

export default defineConfig({
  root: apiRoot,
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } },
    }),
  ],
  resolve: {
    alias: {
      '@kasuwa/shared/app-manifest': at('packages/shared/src/app-manifest/index.ts'),
      '@kasuwa/shared': at('packages/shared/src/index.ts'),
      '@kasuwa/sdk': at('packages/sdk/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 120000,
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    include: ['src/modules/apps/**/*.test.ts'],
    fileParallelism: false,
  },
});
