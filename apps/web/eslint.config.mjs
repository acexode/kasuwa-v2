import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(js.configs.recommended, ...tseslint.configs.recommended, {
  ignores: ['.next/**', 'dist/**', 'next-env.d.ts'],
  rules: { '@typescript-eslint/no-explicit-any': 'error' },
});
