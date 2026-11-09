export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.staging/**',
      'playwright-report/**',
      'test-results/**',
      '*.out',
      '**/*.ts',
      '**/*.tsx'
    ]
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    rules: {}
  }
];
