/**
 * Shared Arabic-aware normalisation for product/catalog search.
 *
 * The same rules are used by the in-browser POS index and by the supermarket
 * catalog API, so a query typed in one surface finds the same products in the
 * other. Keep this module free of DOM and database dependencies.
 */

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const SEARCH_SEPARATOR = /[^\p{L}\p{N}]+/gu;

export function normalizeProductSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/\u0640/g, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/[\u0649\u064A]/g, '\u064A')
    .replace(/[\u0629\u0647]/g, '\u0647')
    .toLocaleLowerCase('ar')
    .replace(SEARCH_SEPARATOR, ' ')
    .trim();
}

/**
 * Barcodes and SKUs keep their separators. Only case, Arabic diacritics and
 * surrounding whitespace are normalised so a scanned `JUICE-01` matches the
 * indexed `juice-01` exactly.
 */
export function normalizeProductCode(value: string): string {
  return value
    .normalize('NFKD')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/\u0640/g, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/[\u0649\u064A]/g, '\u064A')
    .replace(/[\u0629\u0647]/g, '\u0647')
    .toLocaleLowerCase('en')
    .trim();
}
