/**
 * Translation quality gate. Run with `npm run check:i18n`.
 *
 * It fails the build when:
 *   1. a key exists in English but not in Arabic (or the other way round),
 *   2. a value is empty or only whitespace,
 *   3. an Arabic value is still the English text (machine-translation smell),
 *   4. a message is not valid ICU MessageFormat,
 *   5. an Arabic plural message misses one of the six CLDR categories,
 *   6. source code calls `t('ns:key')` with a key that does not exist,
 *   7. a component still contains a hard-coded user-facing literal.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IntlMessageFormat } from 'intl-messageformat';
import { parse } from '@babel/parser';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = join(ROOT, 'locales');
const SRC = join(ROOT, 'src');

const LANGUAGES = ['en', 'ar'] as const;
type Language = (typeof LANGUAGES)[number];

/**
 * Values that are allowed to stay in Latin script inside the Arabic bundle:
 * product names, file formats, codes and units that the industry uses in
 * English. Everything else must be translated.
 */
const AR_LATIN_ALLOWLIST = new Set([
  'NileLink',
  'NileLink Stock',
  'NileLink Stock SaaS',
  'NileLink Stock Enterprise',
  'NileLink BarStock Enterprise',
  'NILELINK CLOUD ENGINE',
  'BarStock Pro',
  'BarStock SaaS OS',
  'WhatsApp',
  'Excel',
  'Microsoft Excel',
  'Apple Numbers',
  'LibreOffice',
  'Google Sheets',
  'CSV',
  'PDF',
  'SKU',
  'AI',
  'API',
  'PIN',
  'QR',
  'PWA',
  'EWMA',
  'UTC',
  'USD',
  'EUR',
  'GBP',
  'AED',
  'SAR',
  'CAD',
  'AUD',
  'EGP',
  'XLSX',
  'BCSK2',
  'BSK2',
  'Web Push',
  '••••',
  '#',
  'dist/',
  'IndexedDB',
  '{value}%',
  '{rate} {currency} {period}'
]);

/**
 * Keys whose Arabic value may legitimately contain Latin product names.
 *
 * Only data-heavy namespaces stay here: they hold supplier, product and
 * template names the operator types, so the Arabic value can quote them.
 * User-facing interface namespaces (dashboard, landing, wizard, common, misc,
 * pin, stockIn, levels) are deliberately NOT covered any more — a Latin-only
 * string there must be listed by exact key below with a reason.
 */
const AR_LATIN_KEY_ALLOWLIST = /^(suppliers\.|autoOrder\.|prediction\.|templates\.|audit\.|transfer\.|sync\.metric|install\.|superAdmin\.)/;

/**
 * Exact keys allowed to contain Latin text in Arabic, each with the reason.
 * Keep this list short; a new entry needs a comment explaining why the string
 * cannot be localised.
 */
const AR_LATIN_KEY_EXACT = new Set<string>([
  // An example address that shows the shape of an email; translating the
  // domain would produce an address an operator might try to use.
  'wizard.placeholder.adminEmail'
]);

function isLatinKeyAllowed(key: string): boolean {
  return AR_LATIN_KEY_ALLOWLIST.test(key) || AR_LATIN_KEY_EXACT.has(key);
}

interface Bundle {
  [key: string]: string;
}

function readBundle(language: Language): Record<string, Record<string, string>> {
  const dir = join(LOCALES, language);
  const out: Record<string, Record<string, string>> = {};
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    const name = entry.replace(/\.json$/, '');
    const raw = readFileSync(join(dir, entry), 'utf8');
    out[name] = JSON.parse(raw) as Record<string, string>;
  }
  return out;
}

const en = readBundle('en');
const ar = readBundle('ar');

const errors: string[] = [];
const warnings: string[] = [];

const enNamespaces = Object.keys(en).sort();
const arNamespaces = Object.keys(ar).sort();

for (const namespace of enNamespaces) {
  if (!ar[namespace]) errors.push(`Namespace "${namespace}" exists in en but not in ar`);
}
for (const namespace of arNamespaces) {
  if (!en[namespace]) errors.push(`Namespace "${namespace}" exists in ar but not in en`);
}

let enKeys = 0;
let arKeys = 0;

for (const namespace of enNamespaces) {
  const enBundle = en[namespace] ?? {};
  const arBundle = ar[namespace] ?? {};
  enKeys += Object.keys(enBundle).length;
  arKeys += Object.keys(arBundle).length;

  for (const [key, value] of Object.entries(enBundle)) {
    if (!key.trim()) errors.push(`[${namespace}] empty key`);
    if (typeof value !== 'string' || !value.trim()) {
      errors.push(`[${namespace}:${key}] English value is empty`);
      continue;
    }
    if (!(key in arBundle)) {
      errors.push(`[${namespace}:${key}] missing in Arabic`);
      continue;
    }
    const arValue = arBundle[key];
    if (typeof arValue !== 'string' || !arValue.trim()) {
      errors.push(`[${namespace}:${key}] Arabic value is empty`);
      continue;
    }
    if (arValue === value) {
      if (!AR_LATIN_ALLOWLIST.has(arValue.trim()) && !isLatinKeyAllowed(key)) {
        errors.push(`[${namespace}:${key}] Arabic value is still English: ${JSON.stringify(arValue)}`);
      } else {
        warnings.push(`[${namespace}:${key}] Arabic value equals English (allow-listed): ${JSON.stringify(arValue)}`);
      }
    }
    if (!/[؀-ۿ]/.test(arValue) && /[A-Za-z]{3,}/.test(arValue)) {
      if (!AR_LATIN_ALLOWLIST.has(arValue.trim()) && !isLatinKeyAllowed(key)) {
        errors.push(`[${namespace}:${key}] Arabic value contains no Arabic letters: ${JSON.stringify(arValue)}`);
      }
    }
  }

  for (const key of Object.keys(arBundle)) {
    if (!(key in enBundle)) errors.push(`[${namespace}:${key}] missing in English`);
  }
}

// --- ICU validation -------------------------------------------------------
const AR_PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

function collectPluralCategories(message: string): string[] {
  const match = /plural\s*,\s*(.*)$/s.exec(message);
  if (!match) return [];
  const categories: string[] = [];
  const body = match[1];
  const pattern = /\b(zero|one|two|few|many|other)\s*\{/g;
  let found: RegExpExecArray | null;
  while ((found = pattern.exec(body)) !== null) categories.push(found[1]);
  return categories;
}

for (const [language, bundles] of [['en', en], ['ar', ar]] as const) {
  for (const [namespace, bundle] of Object.entries(bundles)) {
    for (const [key, value] of Object.entries(bundle)) {
      try {
        new IntlMessageFormat(value, language === 'ar' ? 'ar' : 'en-US');
      } catch (error) {
        errors.push(`[${language}:${namespace}:${key}] invalid ICU message: ${(error as Error).message}`);
        continue;
      }
      if (language === 'ar' && value.includes(', plural,')) {
        const categories = collectPluralCategories(value);
        for (const category of AR_PLURAL_CATEGORIES) {
          if (!categories.includes(category)) {
            errors.push(`[ar:${namespace}:${key}] plural message is missing the "${category}" category`);
          }
        }
      }
    }
  }
}

// --- Source code checks ----------------------------------------------------
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (['.tsx', '.ts'].includes(extname(full))) out.push(full);
  }
  return out;
}

const knownKeys = new Set<string>();
const bareKeys = new Set<string>();
for (const [namespace, bundle] of Object.entries(en)) {
  for (const key of Object.keys(bundle)) {
    knownKeys.add(`${namespace}:${key}`);
    bareKeys.add(key);
  }
}

/** Properties that hold a translation key for a later lookup. */
const KEY_PROPERTIES = new Set([
  'labelKey', 'descKey', 'titleKey', 'hintKey', 'placeholderKey', 'textKey'
]);

function isKnownKey(value: string): boolean {
  if (value.includes(':')) return knownKeys.has(value);
  return bareKeys.has(value);
}

const unknownKeys = new Map<string, string[]>();
const rawStrings = new Map<string, number>();

const USER_ATTRIBUTES = new Set([
  'title', 'placeholder', 'aria-label', 'alt', 'label', 'heading', 'message',
  'description', 'hint', 'tooltip', 'emptyText', 'emptyMessage', 'confirmText',
  'cancelText', 'subtitle', 'legend', 'caption', 'summary', 'text', 'helperText',
  'errorText', 'supportText'
]);

const CODE_LIKE = /^(https?:|data:|\/|#|[a-z0-9_-]+\.(?:png|jpg|jpeg|svg|webp|gif|css|js|ts|tsx|json|pdf|xlsx|csv|txt|ico|webmanifest|woff2?)$)/i;

/** Hosts, file names and technical tokens that are never translated. */
const TECHNICAL = [
  /&[a-z]+;/i,                                  // HTML entities such as &times;
  /^[A-Za-z0-9.-]+\.[A-Za-z0-9.-]+$/,          // script.google.com
  /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/,                // HMAC-SHA256
  /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/              // eslint.rules.file
];

function isLikelyUserText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (CODE_LIKE.test(trimmed)) return false;
  if (/^[/#*_=~^-]+$/.test(trimmed)) return false;
  if (/^\d+$/.test(trimmed)) return false;
  if (/^[a-z0-9_-]+$/.test(trimmed) && trimmed.length < 24) return false;
  if (/^[A-Z_]+$/.test(trimmed)) return false;
  if (TECHNICAL.some(pattern => pattern.test(trimmed))) return false;
  if (!/[A-Za-z؀-ۿ]/.test(trimmed)) return false;
  return true;
}

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file);
  if (rel.startsWith('i18n\\') || rel.startsWith('i18n/')) continue;
  const source = readFileSync(file, 'utf8');
  let ast: any;
  try {
    ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true });
  } catch {
    continue;
  }

  const visit = (node: any) => {
    if (node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 't') {
      const first = node.arguments?.[0];
      if (first?.type === 'StringLiteral') {
        if (!isKnownKey(first.value)) {
          const list = unknownKeys.get(first.value) ?? [];
          list.push(rel);
          unknownKeys.set(first.value, list);
        }
      }
    }

    if (node?.type === 'ObjectProperty' && KEY_PROPERTIES.has(node.key?.name ?? node.key?.value)) {
      const value = node.value;
      if (value?.type === 'StringLiteral' && !isKnownKey(value.value)) {
        const list = unknownKeys.get(value.value) ?? [];
        list.push(rel);
        unknownKeys.set(value.value, list);
      }
    }

    if (node?.type === 'JSXText') {
      const text = source.slice(node.start, node.end);
      if (isLikelyUserText(text)) {
        rawStrings.set(rel, (rawStrings.get(rel) ?? 0) + 1);
      }
    }

    if (node?.type === 'JSXAttribute' && node.value?.type === 'StringLiteral') {
      const name = node.name?.name;
      if (USER_ATTRIBUTES.has(name) && isLikelyUserText(node.value.value)) {
        rawStrings.set(rel, (rawStrings.get(rel) ?? 0) + 1);
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) if (item && typeof item.type === 'string') visit(item);
      } else if (child && typeof child.type === 'string') {
        visit(child);
      }
    }
  };
  visit(ast.program);
}

for (const [key, files] of unknownKeys) {
  errors.push(`Unknown translation key used in code: "${key}" (${files[0]})`);
}

for (const [file, count] of rawStrings) {
  errors.push(`Hard-coded user-facing string(s) in ${file} (${count}) — move them into locales/`);
}

// --- Report ----------------------------------------------------------------
console.log(`English keys: ${enKeys}`);
console.log(`Arabic keys:  ${arKeys}`);
console.log(`Namespaces:   ${enNamespaces.length} (en) / ${arNamespaces.length} (ar)`);

if (warnings.length) {
  console.log(`\nWarnings (${warnings.length}):`);
  for (const warning of warnings.slice(0, 40)) console.log(`  ! ${warning}`);
  if (warnings.length > 40) console.log(`  ... and ${warnings.length - 40} more`);
}

if (errors.length) {
  console.log(`\nErrors (${errors.length}):`);
  for (const error of errors.slice(0, 200)) console.log(`  x ${error}`);
  if (errors.length > 200) console.log(`  ... and ${errors.length - 200} more`);
  process.exitCode = 1;
} else {
  console.log('\nAll translation checks passed.');
}
