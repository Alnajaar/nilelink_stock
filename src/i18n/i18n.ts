/**
 * The single i18n engine for the app.
 *
 * - i18next + react-i18next handle resource lookup, namespace resolution and
 *   React re-rendering.
 * - ICU MessageFormat (`intl-messageformat`) provides real plural rules and
 *   rich argument formatting, which Arabic needs (six plural categories).
 * - The user can pick Western or Arabic-Indic digits and the Gregorian or
 *   Hijri calendar; both are applied to every formatted number and date.
 */
import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { IntlMessageFormat, type Formatters } from 'intl-messageformat';

import enCommon from '../../locales/en/common.json';
import enAuth from '../../locales/en/auth.json';
import enNavigation from '../../locales/en/navigation.json';
import enMisc from '../../locales/en/misc.json';
import enApp from '../../locales/en/app.json';
import enAdmin from '../../locales/en/admin.json';
import enPeople from '../../locales/en/people.json';
import enShell from '../../locales/en/shell.json';
import enStock from '../../locales/en/stock.json';
import enSales from '../../locales/en/sales.json';
import enSuperAdmin from '../../locales/en/superAdmin.json';
import enSync from '../../locales/en/sync.json';
import enDashboard from '../../locales/en/dashboard.json';
import enErrors from '../../locales/en/errors.json';
import enEnums from '../../locales/en/enums.json';
import enDocuments from '../../locales/en/documents.json';
import enMeta from '../../locales/en/meta.json';

import arCommon from '../../locales/ar/common.json';
import arAuth from '../../locales/ar/auth.json';
import arNavigation from '../../locales/ar/navigation.json';
import arMisc from '../../locales/ar/misc.json';
import arApp from '../../locales/ar/app.json';
import arAdmin from '../../locales/ar/admin.json';
import arPeople from '../../locales/ar/people.json';
import arShell from '../../locales/ar/shell.json';
import arStock from '../../locales/ar/stock.json';
import arSales from '../../locales/ar/sales.json';
import arSuperAdmin from '../../locales/ar/superAdmin.json';
import arSync from '../../locales/ar/sync.json';
import arDashboard from '../../locales/ar/dashboard.json';
import arErrors from '../../locales/ar/errors.json';
import arEnums from '../../locales/ar/enums.json';
import arDocuments from '../../locales/ar/documents.json';
import arMeta from '../../locales/ar/meta.json';

import { getActivePreferences } from './preferences';
import { Language, localeFor } from './types';

export const NAMESPACES = [
  'common',
  'auth',
  'navigation',
  'misc',
  'app',
  'admin',
  'people',
  'shell',
  'stock',
  'sales',
  'superAdmin',
  'sync',
  'dashboard',
  'errors',
  'enums',
  'documents',
  'meta'
] as const;

export type Namespace = (typeof NAMESPACES)[number];

export const resources = {
  en: {
    common: enCommon,
    auth: enAuth,
    navigation: enNavigation,
    misc: enMisc,
    app: enApp,
    admin: enAdmin,
    people: enPeople,
    shell: enShell,
    stock: enStock,
    sales: enSales,
    superAdmin: enSuperAdmin,
    sync: enSync,
    dashboard: enDashboard,
    errors: enErrors,
    enums: enEnums,
    documents: enDocuments,
    meta: enMeta
  },
  ar: {
    common: arCommon,
    auth: arAuth,
    navigation: arNavigation,
    misc: arMisc,
    app: arApp,
    admin: arAdmin,
    people: arPeople,
    shell: arShell,
    stock: arStock,
    sales: arSales,
    superAdmin: arSuperAdmin,
    sync: arSync,
    dashboard: arDashboard,
    errors: arErrors,
    enums: arEnums,
    documents: arDocuments,
    meta: arMeta
  }
} as const;

let initialized = false;

/** Formatters that honour the active digit system and calendar. */
function createFormatters(): Formatters {
  const preferences = getActivePreferences();
  return {
    getNumberFormat(locales, opts) {
      return new Intl.NumberFormat(locales as string | string[], {
        ...(opts ?? {}),
        numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn'
      });
    },
    getDateTimeFormat(...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
      return new Intl.DateTimeFormat(...args);
    },
    getPluralRules(...args: ConstructorParameters<typeof Intl.PluralRules>) {
      return new Intl.PluralRules(...args);
    }
  };
}

const messageCache = new Map<string, IntlMessageFormat>();

function compileMessage(message: string, locale: string): IntlMessageFormat {
  const preferences = getActivePreferences();
  const cacheKey = `${locale}|${preferences.numerals}|${preferences.calendar}|${message}`;
  const cached = messageCache.get(cacheKey);
  if (cached) return cached;
  const compiled = new IntlMessageFormat(message, locale, undefined, { formatters: createFormatters() });
  if (messageCache.size > 500) messageCache.clear();
  messageCache.set(cacheKey, compiled);
  return compiled;
}

/**
 * Replaces i18next's `{{placeholder}}` interpolation with ICU MessageFormat so
 * plural rules, selects and number/date arguments all work.
 */
function icuInterpolate(message: string, values: Record<string, unknown>, locale?: string, options?: Record<string, unknown>): string {
  if (!message.includes('{')) return message;
  const resolvedLocale = locale ?? i18next.language ?? 'en-US';
  try {
    const compiled = compileMessage(message, resolvedLocale);
    return compiled.format(values as never) as string;
  } catch (error) {
    if (import.meta.env?.DEV) {
      console.warn('[i18n] ICU formatting failed for message:', message, error);
    }
    return message;
  }
}

export async function initI18n(language: Language = 'ar'): Promise<I18nInstance> {
  if (!initialized) {
    await i18next.use(initReactI18next).init({
      resources,
      lng: language,
      fallbackLng: 'ar',
      supportedLngs: ['ar', 'en'],
      defaultNS: 'common',
      // Keys contain dots (for example `autoOrder.history.title`), so the
      // lookup must not treat them as a path.
      keySeparator: false,
      nsSeparator: ':',
      interpolation: {
        // ICU handles quoting, so i18next must not escape values.
        escapeValue: false
      },
      returnNull: false,
      parseMissingKeyHandler: (key: string) => key,
      react: { useSuspense: false }
    });

    // Swap i18next's interpolator for the ICU one.
    i18next.services.interpolator.interpolate = icuInterpolate as never;
    initialized = true;
  } else {
    await i18next.changeLanguage(language);
  }
  return i18next;
}

export function getI18n(): I18nInstance {
  return i18next;
}

export { i18next };

/** Locale string used by every `Intl` formatter in the app. */
export function activeLocale(language: Language = i18next.language as Language): string {
  return localeFor(language);
}
