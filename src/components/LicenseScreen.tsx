import React, { useState } from 'react';
import { Calendar, KeyRound, ShieldCheck } from 'lucide-react';
import { LicenseInfo, CafeTenant } from '../types/stock';
import { ApiService } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';

interface LicenseScreenProps {
  license: LicenseInfo;
  activeCafe: CafeTenant;
  onRefreshEntitlements: () => Promise<void>;
  onShowToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const LicenseScreen: React.FC<LicenseScreenProps> = ({
  license,
  activeCafe,
  onRefreshEntitlements,
  onShowToast
}) => {
  const { t, formatDate } = useI18n();
  const [code, setCode] = useState('');
  const [isApplying, setIsApplying] = useState(false);

  const handleApply = async () => {
    if (!code.trim()) return;
    setIsApplying(true);
    try {
      await ApiService.activateLicenseCode(code.trim());
      setCode('');
      try {
        await onRefreshEntitlements();
      } catch (error) {
        onShowToast(
          error instanceof Error ? error.message : t('admin:license.error.refreshFailed'),
          'err'
        );
        return;
      }
      onShowToast(t('admin:license.toast.activationSuccess'), 'ok');
    } catch (error) {
      onShowToast(
        error instanceof Error ? error.message : t('admin:license.error.activationFailed'),
        'err'
      );
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto pb-24 space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-amber-600" />
          <span>{t('admin:license.screen.title')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">{t('admin:license.screen.subtitle')}</p>
      </div>

      <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {t('admin:license.label.activeTenant')}
            </div>
            <div className="text-lg font-bold text-slate-900 mt-0.5">{activeCafe.name}</div>
            <div className="text-xs text-slate-500 font-mono">
              {t('admin:license.label.tenantId')} <span className="font-semibold text-slate-700">{activeCafe.id}</span>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider bg-slate-50 text-slate-700 border border-slate-200">
            {t(`admin:license.status.${license.status}`)} ({license.tier})
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-5 text-xs">
          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.validUntil')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {license.expiryDate ? formatDate(license.expiryDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
            </div>
          </div>
          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.daysRemaining')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {license.daysLeft} {t('admin:license.unit.days')}
            </div>
          </div>
          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.contact')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">{license.contact}</div>
          </div>
        </div>
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
          <KeyRound className="w-4 h-4 text-amber-600" />
          <span>{t('admin:license.section.applyCode')}</span>
        </h3>
        <p className="text-xs text-slate-500 mb-4">{t('admin:license.section.applyCodeHint')}</p>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={code}
            onChange={event => setCode(event.target.value)}
            placeholder={t('admin:license.placeholder.activationCode')}
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-800"
          />
          <button
            onClick={() => void handleApply()}
            disabled={isApplying || !code.trim()}
            className="h-10 px-5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs rounded-xl transition-colors shadow-xs shrink-0"
          >
            {isApplying ? t('admin:license.button.verifying') : t('admin:license.button.redeem')}
          </button>
        </div>
      </section>
    </div>
  );
};
