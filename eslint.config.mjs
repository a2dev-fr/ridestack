// Keep the established TypeScript/import/IPC checks while moving to flat config.
import { FlatCompat } from '@eslint/eslintrc';
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { importX } from 'eslint-plugin-import-x';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});
const typescriptFiles = ['**/*.{ts,tsx}'];

// Adopt the compiler diagnostics gradually, without rewriting runtime behavior in
// a tooling upgrade. Rules of Hooks and exhaustive-deps retain their severities.
// npm run lint caps warnings at the existing baseline; new warnings fail CI.
const compilerWarnings = Object.fromEntries(
  Object.keys(reactHooks.configs.recommended.rules)
    .filter((rule) => !['react-hooks/rules-of-hooks', 'react-hooks/exhaustive-deps'].includes(rule))
    .map((rule) => [rule, 'warn']),
);

export default [
  { ignores: [
    '**/node_modules/**', '**/.*', 'out/**', 'legacy/**', 'emulator/**',
    'relay/**', 'artifacts/**', 'sourcemaps/**', 'sbom/**', '**/*.{js,mjs,cjs}',
  ] },
  ...compat.config({
  "env": {
    "browser": true,
    "es6": true,
    "node": true
  },
  "extends": [
    "eslint:recommended",
    "plugin:@typescript-eslint/eslint-recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:react-hooks/recommended"
  ],
  "parser": "@typescript-eslint/parser",
  "rules": {
    "no-restricted-properties": [
      "error",
      {
        "object": "window",
        "property": "electronAPI",
        "message": "Use electronAPI from src/renderer/electronApi.ts: it turns failed calls into AppErrors."
      },
      {
        "object": "ipcMain",
        "property": "handle",
        "message": "Register invoke channels with handle() from src/main/ipc/handle.ts: it answers the app's own page only and classifies errors."
      },
      {
        "object": "ipcMain",
        "property": "on",
        "message": "Register message channels with listen() from src/main/ipc/handle.ts: it takes messages from the app's own page only."
      }
    ]
  },
  "overrides": [
    {
      "files": [
        "src/renderer/electronApi.ts"
      ],
      "rules": {
        "no-restricted-properties": "off"
      }
    },
    {
      "files": [
        "src/main/ipc/handle.ts"
      ],
      "rules": {
        "no-restricted-properties": "off"
      }
    }
  ]
}).map((config) => (
    config.files ? config : { ...config, files: typescriptFiles }
  )),
  ...[importX.flatConfigs.recommended, importX.flatConfigs.typescript, importX.flatConfigs.electron].map((config) => ({
    ...config,
    files: typescriptFiles,
  })),
  {
    files: typescriptFiles,
    settings: { 'import-x/resolver-next': [createTypeScriptImportResolver({ alwaysTryTypes: true })] },
    rules: {
      ...compilerWarnings,
      // TypeScript checks default imports itself (esModuleInterop): import-x reads rhea's and amqplib's
      // CommonJS types differently from eslint-plugin-import, which these rules didn't flag.
      'import-x/default': 'off',
      'import-x/no-named-as-default-member': 'off',
      // New in ESLint 10's recommended set, left for a change of their own: a cause on a rethrown
      // error changes how errors.ts classifies it, and each useless assignment wants a look.
      'preserve-caught-error': 'off',
      'no-useless-assignment': 'off',
    },
  },
];
