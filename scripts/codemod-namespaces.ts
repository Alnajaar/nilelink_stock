/**
 * Rewrites `t('domain.key')` call sites to the namespaced i18next form
 * `t('namespace:key')`.
 *
 * The rewrite is driven by `src/i18n/keyMap.json`, which is produced by
 * `scripts/generate-locales.ts`, so every key is mapped deterministically and
 * unknown keys are reported instead of being guessed.
 *
 * Usage: node --import tsx scripts/codemod-namespaces.ts [--check]
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import keyMap from '../src/i18n/keyMap.json' with { type: 'json' };

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const CHECK_ONLY = process.argv.includes('--check');

const map = keyMap as Record<string, string>;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (['.tsx', '.ts'].includes(extname(full))) out.push(full);
  }
  return out;
}

const unknown = new Map<string, string[]>();
let rewritten = 0;
let changedFiles = 0;

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file);
  if (rel.includes(join('i18n', 'dictionaries'))) continue;
  if (rel.endsWith('keyMap.json')) continue;

  const source = readFileSync(file, 'utf8');
  let ast: any;
  try {
    ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true });
  } catch {
    continue;
  }

  const replacements: { start: number; end: number; text: string }[] = [];

  const visit = (node: any) => {
    if (node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 't') {
      const first = node.arguments?.[0];
      if (first?.type === 'StringLiteral') {
        const key = first.value;
        const target = map[key];
        if (target) {
          if (target !== key) {
            replacements.push({ start: first.start, end: first.end, text: `'${target}'` });
          }
        } else {
          const list = unknown.get(key) ?? [];
          list.push(rel);
          unknown.set(key, list);
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) if (item && typeof item.type === 'string') visit(item);
      } else if (child && typeof child.type === 'string') {
        visit(child);
      }
    }
  };
  visit(ast.program);

  if (replacements.length) {
    changedFiles += 1;
    rewritten += replacements.length;
    let output = source;
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
      output = output.slice(0, replacement.start) + replacement.text + output.slice(replacement.end);
    }
    if (!CHECK_ONLY) writeFileSync(file, output, 'utf8');
  }
}

console.log(`Rewrote ${rewritten} call sites in ${changedFiles} files.`);
if (unknown.size) {
  console.log(`\nUnknown keys (${unknown.size}):`);
  for (const [key, files] of unknown) console.log(`  - ${key}  (${files[0]})`);
  process.exitCode = 1;
}
