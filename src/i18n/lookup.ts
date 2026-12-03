/**
 * Helpers for the lookup of a translation that may not exist.
 *
 * i18next answers a missing key with the key itself, so `t(key) || fallback`
 * never falls back. These helpers make the fallback work and keep the enum
 * keys in one place.
 */
import type { Translate } from './I18nProvider';
import type { StockItem } from '../types/stock';

/**
 * Translates a key and returns the fallback when the bundle does not answer
 * it. The namespace prefix is stripped by i18next, so both forms are checked.
 */
export function resolveTranslation(
  t: Translate,
  key: string,
  fallback: string
): string {
  const result = t(key);
  if (!result) return fallback;
  const bare = key.includes(':') ? key.slice(key.indexOf(':') + 1) : key;
  if (result === key || result === bare) return fallback;
  return result;
}

/** The catalogue of the categories a cafe can use. */
const CATEGORY_KEYS: Record<string, string> = {
  dairy: 'category.dairy',
  'dairy & milks': 'category.dairy',
  'dairy and milks': 'category.dairy',
  'coffee beans': 'category.coffeeBeans',
  coffee: 'category.coffeeBeans',
  syrups: 'category.syrups',
  'syrups & sauces': 'category.syrups',
  packaging: 'category.packaging',
  'tea & powder': 'category.teaPowder',
  'tea powder': 'category.teaPowder',
  condiments: 'category.condiments',
  bakery: 'category.bakery',
  cleaning: 'category.cleaning',
  drinks: 'category.beverages',
  beverages: 'category.beverages',
  produce: 'category.produce',
  meat: 'category.meat',
  frozen: 'category.frozen',
  snacks: 'category.snacks',
  'personal care': 'category.personalCare',
  household: 'category.household',
  general: 'category.general',
  other: 'category.general',
  miscellaneous: 'category.general'
};

export function localizedProductName(item: Pick<StockItem, 'name' | 'nameEn' | 'nameAr'>, language: string): string {
  return language === 'ar'
    ? item.nameAr?.trim() || item.name
    : item.nameEn?.trim() || item.name;
}

/** The translation key of a category, whatever spelling the data uses. */
export function categoryTranslationKey(category: string | null | undefined): string {
  const normalised = (category ?? '').trim().toLowerCase();
  return `enums:${CATEGORY_KEYS[normalised] ?? 'category.general'}`;
}

/** The translated name of a category, or the original name when unknown. */
export function translateCategory(
  t: Translate,
  category: string | null | undefined
): string {
  const original = (category ?? '').trim();
  if (!original) return t('enums:category.general');
  return resolveTranslation(t, categoryTranslationKey(original), original);
}

/**
 * Translates a value of an enumeration. The bundles keep the original value
 * as the key (`wasteReason.Expired / Curdled`), so the value is tried as it
 * is and in the normalised form the older code used.
 */
export function translateEnum(
  t: Translate,
  group: string,
  value: string | null | undefined,
  fallback?: string
): string {
  const raw = (value ?? '').trim();
  if (!raw) return fallback ?? '';
  const candidates = [
    `enums:${group}.${raw}`,
    `enums:${group}.${raw.replace(/\s+/g, ' ')}`,
    `enums:${group}.${raw.replace(/\s/g, '_').toLowerCase()}`,
    `enums:${group}.${raw.replace(/[\s/]/g, '_').toLowerCase()}`
  ];
  for (const key of candidates) {
    const result = t(key);
    const bare = key.slice(key.indexOf(':') + 1);
    if (result && result !== key && result !== bare) return result;
  }
  return fallback ?? raw;
}

/** The translated unit of a stock item. */
export function translateUnit(t: Translate, unit: string | null | undefined): string {
  const raw = (unit ?? '').trim();
  if (!raw) return '';
  return translateEnum(t, 'unit', raw, raw);
}

/**
 * The translated name of an entitlement feature. The bundle keeps the
 * identifier in camel case (`plan.feature.barcodeScanning`).
 */
export function featureLabel(t: Translate, key: string, fallback: string): string {
  const camel = key.replace(/_([a-z])/g, (_match, char: string) => char.toUpperCase());
  return resolveTranslation(t, `admin:plan.feature.${camel}`, fallback);
}
