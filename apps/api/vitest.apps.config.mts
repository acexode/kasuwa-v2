import { resolve } from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Apps module tests: the core config plus an alias for the SDK (resolved to source, no build needed).
const root = resolve(process.cwd(), '../..');

export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } },
    }),
  ],
  resolve: { alias: { '@kasuwa/shared': resolve(root, 'packages/shared/src/index.ts'), '@kasuwa/sdk': resolve(root, 'packages/sdk/src/index.ts') } },
  test: {
    environment: 'node', testTimeout: 30000, hookTimeout: 120000,
    globalSetup: ['./test/global-setup.ts'], setupFiles: ['./test/setup-env.ts'],
    include: ['src/modules/apps/**/*.test.ts'], fileParallelism: false,
  },
});
