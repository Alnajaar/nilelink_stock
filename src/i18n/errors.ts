/**
 * Error codes shared by the API and the client.
 *
 * The server never sends prose: it sends a stable code such as
 * `authentication_required`. The client translates that code with the
 * `errors` namespace, so the same failure is shown in the reader's language
 * whether it came from the network or from a local service.
 */
import { i18next } from './i18n';
import { TranslationValues } from './types';

export const ERROR_NAMESPACE = 'errors';

/** Translates a server error code into the active language. */
export function translateError(code: string, values?: TranslationValues): string {
  if (!code) return '';
  const key = `${ERROR_NAMESPACE}:${code}`;
  const translated = i18next.t(key, values as never) as unknown as string;
  if (translated && translated !== key) return translated;
  // Unknown codes still have to say something useful.
  const generic = i18next.t(`${ERROR_NAMESPACE}:unknown_error`, values as never) as unknown as string;
  return generic && generic !== `${ERROR_NAMESPACE}:unknown_error` ? generic : code;
}

/**
 * An error that carries a translatable code. `message` is a live getter, so
 * the text follows the language even if the user switches while the error is
 * on screen.
 */
export class LocalizedError extends Error {
  readonly code: string;
  readonly values?: TranslationValues;

  constructor(code: string, values?: TranslationValues) {
    super();
    this.name = 'LocalizedError';
    this.code = code;
    this.values = values;
  }

  get message(): string {
    return translateError(this.code, this.values);
  }

  toString(): string {
    return this.message;
  }
}

/** Extracts the error code from an API response body. */
export function errorCodeFromBody(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const candidate = record.error ?? record.code ?? record.errorCode;
  if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  return null;
}
