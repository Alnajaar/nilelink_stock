import React from 'react';
import { Languages } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { LANGUAGES } from '../i18n/types';

/**
 * Compact language switcher used in the app header, on the sign-in screens
 * and in settings. Switching is instant: the interface re-renders in the new
 * language without a reload, so nothing the user typed is lost.
 */
export const LanguageSwitcher: React.FC<{ variant?: 'compact' | 'full' }> = ({ variant = 'compact' }) => {
  const { language, setLanguage, t } = useI18n();

  return (
    <div
      className="flex items-center gap-0.5 rounded-lg bg-slate-800 border border-slate-700 p-0.5"
      role="group"
      aria-label={t('common:switchLanguage')}
    >
      {variant === 'full' && (
        <Languages className="w-3.5 h-3.5 text-slate-400 mx-1 rtl-flip" aria-hidden="true" />
      )}
      {LANGUAGES.map(entry => {
        const active = entry.code === language;
        return (
          <button
            key={entry.code}
            type="button"
            onClick={() => setLanguage(entry.code)}
            aria-pressed={active}
            title={entry.endonym}
            className={`h-7 px-2 rounded-md text-[11px] font-bold transition-colors ${
              active
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            {entry.code === 'ar' ? 'ع' : 'EN'}
          </button>
        );
      })}
    </div>
  );
};

export default LanguageSwitcher;
