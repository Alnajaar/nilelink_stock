import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { en, TranslationKey } from './dictionaries/en';
import { ar } from './dictionaries/ar';
import {
  Dictionary,
  Language,
  TranslationValues,
  directionFor,
  interpolate,
  localeFor,
  pluralCategory
} from './types';

const STORAGE_KEY = 'nilelink.lang';

const dictionaries: Record<Language, Dictionary> = {
  en: en as Dictionary,
  ar: ar as Dictionary
};

export type Translate = (key: TranslationKey | string, values?: TranslationValues) => string;

interface I18nContextValue {
  language: Language;
  dir: 'ltr' | 'rtl';
  isRtl: boolean;
  locale: string;
  t: Translate;
  setLanguage: (language: Language) => void;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number, currency: string, options?: Intl.NumberFormatOptions) => string;
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function readStoredLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'ar' || stored === 'en') return stored;
    const browser = window.navigator.language?.toLowerCase();
    if (browser?.startsWith('ar')) return 'ar';
  } catch {
    /* storage can be unavailable in private mode */
  }
  return 'en';
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readStoredLanguage);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    root.dir = directionFor(language);
    try {
      window.localStorage.setItem(STORAGE_KEY, language);
    } catch {
      /* ignore storage failures */
    }
  }, [language]);

  const setLanguage = useCallback((next: Language) => setLanguageState(next), []);

  const t = useCallback<Translate>((key, values) => {
    const active = dictionaries[language];
    const fallback = dictionaries.en;
    let template = active[key as string] ?? fallback[key as string];

    if (template === undefined) {
      // Plurals: key_one / key_other / key_zero / key_two / key_few / key_many
      const count = values?.count;
      if (typeof count === 'number') {
        const category = pluralCategory(language, count);
        template = active[`${key}_${category}`] ?? fallback[`${key}_${category}`] ??
          active[`${key}_other`] ?? fallback[`${key}_other`];
      }
    }

    if (template === undefined) {
      if (import.meta.env.DEV) console.warn(`[i18n] Missing translation for "${key}"`);
      return key;
    }
    return interpolate(template, values);
  }, [language]);

  const formatNumber = useCallback((value: number, options?: Intl.NumberFormatOptions) => {
    try {
      return new Intl.NumberFormat(localeFor(language), options).format(value);
    } catch {
      return String(value);
    }
  }, [language]);

  const formatCurrency = useCallback((value: number, currency: string, options?: Intl.NumberFormatOptions) => {
    try {
      return new Intl.NumberFormat(localeFor(language), {
        style: 'currency',
        currency,
        ...options
      }).format(value);
    } catch {
      return `${value} ${currency}`;
    }
  }, [language]);

  const formatDate = useCallback((value: string | number | Date, options?: Intl.DateTimeFormatOptions) => {
    try {
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) return String(value);
      return new Intl.DateTimeFormat(localeFor(language), {
        dateStyle: 'medium',
        timeStyle: 'short',
        ...options
      }).format(date);
    } catch {
      return String(value);
    }
  }, [language]);

  const value = useMemo<I18nContextValue>(() => {
    const dir = directionFor(language);
    return {
      language,
      dir,
      isRtl: dir === 'rtl',
      locale: localeFor(language),
      t,
      setLanguage,
      formatNumber,
      formatCurrency,
      formatDate
    };
  }, [language, t, setLanguage, formatNumber, formatCurrency, formatDate]);

  return React.createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside <I18nProvider>');
  return context;
}
