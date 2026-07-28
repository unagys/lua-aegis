// - flat config for eslint 9. next 16 removed the `next lint` wrapper, so the same next rule sets - \\
// - are loaded directly from eslint-config-next and run through the eslint cli instead.            - \\

import next_core_web_vitals from 'eslint-config-next/core-web-vitals'
import next_typescript      from 'eslint-config-next/typescript'

// - build output, vendored assets and non-js tooling. keeping these out is what makes the gate - \\
// - report on first-party source only.                                                          - \\
const __ignored = [
  '.next/**',
  '.next-*/**',
  'output/**',
  'dist/**',
  'build/**',
  'coverage/**',
  'node_modules/**',
  'public/**',
  'backups/**',
  'scripts/reports/**',
  'core/loader/loader.template.lua',
  'next-env.d.ts',
]

// - paths carrying the marketplace storefront release. these are held to the full strict bar so a - \\
// - new violation cannot land here unnoticed.                                                      - \\
const __release_paths = [
  'app/(dashboard)/marketplace/**',
  'app/store/**',
  'controller/v3/store/**',
  'core/security/workspace_access.ts',
  'core/loader/build_bootstrap.ts',
  'lib/plan_limits.ts',
]

// - pre-existing debt in code this release does not touch. demoted to warn so the gate is honest    - \\
// - rather than either lying (rule off everywhere) or blocking a release on unrelated legacy work.  - \\
// - the count stays visible on every run, and the release paths above still fail on these.          - \\
const __legacy_debt = {
  '@typescript-eslint/no-explicit-any'   : 'warn',
  '@typescript-eslint/no-require-imports': 'warn',
  '@typescript-eslint/ban-ts-comment'    : 'warn',
  '@typescript-eslint/no-this-alias'     : 'warn',
  '@typescript-eslint/no-empty-object-type': 'warn',
  'react/no-unescaped-entities'          : 'warn',
  'react/jsx-no-comment-textnodes'       : 'warn',
  'react-hooks/refs'                     : 'warn',
  'react-hooks/purity'                   : 'warn',
  'react-hooks/immutability'             : 'warn',
  'react-hooks/preserve-manual-memoization': 'warn',
  'react-hooks/use-memo'                 : 'warn',
  '@next/next/no-assign-module-variable' : 'warn',
  'prefer-const'                         : 'warn',
}

export default [
  { ignores: __ignored },
  ...next_core_web_vitals,
  ...next_typescript,

  // - fetch-on-mount is this codebase's deliberate data-loading idiom, used consistently in every    - \\
  // - route. the rule flags the extra render it costs, not a defect, so it is off by choice rather   - \\
  // - than silenced per file. revisit if the app moves to server components or a query library.      - \\
  { rules: { 'react-hooks/set-state-in-effect': 'off' } },

  // - legacy debt demoted everywhere, then re-armed on the release paths below. - \\
  { rules: __legacy_debt },
  { files: __release_paths, rules: Object.fromEntries(Object.keys(__legacy_debt).map(r => [r, 'error'])) },
]
