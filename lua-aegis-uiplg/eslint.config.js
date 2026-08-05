import eslint from '@eslint/js'
import react_hooks from 'eslint-plugin-react-hooks'
import react_refresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'playwright-report', 'test-results'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': react_hooks,
      'react-refresh': react_refresh,
    },
    rules: {
      ...react_hooks.configs.flat.recommended.rules,
      'react-refresh/only-export-components': 'warn',
    },
  },
  {
    files: ['*.config.{js,ts}'],
    languageOptions: {
      globals: globals.node,
    },
  },
)
