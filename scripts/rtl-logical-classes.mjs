/**
 * Converts physical CSS utilities to their logical equivalents so the layout
 * mirrors correctly in Arabic (RTL).
 *
 *   ml-2      -> ms-2        left-0    -> start-0
 *   pr-3      -> pe-3        right-0   -> end-0
 *   text-left -> text-start  rounded-tl -> rounded-ss
 *
 * The script is token based: it only rewrites whole class names, so
 * `rounded-lg` is never mistaken for `rounded-l`.
 *
 * Usage: node scripts/rtl-logical-classes.mjs [--check]
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const CHECK_ONLY = process.argv.includes('--check');

/**
 * Literal class prefixes that have a logical equivalent.
 * When the prefix ends with `-` any remainder is valid (`ml-1`, `ml-1/2`,
 * `ml-[3px]`). Otherwise the remainder must be empty or start with `-`/`[`, so
 * `border-red-200` is never mistaken for `border-r` + `ed-200`.
 */
const PREFIX_MAP = [
  ['ml-', 'ms-', true],
  ['mr-', 'me-', true],
  ['pl-', 'ps-', true],
  ['pr-', 'pe-', true],
  ['left-', 'start-', true],
  ['right-', 'end-', true],
  ['border-l', 'border-s', false],
  ['border-r', 'border-e', false],
  ['rounded-l-', 'rounded-s-', true],
  ['rounded-r-', 'rounded-e-', true],
  ['inset-l-', 'inset-s-', true],
  ['inset-r-', 'inset-e-', true]
];

/** Exact class replacements. */
const EXACT_MAP = new Map([
  ['ml-auto', 'ms-auto'],
  ['mr-auto', 'me-auto'],
  ['text-left', 'text-start'],
  ['text-right', 'text-end'],
  ['border-l', 'border-s'],
  ['border-r', 'border-e'],
  ['rounded-l', 'rounded-s'],
  ['rounded-r', 'rounded-e'],
  ['rounded-tl', 'rounded-ss'],
  ['rounded-tr', 'rounded-se'],
  ['rounded-bl', 'rounded-es'],
  ['rounded-br', 'rounded-ee'],
  ['rounded-tl-lg', 'rounded-ss-lg'],
  ['rounded-tl-xl', 'rounded-ss-xl'],
  ['rounded-tl-2xl', 'rounded-ss-2xl'],
  ['rounded-tr-lg', 'rounded-se-lg'],
  ['rounded-tr-xl', 'rounded-se-xl'],
  ['rounded-tr-2xl', 'rounded-se-2xl'],
  ['rounded-bl-lg', 'rounded-es-lg'],
  ['rounded-bl-xl', 'rounded-es-xl'],
  ['rounded-bl-2xl', 'rounded-es-2xl'],
  ['rounded-br-lg', 'rounded-ee-lg'],
  ['rounded-br-xl', 'rounded-ee-xl'],
  ['rounded-br-2xl', 'rounded-ee-2xl'],
  ['float-left', 'float-start'],
  ['float-right', 'float-end'],
  ['origin-left', 'origin-start'],
  ['origin-right', 'origin-end'],
  ['text-left/50', 'text-start/50'],
  ['text-right/50', 'text-end/50']
]);

/** `hover:ml-2` keeps the variant prefix and only rewrites the class body. */
function convertToken(token) {
  // A class name inside a quoted fragment such as `'ml-2'`.
  const quoted = token.match(/^('|")([^'"]*)\1(.*)$/);
  if (quoted) {
    const [, quote, inner, rest] = quoted;
    if (!inner) return token;
    return `${quote}${convertToken(inner)}${quote}${rest}`;
  }

  const negative = token.startsWith('-');
  const body = negative ? token.slice(1) : token;
  const parts = body.split(':');
  const className = parts.pop();
  const variants = parts.length ? `${parts.join(':')}:` : '';

  if (EXACT_MAP.has(className)) {
    return `${negative ? '-' : ''}${variants}${EXACT_MAP.get(className)}`;
  }

  for (const [prefix, replacement, openEnded] of PREFIX_MAP) {
    if (!className.startsWith(prefix)) continue;
    const rest = className.slice(prefix.length);
    if (!openEnded && rest !== '' && !rest.startsWith('-') && !rest.startsWith('[')) continue;
    return `${negative ? '-' : ''}${variants}${replacement}${rest}`;
  }
  return token;
}

function convertClassString(value) {
  // Preserve template literal and quoted segments by splitting on whitespace.
  return value
    .split(/(\s+)/)
    .map(part => (/^\s*$/.test(part) ? part : convertToken(part)))
    .join('');
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (['.tsx', '.ts'].includes(extname(full))) out.push(full);
  }
  return out;
}

let changedFiles = 0;
let changedTokens = 0;

for (const file of walk(SRC)) {
  const original = readFileSync(file, 'utf8');
  const updated = original.replace(
    /className=(?:"([^"]*)"|\{`([^`]*)`\}|\{`([^`]*)`\})/g,
    (match, quoted, templated, templated2) => {
      const body = quoted ?? templated ?? templated2 ?? '';
      const next = convertClassString(body);
      if (next === body) return match;
      changedTokens += 1;
      if (quoted !== undefined) return `className="${next}"`;
      return `className={\`${next}\`}`;
    }
  );

  if (updated !== original) {
    changedFiles += 1;
    if (!CHECK_ONLY) writeFileSync(file, updated, 'utf8');
  }
}

console.log(`${CHECK_ONLY ? 'would change' : 'changed'} ${changedFiles} files, ${changedTokens} className expressions`);
