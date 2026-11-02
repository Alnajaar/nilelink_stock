/**
 * Server-side translation lookup.
 *
 * The Cloudflare runtime has no React and no i18next, so the locale bundles
 * are read directly from disk. Only the `documents` namespace is needed on the
 * server (email subjects and bodies).
 */
import enDocuments from '../../../locales/en/documents.json';
import arDocuments from '../../../locales/ar/documents.json';

export type ServerLanguage = 'en' | 'ar';

const BUNDLES: Record<ServerLanguage, Record<string, string>> = {
  en: enDocuments,
  ar: arDocuments
};

export function normalizeLanguage(value: unknown): ServerLanguage {
  if (typeof value === 'string') {
    const base = value.toLowerCase().split('-')[0];
    if (base === 'ar') return 'ar';
    if (base === 'en') return 'en';
  }
  return 'en';
}

/** Replaces `{name}` placeholders with the supplied values. */
export function interpolate(message: string, values?: Record<string, unknown>): string {
  if (!values) return message;
  return message.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined || value === null ? match : String(value);
  });
}

/**
 * Translates a `documents` template key in the requested language and falls
 * back to English when the key is missing.
 */
export function translateDocument(
  language: ServerLanguage,
  key: string,
  values?: Record<string, unknown>
): string {
  const message = BUNDLES[language][key] ?? BUNDLES.en[key];
  if (message === undefined) return key;
  return interpolate(message, values);
}
