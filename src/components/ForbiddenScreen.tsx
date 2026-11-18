import React from 'react';
import { ShieldX, ArrowLeft } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';

interface ForbiddenScreenProps {
  view?: string | null;
  onBack: () => void;
}

/**
 * Shown when a user opens a view their role is not allowed to use, for example
 * by typing `?view=plan` in the address bar. The API rejects the same request
 * with 403, so this screen only mirrors a decision the server also enforces.
 */
export const ForbiddenScreen: React.FC<ForbiddenScreenProps> = ({ view, onBack }) => {
  const { t } = useI18n();

  return (
    <div className="max-w-md mx-auto mt-8 px-2">
      <div className="rounded-2xl border border-red-200 bg-white p-6 sm:p-8 text-center shadow-sm">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center">
          <ShieldX className="w-7 h-7 text-red-600" />
        </div>
        <p className="mt-4 text-xs font-bold uppercase tracking-widest text-red-600">403</p>
        <h1 className="mt-1 text-lg font-bold text-slate-900">{t('navigation:header.forbiddenTitle')}</h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          {t('navigation:header.forbiddenBody')}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-6 h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 rtl-flip" />
          {t('navigation:header.backToWorkspace')}
        </button>
      </div>
    </div>
  );
};
