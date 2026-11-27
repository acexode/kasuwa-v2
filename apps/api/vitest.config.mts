import { resolve } from 'node:path';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } },
    }),
  ],
  resolve: {
    alias: { '@kasuwa/shared': resolve(process.cwd(), '../../packages/shared/src/index.ts') },
  },
  test: {
    environment: 'node',
    globals: false,
    testTimeout: 30000,
    hookTimeout: 120000,
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Integration tests share one database; run files serially within a worker.
    fileParallelism: false,
  },
});
