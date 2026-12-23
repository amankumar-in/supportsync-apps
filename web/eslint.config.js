import js from '@eslint/js';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: globals.browser },
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Owner's rule: never use inline styles. Style with CSS files in src/styles and Ant Design tokens.
      'react/forbid-dom-props': ['error', { forbid: ['style'] }],
      'react/forbid-component-props': ['error', { forbid: ['style'] }],
      // Loading a saved view or closing a drawer on navigation sets state from an effect on purpose.
      'react-hooks/set-state-in-effect': 'off',
      // One table for the product, so every row opens its record the same way (src/platform/DataTable.tsx).
      'no-restricted-imports': ['error', { paths: [
        { name: 'antd', importNames: ['Table'], message: 'Use DataTable from src/platform/DataTable and say what a row opens (or null).' },
        { name: 'antd', importNames: ['DatePicker', 'TimePicker'], message: 'Use the pickers of src/platform/pickers: with Ant\'s own a typed date can be lost.' },
      ] }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  { files: ['src/platform/DataTable.tsx', 'src/platform/pickers.tsx'], rules: { 'no-restricted-imports': 'off' } },
);
