import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import noLiteralString from './eslint-rules/no-literal-string.js';

const babelOptions = {
  requireConfigFile: false,
  babelOptions: {
    presets: ['@babel/preset-typescript', '@babel/preset-react']
  }
};

export default [
  {
    ignores: [
      'dist/**',
      'dev-dist/**',
      'node_modules/**',
      'public/**',
      'locales/**',
      'docs/**',
      '.wrangler/**',
      'playwright-report/**',
      'test-results/**'
    ]
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        ...babelOptions,
        ecmaVersion: 2023,
        sourceType: 'module',
        requireConfigFile: false,
        babelOptions: babelOptions.babelOptions
      },
      globals: {
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        sessionStorage: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        Blob: 'readonly',
        FileReader: 'readonly',
        FormData: 'readonly',
        Headers: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        AbortController: 'readonly',
        Notification: 'readonly',
        crypto: 'readonly',
        performance: 'readonly',
        CustomEvent: 'readonly',
        Event: 'readonly',
        HTMLElement: 'readonly',
        HTMLInputElement: 'readonly',
        HTMLCanvasElement: 'readonly',
        Image: 'readonly',
        IntersectionObserver: 'readonly',
        ResizeObserver: 'readonly',
        MutationObserver: 'readonly',
        matchMedia: 'readonly',
        indexedDB: 'readonly',
        IDBKeyRange: 'readonly',
        Worker: 'readonly',
        importScripts: 'readonly',
        self: 'readonly',
        globalThis: 'readonly',
        Intl: 'readonly'
      }
    },
    plugins: {
      translation: {
        rules: {
          'no-literal-string': noLiteralString
        }
      }
    },
    rules: {
      'no-unused-vars': 'off',
      'no-undef': 'off',
      'translation/no-literal-string': 'error'
    }
  },
  {
    files: ['scripts/**/*.{ts,mjs,js}', 'eslint-rules/**/*.js', 'tests/**/*.{ts,js,mjs}'],
    rules: {
      'translation/no-literal-string': 'off',
      'no-undef': 'off'
    }
  }
];
