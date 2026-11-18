/**
 * Reads and writes the signed-in user's interface preferences.
 *
 * The server is the source of truth so the choice follows the account, but
 * the client also caches it locally so the interface is already correct on
 * the very first paint, before the network answers.
 */
import { CalendarSystem, Language, NumeralSystem } from '../i18n/types';
import { UserPreferences } from '../i18n/preferences';

export interface AccountPreferences {
  language: Language;
  numerals: NumeralSystem;
  calendar: CalendarSystem;
}

/**
 * Loads the preferences of the signed-in user. Returns `null` when nobody is
 * signed in (the API answers 401) so the caller can keep the local values.
 */
export async function loadAccountPreferences(): Promise<AccountPreferences | null> {
  try {
    const response = await fetch('/api/me/preferences', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { preferences?: Partial<AccountPreferences> };
    const preferences = data.preferences;
    if (!preferences) return null;
    return {
      language: preferences.language === 'ar' ? 'ar' : 'en',
      numerals: preferences.numerals === 'arab' ? 'arab' : 'latn',
      calendar: preferences.calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
    };
  } catch {
    return null;
  }
}

/**
 * Persists the preferences for the signed-in user. Failures are ignored on
 * purpose: the interface must keep working offline.
 */
export async function saveAccountPreferences(preferences: UserPreferences): Promise<boolean> {
  try {
    const response = await fetch('/api/me/preferences', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(preferences)
    });
    return response.ok;
  } catch {
    return false;
  }
}
