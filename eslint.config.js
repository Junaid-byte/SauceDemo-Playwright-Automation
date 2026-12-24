// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import playwright from 'eslint-plugin-playwright';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['tests/**/*.ts'],
    plugins: { playwright },
    rules: {
      ...playwright.configs['flat/recommended'].rules,
      // Off by design: a spec here calls exactly one case-component workflow method and holds no
      // raw assertions — those live on the page object it drives. The rule matches only the called
      // method's own identifier, which is the case name (`userViewsProduct`), so no pattern can
      // recognize it. The converter enforces the real guarantee instead, emitting a TODO in any
      // spec whose recording captured no assertions at all.
      'playwright/expect-expect': 'off',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  eslintConfigPrettier,
  {
    ignores: ['node_modules', 'playwright-report', 'test-results', 'dist', '.automation'],
  },
);
