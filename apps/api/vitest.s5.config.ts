import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Pure (no database) tests for the S5 modules: `npx vitest run -c vitest.s5.config.ts`.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' }, jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  resolve: { alias: { '@kasuwa/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) } },
  test: { environment: 'node', testTimeout: 30000, include: ['src/modules/{workflows,approvals,webhooks,logic-functions}/**/*.test.ts'], exclude: ['**/rls.test.ts', '**/*.int.test.ts', '**/node_modules/**'] },
});
