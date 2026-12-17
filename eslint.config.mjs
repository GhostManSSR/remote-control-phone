import { defineConfig, globalIgnores } from 'eslint/config';
import expoConfig from 'eslint-config-expo/flat.js';
import globals from 'globals';

export default defineConfig([
  globalIgnores([
    '.expo/**',
    'android/**',
    'dist/**',
    'node_modules/**',
    'web/**',
  ]),
  expoConfig,
  {
    files: ['server.mjs', 'test/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
]);
