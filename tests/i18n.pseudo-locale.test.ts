/**
 * Pseudo-locale and translation-integrity tests.
 *
 * The pseudo locale rewrites every Latin letter into a different Latin letter
 * and widens the text, which is how a translation bug shows up: a layout that
 * only works with the English string, a missing interpolation, or a message
 * that is not valid ICU.
 *
 * Run with: npm run test:i18n
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IntlMessageFormat } from 'intl-messageformat';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOCALES = join(ROOT, 'locales');

function readBundle(language: string): Record<string, Record<string, string>> {
  const dir = join(LOCALES, language);
  const out: Record<string, Record<string, string>> = {};
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    out[entry.replace(/\.json$/, '')] = JSON.parse(readFileSync(join(dir, entry), 'utf8')) as Record<string, string>;
  }
  return out;
}

const en = readBundle('en');
const ar = readBundle('ar');

/** Latin -> Latin lookalikes, the classic pseudo-locale transformation. */
const PSEUDO_MAP: Record<string, string> = {
  a: 'á', b: 'ƀ', c: 'ć', d: 'ď', e: 'é', f: 'ƒ', g: 'ğ', h: 'ĥ', i: 'í',
  j: 'ĵ', k: 'ķ', l: 'ĺ', m: 'ɱ', n: 'ñ', o: 'ó', p: 'þ', q: 'ǫ', r: 'ř',
  s: 'ś', t: 'ţ', u: 'ú', v: 'ǚ', w: 'ω', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Á', B: 'Ɓ', C: 'Ć', D: 'Ď', E: 'É', F: 'Ƒ', G: 'Ğ', H: 'Ĥ', I: 'Í',
  J: 'Ĵ', K: 'Ķ', L: 'Ĺ', M: 'Ṁ', N: 'Ñ', O: 'Ó', P: 'Þ', Q: 'Ǫ', R: 'Ř',
  S: 'Ś', T: 'Ţ', U: 'Ú', V: 'Ǚ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž'
};

/**
 * Protects the ICU argument expressions (`{count}`, `{count, plural, ...}`)
 * so the pseudo transformation only touches the literal copy.
 */
function protectArguments(text: string): { parts: string[]; protectedParts: boolean[] } {
  const parts: string[] = [];
  const protectedParts: boolean[] = [];
  let buffer = '';
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (char !== '{') {
      buffer += char;
      index += 1;
      continue;
    }

    let depth = 0;
    let end = index;
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      else if (text[end] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) {
      buffer += char;
      index += 1;
      continue;
    }

    if (buffer) {
      parts.push(buffer);
      protectedParts.push(false);
      buffer = '';
    }
    parts.push(text.slice(index, end + 1));
    protectedParts.push(true);
    index = end + 1;
  }

  if (buffer) {
    parts.push(buffer);
    protectedParts.push(false);
  }

  return { parts, protectedParts };
}

function pseudo(text: string): string {
  const { parts, protectedParts } = protectArguments(text);
  return parts
    .map((part, index) =>
      protectedParts[index]
        ? part
        : part
            .split('')
            .map(char => PSEUDO_MAP[char] ?? char)
            .join('')
            .replace(/ /g, ' ')
    )
    .join('');
}

test('every namespace exists in both languages', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ar).sort());
});

test('every key exists in both languages', () => {
  for (const [namespace, bundle] of Object.entries(en)) {
    for (const key of Object.keys(bundle)) {
      assert.ok(key in ar[namespace], `missing Arabic key ${namespace}:${key}`);
    }
    for (const key of Object.keys(ar[namespace])) {
      assert.ok(key in bundle, `missing English key ${namespace}:${key}`);
    }
  }
});

test('no value is empty', () => {
  for (const language of ['en', 'ar']) {
    for (const [namespace, bundle] of Object.entries(readBundle(language))) {
      for (const [key, value] of Object.entries(bundle)) {
        assert.ok(value.trim().length > 0, `empty value at ${language}:${namespace}:${key}`);
      }
    }
  }
});

test('every message is valid ICU MessageFormat', () => {
  for (const language of ['en', 'ar']) {
    for (const [namespace, bundle] of Object.entries(readBundle(language))) {
      for (const [key, value] of Object.entries(bundle)) {
        assert.doesNotThrow(
          () => new IntlMessageFormat(value, language === 'ar' ? 'ar' : 'en-US'),
          `invalid ICU message at ${language}:${namespace}:${key}`
        );
      }
    }
  }
});

test('Arabic plural messages cover all six CLDR categories', () => {
  const categories = ['zero', 'one', 'two', 'few', 'many', 'other'];
  for (const [namespace, bundle] of Object.entries(ar)) {
    for (const [key, value] of Object.entries(bundle)) {
      if (!value.includes(', plural,')) continue;
      for (const category of categories) {
        assert.ok(
          new RegExp(`\\b${category}\\s*\\{`).test(value),
          `plural message ${namespace}:${key} is missing the "${category}" category`
        );
      }
    }
  }
});

/**
 * Returns the top level ICU arguments of a message. The option bodies of a
 * `plural` block are literal text, not variables, so they are skipped.
 */
function extractArguments(message: string): string[] {
  const args: string[] = [];
  let index = 0;

  while (index < message.length) {
    if (message[index] !== '{') {
      index += 1;
      continue;
    }
    let depth = 0;
    let end = index;
    for (; end < message.length; end += 1) {
      if (message[end] === '{') depth += 1;
      else if (message[end] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) break;
    const body = message.slice(index + 1, end);
    const name = body.split(/[\s,}]/)[0];
    if (name) args.push(name);
    index = end + 1;
  }

  return [...new Set(args)].sort();
}

test('English and Arabic use exactly the same placeholders', () => {
  const offenders: string[] = [];
  for (const [namespace, enBundle] of Object.entries(en)) {
    const arBundle = ar[namespace];
    for (const [key, enValue] of Object.entries(enBundle)) {
      const arValue = arBundle[key];
      if (arValue === undefined) continue;
      const enArgs = extractArguments(enValue);
      const arArgs = extractArguments(arValue);
      if (enArgs.join(',') !== arArgs.join(',')) {
        offenders.push(
          `${namespace}:${key} -> en[${enArgs.join(',')}] vs ar[${arArgs.join(',')}]`
        );
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('placeholders that are not plain variables are used as ICU keywords', () => {
  const icuKeywords = new Set([
    'plural', 'select', 'selectordinal', 'number', 'date', 'time', 'offset', 'duration'
  ]);
  for (const [namespace, bundle] of Object.entries(en)) {
    for (const [key, value] of Object.entries(bundle)) {
      for (const match of value.matchAll(/\{(\w+)\s*,\s*(\w+)/g)) {
        assert.ok(
          icuKeywords.has(match[2]),
          `unknown ICU type "${match[2]}" in ${namespace}:${key}`
        );
      }
    }
  }
});

test('the pseudo locale renders every message and keeps the placeholders', () => {
  for (const [namespace, bundle] of Object.entries(en)) {
    for (const [key, value] of Object.entries(bundle)) {
      const transformed = pseudo(value);
      const hasLiteral = stripArguments(value).replace(/[^\p{L}]/gu, '').length > 0;
      if (hasLiteral) {
        assert.notEqual(transformed, value, `pseudo transformation did nothing for ${namespace}:${key}`);
      }
      // The message must still parse after the transformation.
      assert.doesNotThrow(
        () => new IntlMessageFormat(transformed, 'en-US'),
        `pseudo message failed to parse for ${namespace}:${key}`
      );
    }
  }
});

test('interpolation works in the pseudo locale', () => {
  const message = pseudo('You have {count} submitted shifts waiting for approval.');
  const formatted = new IntlMessageFormat(message, 'en-US').format({ count: 3 }) as string;
  assert.match(formatted, /3/);
});

test('Arabic plural selection follows the CLDR rules', () => {
  const message = ar.people['workforce.shifts'];
  assert.ok(message, 'people:workforce.shifts is missing');
  const formatter = new IntlMessageFormat(message, 'ar');
  const cases: [number, string][] = [
    [0, 'لا ورديات'],
    [1, 'وردية'],
    [2, 'ورديتان'],
    [3, 'ورديات'],
    [11, 'وردية'],
    [100, 'وردية']
  ];
  for (const [count, expected] of cases) {
    const output = formatter.format({ count }) as unknown as string;
    assert.ok(output.includes(expected), `count ${count} produced "${output}", expected "${expected}"`);
  }
});

function stripArguments(text: string): string {
  return protectArguments(text)
    .parts.filter((_, index) => !protectArguments(text).protectedParts[index])
    .join('');
}

test('no Arabic value is left in English', () => {
  const allowList = new Set([
    'CSV',
    'PDF',
    'Excel',
    'WhatsApp',
    'NileLink Stock',
    '#',
    '•',
    'PIN',
    'PIN: {pin}',
    'IndexedDB',
    'LocalStorage',
    'dist/',
    'USD',
    'orders@{cafe}.com',
    'owner@yourbusiness.com'
  ]);
  const offenders: string[] = [];
  for (const [namespace, bundle] of Object.entries(ar)) {
    for (const [key, value] of Object.entries(bundle)) {
      if (value !== en[namespace]?.[key]) continue;
      if (allowList.has(value.trim())) continue;
      // Strip the placeholders: a template made only of variables and symbols
      // is language neutral.
      const literal = stripArguments(value)
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      if (!literal) continue;
      offenders.push(`${namespace}:${key} -> ${value}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no English value contains Arabic characters', () => {
  const offenders: string[] = [];
  for (const [namespace, bundle] of Object.entries(en)) {
    for (const [key, value] of Object.entries(bundle)) {
      if (/[؀-ۿ]/.test(value)) offenders.push(`${namespace}:${key} -> ${value}`);
    }
  }
  assert.deepEqual(offenders, []);
});
