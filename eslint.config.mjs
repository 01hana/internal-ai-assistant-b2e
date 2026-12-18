import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // Generated and machine-local output (also gitignored): local:start builds, release packs, secrets.
    ignores: [
      'dist/**', '**/dist/**', 'build/**', 'coverage/**', 'node_modules/**', 'src/generated/**',
      '.local-state/**', '.local-secrets/**', '.release/**', '.cache/**', 'tmp/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest
      }
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': 'off'
    }
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: globals.node
    },
    // CommonJS files load modules with require().
    rules: {
      '@typescript-eslint/no-require-imports': 'off'
    }
  }
);
