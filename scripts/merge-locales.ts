/**
 * Merges the per-agent staging bundles into the canonical locale files.
 *
 * Agents write their new or changed keys to
 * `locales/.staging/<agent>/<language>/<namespace>.json` using exactly the
 * same key format as the real namespace file, so merging is a plain object
 * spread. Running this script is idempotent and removes the staging files.
 *
 * Usage: node --import tsx scripts/merge-locales.ts [--keep]
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = join(ROOT, 'locales');
const STAGING = join(LOCALES, '.staging');
const KEEP = process.argv.includes('--keep');

if (!existsSync(STAGING)) {
  console.log('No staging bundles to merge.');
  process.exit(0);
}

function readJson(path: string): Record<string, string> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
}

let changed = 0;
let keysAdded = 0;

for (const agent of readdirSync(STAGING)) {
  const agentDir = join(STAGING, agent);
  if (!existsSync(join(agentDir, 'en'))) continue;
  for (const language of ['en', 'ar']) {
    const langDir = join(agentDir, language);
    if (!existsSync(langDir)) continue;
    for (const file of readdirSync(langDir)) {
      if (!file.endsWith('.json')) continue;
      const namespace = file.replace(/\.json$/, '');
      const targetPath = join(LOCALES, language, file);
      const staged = readJson(join(langDir, file));
      const target = existsSync(targetPath) ? readJson(targetPath) : {};
      let touched = false;
      for (const [key, value] of Object.entries(staged)) {
        if (target[key] !== value) {
          target[key] = value;
          touched = true;
          keysAdded += 1;
        }
      }
      if (touched) {
        const sorted = Object.fromEntries(Object.entries(target).sort(([a], [b]) => a.localeCompare(b)));
        mkdirSync(join(LOCALES, language), { recursive: true });
        writeFileSync(targetPath, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
        changed += 1;
        console.log(`merged ${language}/${file} from ${agent} (${Object.keys(staged).length} keys)`);
      }
    }
  }
}

if (!KEEP) rmSync(STAGING, { recursive: true, force: true });

console.log(`Merged ${changed} bundle(s), ${keysAdded} key value(s) written.`);
