/** Languages shipped with the app. */
export type Language = 'en' | 'ar';

/** Digit systems a user can pick. */
export type NumeralSystem = 'latn' | 'arab';

/** Calendar systems a user can pick. */
export type CalendarSystem = 'gregory' | 'islamic-umalqura';

export interface LanguageDescriptor {
  code: Language;
  label: string;
  /** Endonym: the language name written in that language. */
  endonym: string;
  dir: 'ltr' | 'rtl';
  locale: string;
}

export const LANGUAGES: LanguageDescriptor[] = [
  { code: 'ar', label: 'Arabic', endonym: 'العربية', dir: 'rtl', locale: 'ar' },
  { code: 'en', label: 'English', endonym: 'English', dir: 'ltr', locale: 'en-US' }
];

export const NUMERAL_SYSTEMS: { code: NumeralSystem; label: string; endonym: string }[] = [
  { code: 'latn', label: 'Western digits (0-9)', endonym: 'أرقام لاتينية (0-9)' },
  { code: 'arab', label: 'Arabic-Indic digits (٠-٩)', endonym: 'أرقام عربية (٠-٩)' }
];

export const CALENDAR_SYSTEMS: { code: CalendarSystem; label: string; endonym: string }[] = [
  { code: 'gregory', label: 'Gregorian', endonym: 'تقويم ميلادي' },
  { code: 'islamic-umalqura', label: 'Hijri', endonym: 'تقويم هجري' }
];

export type TranslationValues = Record<string, string | number | boolean | Date | null | undefined>;

export function directionFor(language: Language): 'ltr' | 'rtl' {
  return language === 'ar' ? 'rtl' : 'ltr';
}

export function localeFor(language: Language): string {
  return LANGUAGES.find(entry => entry.code === language)?.locale ?? 'en-US';
}

export function isLanguage(value: unknown): value is Language {
  return value === 'en' || value === 'ar';
}

export function isNumeralSystem(value: unknown): value is NumeralSystem {
  return value === 'latn' || value === 'arab';
}

export function isCalendarSystem(value: unknown): value is CalendarSystem {
  return value === 'gregory' || value === 'islamic-umalqura';
}

/**
 * CLDR plural categories. Arabic distinguishes zero, one, two, few, many and
 * other, so the rule set is much richer than the English one. The app uses ICU
 * plural messages, but the category list is kept here so the pseudo-locale
 * tests can assert the right forms exist.
 */
export const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralCategory = (typeof PLURAL_CATEGORIES)[number];

export function pluralCategory(language: Language, count: number): PluralCategory {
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

/** Converts Arabic-Indic digits back to Western digits for API payloads. */
export function toWesternDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, char => {
    const code = char.charCodeAt(0);
    const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

/** Converts Western digits to the requested numeral system. */
export function toNumeralSystem(value: string, system: NumeralSystem): string {
  if (system === 'latn') return value;
  return value.replace(/[0-9]/g, char => {
    const code = char.charCodeAt(0) - 48;
    return String.fromCharCode(0x0660 + code);
  });
}
