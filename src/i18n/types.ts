/** Languages shipped with the app. */
export type Language = 'en' | 'ar';

export const LANGUAGES: { code: Language; label: string; dir: 'ltr' | 'rtl'; locale: string }[] = [
  { code: 'en', label: 'English', dir: 'ltr', locale: 'en-US' },
  { code: 'ar', label: 'العربية', dir: 'rtl', locale: 'ar' }
];

export type TranslationValues = Record<string, string | number>;

export type Dictionary = Record<string, string>;

export function directionFor(language: Language): 'ltr' | 'rtl' {
  return language === 'ar' ? 'rtl' : 'ltr';
}

export function localeFor(language: Language): string {
  return LANGUAGES.find(entry => entry.code === language)?.locale ?? 'en-US';
}

/**
 * CLDR plural categories. Arabic distinguishes zero, one, two, few, many and
 * other, so the rule set is much richer than the English one.
 */
export function pluralCategory(language: Language, count: number): string {
  const n = Math.abs(count);
  if (language === 'ar') {
    if (n === 0) return 'zero';
    if (n === 1) return 'one';
    if (n === 2) return 'two';
    const mod100 = n % 100;
    if (mod100 >= 3 && mod100 <= 10) return 'few';
    if (mod100 >= 11 && mod100 <= 99) return 'many';
    return 'other';
  }
  return n === 1 ? 'one' : 'other';
}

/** Replaces `{name}` placeholders with the supplied values. */
export function interpolate(template: string, values?: TranslationValues): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined || value === null ? match : String(value);
  });
}
