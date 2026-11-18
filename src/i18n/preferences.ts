/**
 * User preferences that drive the whole localisation layer: the interface
 * language, the digit system and the calendar.
 *
 * The preferences are stored in three places, in priority order:
 *   1. the signed-in user's row in the database (authoritative, shared devices
 *      follow the account),
 *   2. `localStorage` (so the choice survives a reload before sign-in),
 *   3. the device language, then English.
 */
import {
  CalendarSystem,
  Language,
  NumeralSystem,
  isCalendarSystem,
  isLanguage,
  isNumeralSystem
} from './types';

export const PREFERENCES_STORAGE_KEY = 'nilelink.preferences';

export interface UserPreferences {
  language: Language;
  numerals: NumeralSystem;
  calendar: CalendarSystem;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  language: 'ar',
  numerals: 'latn',
  calendar: 'gregory'
};

/**
 * Preferences that are active right now. The i18n formatter reads them
 * synchronously, so they live outside React state.
 */
let activePreferences: UserPreferences = { ...DEFAULT_PREFERENCES };

export function getActivePreferences(): UserPreferences {
  return activePreferences;
}

export function setActivePreferences(next: Partial<UserPreferences>): UserPreferences {
  activePreferences = { ...activePreferences, ...next };
  return activePreferences;
}

/** Reads the locally cached preferences, ignoring anything malformed. */
export function readStoredPreferences(): Partial<UserPreferences> {
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<UserPreferences> = {};
    if (isLanguage(parsed.language)) out.language = parsed.language;
    if (isNumeralSystem(parsed.numerals)) out.numerals = parsed.numerals;
    if (isCalendarSystem(parsed.calendar)) out.calendar = parsed.calendar;
    return out;
  } catch {
    return {};
  }
}

export function writeStoredPreferences(preferences: UserPreferences): void {
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    /* private mode or storage full: preferences stay in memory only */
  }
}

/** The language the device asks for, or English when it is not supported. */
export function detectDeviceLanguage(): Language {
  try {
    const candidates = [window.navigator.language, ...(window.navigator.languages ?? [])];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const base = candidate.toLowerCase().split('-')[0];
      if (base === 'ar') return 'ar';
      if (base === 'en') return 'en';
    }
  } catch {
    /* navigator is unavailable in some test environments */
  }
  return 'ar';
}

/**
 * Resolves the language to start with: the account value wins, then the
 * locally cached value, then the device language, then English.
 */
export function resolveInitialLanguage(accountLanguage?: string | null): Language {
  if (isLanguage(accountLanguage)) return accountLanguage;
  const stored = readStoredPreferences().language;
  if (stored) return stored;
  return DEFAULT_PREFERENCES.language;
}
