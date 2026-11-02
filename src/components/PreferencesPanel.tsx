import React, { useState } from 'react';
import { CalendarDays, Globe2, Hash, Receipt } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { CALENDAR_SYSTEMS, LANGUAGES, NUMERAL_SYSTEMS } from '../i18n/types';
import { loadReceiptPaper, RECEIPT_PAPER_OPTIONS, saveReceiptPaper } from '../services/receiptSettings';
import type { ReceiptPaper } from '../types/pos';

/**
 * The full localisation panel: interface language, digit system and calendar.
 * It is used in settings and on the sign-in screens.
 */
const PAPER_LABEL_KEY: Record<ReceiptPaper, 'pos.paper58' | 'pos.paper80' | 'pos.paperA4'> = {
  '58mm': 'pos.paper58',
  '80mm': 'pos.paper80',
  a4: 'pos.paperA4'
};

export const PreferencesPanel: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { language, setLanguage, numerals, setNumerals, calendar, setCalendar, t } = useI18n();
  const [paper, setPaper] = useState<ReceiptPaper>(() => loadReceiptPaper() ?? '80mm');

  const choosePaper = (next: ReceiptPaper) => {
    setPaper(next);
    saveReceiptPaper(next);
  };

  return (
    <div className={`space-y-4 ${className}`}>
      <section>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
          <Globe2 className="w-3.5 h-3.5" aria-hidden="true" />
          {t('common:language')}
        </h3>
        <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('common:language')}>
          {LANGUAGES.map(entry => {
            const active = entry.code === language;
            return (
              <button
                key={entry.code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setLanguage(entry.code)}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                }`}
              >
                <span className="block">{entry.endonym}</span>
                <span className="block text-[11px] font-normal opacity-70">{entry.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
          <Hash className="w-3.5 h-3.5" aria-hidden="true" />
          {t('common:numerals')}
        </h3>
        <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('common:numerals')}>
          {NUMERAL_SYSTEMS.map(entry => {
            const active = entry.code === numerals;
            return (
              <button
                key={entry.code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setNumerals(entry.code)}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                }`}
              >
                <span className="block">
                  <bdi>{entry.code === 'arab' ? '٠١٢٣٤٥٦٧٨٩' : '0123456789'}</bdi>
                </span>
                <span className="block text-[11px] font-normal opacity-70">{entry.endonym}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
          <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
          {t('common:calendar')}
        </h3>
        <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('common:calendar')}>
          {CALENDAR_SYSTEMS.map(entry => {
            const active = entry.code === calendar;
            return (
              <button
                key={entry.code}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setCalendar(entry.code)}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                }`}
              >
                <span className="block">{entry.endonym}</span>
                <span className="block text-[11px] font-normal opacity-70">{entry.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
          <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
          {t('app:pos.receiptPaper')}
        </h3>
        <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('app:pos.receiptPaper')}>
          {RECEIPT_PAPER_OPTIONS.map(option => {
            const active = option === paper;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => choosePaper(option)}
                className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-400'
                }`}
              >
                {t(`app:${PAPER_LABEL_KEY[option]}`)}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default PreferencesPanel;
