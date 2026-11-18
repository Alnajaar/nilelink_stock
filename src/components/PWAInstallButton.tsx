import React, { useState } from 'react';
import { Download, Share2, PlusSquare, X, CheckCircle2, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useI18n } from '../i18n/I18nProvider';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'prominent' | 'nav';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'compact',
  className = ''
}) => {
  const { t } = useI18n();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already installed as standalone PWA, don't show the install button
  if (isInstalled) {
    return null;
  }

  // Not installable yet and not iOS -> don't clutter UI unless triggered
  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleInstallClick = () => {
    if (isInstallable) {
      install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'compact' && (
        <button
          onClick={handleInstallClick}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 transition-all active:scale-95 shadow-2xs ${className}`}
          title={t('shell:install.title.compact')}
        >
          <Download className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span className="hidden sm:inline">{t('shell:install.button.app')}</span>
          <span className="sm:hidden">{t('shell:install.button.short')}</span>
        </button>
      )}

      {variant === 'nav' && (
        <button
          onClick={handleInstallClick}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 transition-all shadow-xs ${className}`}
        >
          <Smartphone className="w-4 h-4 text-amber-400" />
          <span>{t('shell:install.button.nav')}</span>
        </button>
      )}

      {variant === 'prominent' && (
        <button
          onClick={handleInstallClick}
          className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 transition-all shadow-sm active:scale-98 ${className}`}
        >
          <Download className="w-4 h-4" />
          <span>{t('shell:install.button.prominent')}</span>
        </button>
      )}

      {/* iOS Safari Installation Instruction Modal */}
      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl border border-slate-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-600">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{t('shell:install.ios.title')}</h3>
                  <p className="text-[11px] text-slate-500">{t('shell:install.ios.subtitle')}</p>
                </div>
              </div>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 py-2 text-xs text-slate-700">
              <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <div className="w-6 h-6 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center shrink-0 font-bold text-xs">
                  1
                </div>
                <div>
                  <span className="font-semibold text-slate-900">{t('shell:install.ios.step1.title')}</span>
                  <div className="flex items-center gap-1.5 text-slate-500 text-[11px] mt-0.5">
                    {t('shell:install.ios.step1.before')} <Share2 className="w-3.5 h-3.5 text-blue-600 inline" /> {t('shell:install.ios.step1.after')}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <div className="w-6 h-6 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 font-bold text-xs">
                  2
                </div>
                <div>
                  <span className="font-semibold text-slate-900">{t('shell:install.ios.step2.title')}</span>
                  <div className="flex items-center gap-1.5 text-slate-500 text-[11px] mt-0.5">
                    {t('shell:install.ios.step2.before')} <PlusSquare className="w-3.5 h-3.5 text-slate-700 inline" />{' '}
                    {t('shell:install.ios.step2.after')}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <div className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 font-bold text-xs">
                  3
                </div>
                <div>
                  <span className="font-semibold text-slate-900">{t('shell:install.ios.step3.title')}</span>
                  <div className="text-slate-500 text-[11px] mt-0.5">
                    {t('shell:install.ios.step3.body')}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-emerald-600 flex items-center gap-1 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('shell:install.ios.offlineEnabled')}
              </span>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="px-4 py-2 bg-slate-900 text-white font-semibold text-xs rounded-xl hover:bg-slate-800"
              >
                {t('shell:install.ios.gotIt')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
