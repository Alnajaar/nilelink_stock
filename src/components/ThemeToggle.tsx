import React from 'react';
import { Sun, Moon, MonitorSmartphone } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useI18n } from '../i18n/I18nProvider';

/** Light / dark / follow-the-system switch. */
export const ThemeToggle: React.FC<{ variant?: 'compact' | 'full' }> = ({ variant = 'compact' }) => {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const { t } = useI18n();

  const options: { value: 'light' | 'dark' | 'system'; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: t('common:themeLight'), icon: <Sun className="w-3.5 h-3.5" /> },
    { value: 'dark', label: t('common:themeDark'), icon: <Moon className="w-3.5 h-3.5" /> },
    { value: 'system', label: t('common:themeSystem'), icon: <MonitorSmartphone className="w-3.5 h-3.5" /> }
  ];

  if (variant === 'compact') {
    return (
      <button
        onClick={() => setPreference(resolvedTheme === 'dark' ? 'light' : 'dark')}
        title={t('common:switchTheme')}
        aria-label={`${t('common:switchTheme')}: ${resolvedTheme === 'dark' ? t('common:themeDark') : t('common:themeLight')}`}
        className="h-8 sm:h-9 w-8 sm:w-9 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-amber-300 flex items-center justify-center transition-colors"
      >
        {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-slate-800 border border-slate-700 p-0.5" role="group" aria-label={t('common:theme')}>
      {options.map(option => {
        const active = preference === option.value;
        return (
          <button
            key={option.value}
            onClick={() => setPreference(option.value)}
            aria-pressed={active}
            aria-label={option.label}
            className={`h-7 px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
              active ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            {option.icon}
            <span className="hidden lg:inline">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
};
