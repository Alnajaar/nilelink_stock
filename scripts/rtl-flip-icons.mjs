/**
 * Marks directional icons (arrows and chevrons) so they mirror in Arabic.
 *
 * The `rtl-flip` class flips the icon horizontally when the document is RTL.
 * Bidirectional icons such as `ArrowLeftRight` are intentionally left alone.
 *
 * Usage: node scripts/rtl-flip-icons.mjs [--check]
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const CHECK_ONLY = process.argv.includes('--check');

const DIRECTIONAL_ICONS = ['ArrowRight', 'ArrowLeft', 'ChevronRight', 'ChevronLeft'];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (extname(full) === '.tsx') out.push(full);
  }
  return out;
}

let changedFiles = 0;
let changedIcons = 0;

for (const file of walk(SRC)) {
  const original = readFileSync(file, 'utf8');
  let updated = original;

  for (const icon of DIRECTIONAL_ICONS) {
    const pattern = new RegExp(`(<${icon}\\b)([^>]*?)(\\/?>)`, 'g');
    updated = updated.replace(pattern, (match, open, attrs, close) => {
      if (attrs.includes('rtl-flip')) return match;
      const classNameMatch = attrs.match(/className="([^"]*)"/);
      if (!classNameMatch) return match;
      const nextAttrs = attrs.replace(
        /className="([^"]*)"/,
        (_, value) => `className="${value} rtl-flip"`
      );
      changedIcons += 1;
      return `${open}${nextAttrs}${close}`;
    });
  }

  if (updated !== original) {
    changedFiles += 1;
    if (!CHECK_ONLY) writeFileSync(file, updated, 'utf8');
  }
}

console.log(`${CHECK_ONLY ? 'would change' : 'changed'} ${changedFiles} files, ${changedIcons} icons`);
