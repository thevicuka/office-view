import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// The page's own scripts are plain <script> files loaded in order by public/index.html; each one
// defines one global that the later ones use.
const pageGlobals = Object.fromEntries(
  [
    'OfficeDevice',
    'TileGrid',
    'AV',
    'ICON',
    'icon',
    'Sprites',
    'World',
    'Games',
    'AvenueRush',
    'Recorder',
    'Meetings',
    'ChatX',
    'OfficeMap',
    'Desks',
  ].map(name => [name, 'readonly'])
)

export default defineConfig([
  // Vendored third-party code is kept exactly as shipped upstream.
  globalIgnores(['node_modules', 'public/race/vendor', 'public/denoise']),
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.node,
    },
    rules: {
      // `const { token: _t, ...pub } = player` is how private fields are stripped before broadcasting.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { ignoreRestSiblings: true, argsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['public/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.browser, ...pageGlobals },
    },
    rules: {
      // A top-level const in a page script is how it is shared with the next script.
      'no-unused-vars': [
        'error',
        { vars: 'local', args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
      'no-redeclare': ['error', { builtinGlobals: false }],
      // `try { localStorage... } catch {}`: storage and media calls may throw in private windows.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    files: ['public/device.js', 'public/tilegrid.js'],
    // Also loaded by the tests through module.exports.
    languageOptions: { globals: { module: 'readonly' } },
  },
  {
    files: ['public/race/cities/*.js'],
    languageOptions: { sourceType: 'module' },
  },
  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['gen-map.js', 'tools/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: globals.node },
  },
  {
    // These run code inside a headless browser page (page.evaluate).
    files: ['tools/render-*.mjs'],
    languageOptions: { globals: globals.browser },
  },
])
