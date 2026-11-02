/**
 * Lists every translation key the source code asks for that the locale
 * bundles do not answer.
 *
 * Usage: node --import tsx scripts/find-missing-keys.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = join(ROOT, 'locales', 'en');

const bundles: Record<string, Set<string>> = {};
for (const entry of readdirSync(LOCALES)) {
  if (!entry.endsWith('.json')) continue;
  const bundle = JSON.parse(readFileSync(join(LOCALES, entry), 'utf8')) as Record<string, string>;
  bundles[entry.replace(/\.json$/, '')] = new Set(Object.keys(bundle));
}

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'test-results') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) collectFiles(path, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(path);
  }
  return out;
}

const roots = [join(ROOT, 'src'), join(ROOT, 'functions'), join(ROOT, 'shared')];
const usage = new Map<string, Set<string>>();

for (const root of roots) {
  for (const file of collectFiles(root)) {
    const source = readFileSync(file, 'utf8');
    const patterns = [
      /\bt\(\s*'([a-zA-Z0-9:._-]+)'/g,
      /\bt\(\s*"([a-zA-Z0-9:._-]+)"/g,
      /\bt\(\s*`([a-zA-Z0-9:._-]+)`/g,
      /i18n\.t\(\s*'([a-zA-Z0-9:._-]+)'/g,
      /\b(?:labelKey|descKey|titleKey|hintKey|placeholderKey|textKey)\s*:\s*'([a-zA-Z0-9:._-]+)'/g
    ];
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        const key = match[1];
        if (!usage.has(key)) usage.set(key, new Set());
        usage.get(key)!.add(file.replace(ROOT, '.'));
      }
    }
  }
}

const missing: string[] = [];
for (const [key, files] of [...usage.entries()].sort()) {
  if (key.includes('${') || key.endsWith(':') || key.endsWith('.')) continue;
  const [namespace, rest] = key.includes(':') ? key.split(':') : [null, key];
  if (namespace) {
    if (!bundles[namespace]) {
      missing.push(`${key}  (unknown namespace "${namespace}")  ${[...files][0]}`);
    } else if (!bundles[namespace].has(rest)) {
      missing.push(`${key}  (missing in "${namespace}")  ${[...files][0]}`);
    }
    continue;
  }
  const found = Object.entries(bundles).some(([, keys]) => keys.has(rest));
  if (!found) {
    missing.push(`${key}  (no namespace contains it)  ${[...files][0]}`);
  }
}

console.log(`${usage.size} keys are used in the source, ${missing.length} of them are not answered:\n`);
for (const entry of missing) console.log(`  ${entry}`);
