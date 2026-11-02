import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const path = join('locales', 'en', 'common.json');
const bundle = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
bundle.done = 'Done';
writeFileSync(
  path,
  `${JSON.stringify(Object.fromEntries(Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`,
  'utf8'
);
console.log('en/common.json: done -> Done');
