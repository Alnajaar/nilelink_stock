import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { useTranslation } from 'react-i18next';

import { initI18n, i18next } from './i18n';
import {
  DEFAULT_PREFERENCES,
  UserPreferences,
  getActivePreferences,
  readStoredPreferences,
  resolveInitialLanguage,
  setActivePreferences,
  writeStoredPreferences
} from './preferences';
import { loadAccountPreferences, saveAccountPreferences } from '../services/preferencesService';
import { getCurrencyConfig, minorToMajor, normalizeCurrencyCode } from '../../shared/currency';
import {
  CalendarSystem,
  Language,
  NumeralSystem,
  TranslationValues,
  directionFor,
  localeFor
} from './types';

export type Translate = (key: string, values?: TranslationValues) => string;

interface I18nContextValue {
  language: Language;
  dir: 'ltr' | 'rtl';
  isRtl: boolean;
  locale: string;
  t: Translate;
  setLanguage: (language: Language) => void;
  numerals: NumeralSystem;
  calendar: CalendarSystem;
  setNumerals: (numerals: NumeralSystem) => void;
  setCalendar: (calendar: CalendarSystem) => void;
  preferences: UserPreferences;
  applyPreferences: (next: Partial<UserPreferences>) => void;
  /** Called once the signed-in user's saved preferences have been loaded. */
  hydrateFromAccount: (preferences: Partial<UserPreferences> | null) => void;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number, currency: string, options?: Intl.NumberFormatOptions) => string;
  /** Formats integer minor units (1250 -> $12.50) without leaving integer math. */
  formatCurrencyMinor: (minor: number, currency: string, options?: Intl.NumberFormatOptions) => string;
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: string | number | Date) => string;
  formatTime: (value: string | number | Date) => string;
  formatRelative: (value: string | number | Date, unit?: Intl.RelativeTimeFormatUnit) => string;
  formatUnit: (value: number, unit: string, options?: Intl.NumberFormatOptions) => string;
  formatPercent: (value: number, options?: Intl.NumberFormatOptions) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function applyDocumentAttributes(language: Language, numerals: NumeralSystem, calendar: CalendarSystem) {
  const root = document.documentElement;
  root.lang = language;
  root.dir = directionFor(language);
  root.dataset.numerals = numerals;
  root.dataset.calendar = calendar;
}

/**
 * Keeps the browser chrome in the active language: the tab title, the meta
 * description used by search engines and link previews, and the PWA manifest
 * that the home screen icon uses.
 */
function applyDocumentMetadata(language: Language, translate: (key: string) => string) {
  const title = translate('meta:title');
  const description = translate('meta:description');
  const shortTitle = translate('meta:shortTitle');

  document.title = title;
  setMetaContent('name', 'description', description);
  setMetaContent('property', 'og:title', title);
  setMetaContent('property', 'og:description', description);
  setMetaContent('property', 'og:locale', language === 'ar' ? 'ar_AR' : 'en_US');
  setMetaContent('name', 'apple-mobile-web-app-title', shortTitle);

  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifest) {
    const target = language === 'ar' ? '/manifest.ar.json' : '/manifest.json';
    if (manifest.getAttribute('href') !== target) manifest.setAttribute('href', target);
  }
}

function setMetaContent(attribute: 'name' | 'property', key: string, content: string) {
  const element = document.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (element) element.setAttribute('content', content);
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const { t: translate, i18n } = useTranslation();
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    const stored = readStoredPreferences();
    const language = resolveInitialLanguage();
    return {
      language,
      numerals: stored.numerals ?? DEFAULT_PREFERENCES.numerals,
      calendar: stored.calendar ?? DEFAULT_PREFERENCES.calendar
    };
  });
  const hydrated = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);

  /**
   * Pulls the account preferences once the user signs in. The event is
   * dispatched by the sign-in flow so the interface follows the account even
   * when the user switches later on.
   */
  useEffect(() => {
    let cancelled = false;

    const sync = async () => {
      const account = await loadAccountPreferences();
      if (cancelled || !account) return;
      hydrated.current = true;
      setPreferences(current => {
        if (
          current.language === account.language &&
          current.numerals === account.numerals &&
          current.calendar === account.calendar
        ) {
          return current;
        }
        return {
          language: account.language,
          numerals: account.numerals,
          calendar: account.calendar
        };
      });
    };

    void sync();
    const onSessionChange = () => {
      void sync();
    };
    window.addEventListener('nilelink:session-changed', onSessionChange);
    return () => {
      cancelled = true;
      window.removeEventListener('nilelink:session-changed', onSessionChange);
    };
  }, []);

  // Persist the choice to the account so it follows the user to other devices.
  useEffect(() => {
    if (!hydrated.current) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void saveAccountPreferences(preferences);
    }, 600);
    return () => window.clearTimeout(saveTimer.current);
  }, [preferences]);

  // Keep the engine in sync with the React state.
  useEffect(() => {
    setActivePreferences(preferences);
    writeStoredPreferences(preferences);
    applyDocumentAttributes(preferences.language, preferences.numerals, preferences.calendar);
    applyDocumentMetadata(preferences.language, key => translate(key) as unknown as string);
    if (i18n.language !== preferences.language) {
      void i18n.changeLanguage(preferences.language);
    }
  }, [preferences, i18n, translate]);

  // Load the account preferences once the user signs in.
  const hydrateFromAccount = useCallback((next: Partial<UserPreferences> | null) => {
    if (!next) return;
    setPreferences(current => {
      const merged = { ...current };
      if (next.language) merged.language = next.language;
      if (next.numerals) merged.numerals = next.numerals;
      if (next.calendar) merged.calendar = next.calendar;
      return merged;
    });
  }, []);

  const applyPreferences = useCallback((next: Partial<UserPreferences>) => {
    setPreferences(current => ({ ...current, ...next }));
  }, []);

  const setLanguage = useCallback((language: Language) => {
    setPreferences(current => (current.language === language ? current : { ...current, language }));
  }, []);

  const setNumerals = useCallback((numerals: NumeralSystem) => {
    setPreferences(current => (current.numerals === numerals ? current : { ...current, numerals }));
  }, []);

  const setCalendar = useCallback((calendar: CalendarSystem) => {
    setPreferences(current => (current.calendar === calendar ? current : { ...current, calendar }));
  }, []);

  const t = useCallback<Translate>(
    (key, values) => translate(key, values as never) as unknown as string,
    [translate]
  );

  const numberOptions = useCallback(
    (options?: Intl.NumberFormatOptions): Intl.NumberFormatOptions => ({
      ...options,
      numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn'
    }),
    [preferences.numerals]
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) => {
      try {
        return new Intl.NumberFormat(localeFor(preferences.language), numberOptions(options)).format(value);
      } catch {
        return String(value);
      }
    },
    [preferences.language, numberOptions]
  );

  const formatCurrency = useCallback(
    (value: number, currency: string, options?: Intl.NumberFormatOptions) => {
      try {
        return new Intl.NumberFormat(localeFor(preferences.language), numberOptions({
          style: 'currency',
          currency,
          ...options
        })).format(value);
      } catch {
        return `${value} ${currency}`;
      }
    },
    [preferences.language, numberOptions]
  );

  const formatCurrencyMinor = useCallback(
    (minor: number, currency: string, options?: Intl.NumberFormatOptions) => {
      const normalized = normalizeCurrencyCode(currency);
      const config = getCurrencyConfig(normalized);
      const rounded = Math.trunc(minor);
      const amount = minorToMajor(rounded, normalized);
      try {
        return new Intl.NumberFormat(localeFor(preferences.language), numberOptions({
          style: 'currency',
          currency: normalized,
          minimumFractionDigits: config.fractionDigits,
          maximumFractionDigits: config.fractionDigits,
          ...options
        })).format(amount);
      } catch {
        return `${amount.toFixed(config.fractionDigits)} ${config.symbol}`;
      }
    },
    [preferences.language, numberOptions]
  );

  const formatPercent = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) => {
      try {
        return new Intl.NumberFormat(localeFor(preferences.language), numberOptions({
          style: 'percent',
          ...options
        })).format(value);
      } catch {
        return `${value}%`;
      }
    },
    [preferences.language, numberOptions]
  );

  const dateOptions = useCallback(
    (options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions => ({
      calendar: preferences.calendar,
      ...options
    }),
    [preferences.calendar]
  );

  const toDate = useCallback((value: string | number | Date): Date | null => {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }, []);

  const formatDate = useCallback(
    (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => {
      const date = toDate(value);
      if (!date) return String(value);
      try {
        return new Intl.DateTimeFormat(localeFor(preferences.language), dateOptions({
          dateStyle: 'medium',
          ...options
        })).format(date);
      } catch {
        return date.toISOString().slice(0, 10);
      }
    },
    [preferences.language, dateOptions, toDate]
  );

  const formatDateTime = useCallback(
    (value: string | number | Date) => {
      const date = toDate(value);
      if (!date) return String(value);
      try {
        return new Intl.DateTimeFormat(localeFor(preferences.language), dateOptions({
          dateStyle: 'medium',
          timeStyle: 'short'
        })).format(date);
      } catch {
        return date.toISOString();
      }
    },
    [preferences.language, dateOptions, toDate]
  );

  const formatTime = useCallback(
    (value: string | number | Date) => {
      const date = toDate(value);
      if (!date) return String(value);
      try {
        return new Intl.DateTimeFormat(localeFor(preferences.language), dateOptions({
          timeStyle: 'short'
        })).format(date);
      } catch {
        return date.toISOString().slice(11, 16);
      }
    },
    [preferences.language, dateOptions, toDate]
  );

  const formatRelative = useCallback(
    (value: string | number | Date, unit: Intl.RelativeTimeFormatUnit = 'day') => {
      const date = toDate(value);
      if (!date) return String(value);
      const diffMs = date.getTime() - Date.now();
      const divisors: Record<string, number> = {
        year: 365 * 24 * 60 * 60 * 1000,
        month: 30 * 24 * 60 * 60 * 1000,
        week: 7 * 24 * 60 * 60 * 1000,
        day: 24 * 60 * 60 * 1000,
        hour: 60 * 60 * 1000,
        minute: 60 * 1000,
        second: 1000
      };
      const amount = Math.round(diffMs / divisors[unit]);
      try {
        return new Intl.RelativeTimeFormat(localeFor(preferences.language), { numeric: 'auto' })
          .format(amount, unit as Intl.RelativeTimeFormatUnit);
      } catch {
        return String(value);
      }
    },
    [preferences.language]
  );

  const formatUnit = useCallback(
    (value: number, unit: string, options?: Intl.NumberFormatOptions) => {
      try {
        return new Intl.NumberFormat(localeFor(preferences.language), numberOptions({
          style: 'unit',
          unit,
          unitDisplay: 'short',
          ...options
        })).format(value);
      } catch {
        return `${value} ${unit}`;
      }
    },
    [preferences.language, numberOptions]
  );

  const value = useMemo<I18nContextValue>(() => {
    const dir = directionFor(preferences.language);
    return {
      language: preferences.language,
      dir,
      isRtl: dir === 'rtl',
      locale: localeFor(preferences.language),
      t,
      setLanguage,
      numerals: preferences.numerals,
      calendar: preferences.calendar,
      setNumerals,
      setCalendar,
      preferences,
      applyPreferences,
      hydrateFromAccount,
      formatNumber,
      formatCurrency,
      formatCurrencyMinor,
      formatDate,
      formatDateTime,
      formatTime,
      formatRelative,
      formatUnit,
      formatPercent
    };
  }, [
    preferences,
    t,
    setLanguage,
    setNumerals,
    setCalendar,
    applyPreferences,
    hydrateFromAccount,
    formatNumber,
    formatCurrency,
    formatCurrencyMinor,
    formatDate,
    formatDateTime,
    formatTime,
    formatRelative,
    formatUnit,
    formatPercent
  ]);

  return React.createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside <I18nProvider>');
  return context;
}

export { initI18n, i18next, getActivePreferences };
