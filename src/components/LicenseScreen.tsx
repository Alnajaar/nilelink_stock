import React, { useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Calendar,
  Lock,
  Unlock,
  Copy,
  Check,
  AlertTriangle,
  Info,
  Code,
  Sparkles,
  Server,
  Database,
  Smartphone,
  Layers,
  Wifi
} from 'lucide-react';
import { LicenseInfo, CafeTenant } from '../types/stock';
import { LicenseManager } from '../services/licenseService';
import { useI18n } from '../i18n/I18nProvider';
import { PWAInstallButton } from './PWAInstallButton';

/** Tier identifiers are stable API values; only their display names are translated. */
const TIER_NAME_KEYS: Record<string, string> = {
  Starter: 'admin:license.tier.starter',
  Pro: 'admin:license.tier.pro',
  Enterprise: 'admin:license.tier.enterprise',
  Lifetime: 'admin:license.tier.lifetime'
};

interface LicenseScreenProps {
  license: LicenseInfo;
  activeCafe: CafeTenant;
  tenants: CafeTenant[];
  onRenewLicense: () => void;
  onShowToast: (msg: string, type?: 'ok' | 'err') => void;
  /** The vendor key generator and kill switch are reserved for the SaaS operator. */
  isPlatformAdmin?: boolean;
}

export const LicenseScreen: React.FC<LicenseScreenProps> = ({
  license,
  activeCafe,
  tenants,
  onRenewLicense,
  onShowToast,
  isPlatformAdmin = false
}) => {
  const { t, formatDate } = useI18n();
  // Apply code state
  const [codeToApply, setCodeToApply] = useState('');
  const [isApplying, setIsApplying] = useState(false);

  // Generator state for software owner
  const [targetTenantId, setTargetTenantId] = useState(activeCafe.id);
  const [newExpiryDate, setNewExpiryDate] = useState(
    new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [selectedTier, setSelectedTier] = useState<'Starter' | 'Pro' | 'Enterprise'>('Enterprise');
  const [generatedCode, setGeneratedCode] = useState('');
  const [generatedToken, setGeneratedToken] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);

  const handleApply = async () => {
    if (!codeToApply.trim()) return;
    setIsApplying(true);
    const res = await LicenseManager.verifyAndRedeemCode(codeToApply, activeCafe.id);
    setIsApplying(false);

    if (res.success && res.expiryDate) {
      LicenseManager.saveLicense(activeCafe.id, res.expiryDate, res.tier || 'Enterprise', false);
      onShowToast(res.message, 'ok');
      setCodeToApply('');
      onRenewLicense();
    } else {
      onShowToast(res.message, 'err');
    }
  };

  const handleGenerateKey = async () => {
    const d = new Date(newExpiryDate + 'T23:59:59');
    if (isNaN(d.getTime())) {
      onShowToast(t('admin:license.error.expiryDate'), 'err');
      return;
    }

    const compact = await LicenseManager.generateCompactCode(targetTenantId, d);
    const selectedTenant = tenants.find(tenant => tenant.id === targetTenantId);
    const fullToken = await LicenseManager.generateLicenseToken(
      targetTenantId,
      selectedTenant?.name || targetTenantId,
      d,
      selectedTier
    );

    setGeneratedCode(compact);
    setGeneratedToken(fullToken);
    onShowToast(t('admin:license.toast.keyGenerated', { tenantId: targetTenantId }), 'ok');
  };

  const handleToggleKillSwitch = (revoked: boolean) => {
    LicenseManager.setRevocation(activeCafe.id, revoked);
    onRenewLicense();
    onShowToast(
      revoked
        ? t('admin:license.toast.killSwitchOn', { name: activeCafe.name })
        : t('admin:license.toast.killSwitchOff', { name: activeCafe.name }),
      revoked ? 'err' : 'ok'
    );
  };

  return (
    <div className="max-w-4xl mx-auto pb-24 space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-amber-600" />
          <span>{t('admin:license.screen.title')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {t('admin:license.screen.subtitle')}
        </p>
      </div>

      {/* 1. Current Active License Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {t('admin:license.label.activeTenant')}
            </div>
            <div className="text-lg font-bold text-slate-900 mt-0.5">{license.cafeName}</div>
            <div className="text-xs text-slate-500 font-mono">
              {t('admin:license.label.tenantId')} <span className="font-semibold text-slate-700">{license.cafeId}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono uppercase tracking-wider flex items-center gap-1.5 ${
                license.status === 'active'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : license.status === 'warning'
                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              <div
                className={`w-2 h-2 rounded-full ${
                  license.status === 'active'
                    ? 'bg-emerald-500'
                    : license.status === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-red-500'
                }`}
              />
              <span>{t(`admin:license.status.${license.status}`)} ({TIER_NAME_KEYS[license.tier] ? t(TIER_NAME_KEYS[license.tier]) : license.tier})</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 text-xs">
          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.validUntil')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">
              {formatDate(license.expiryDate, { day: 'numeric', month: 'short', year: 'numeric' })}
            </div>
          </div>

          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.daysRemaining')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
              {license.daysLeft} {t('admin:license.unit.days')}
            </div>
          </div>

          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.encryption')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono">
              HMAC-SHA256
            </div>
          </div>

          <div>
            <div className="text-slate-400 font-medium">{t('admin:license.label.tamperGuard')}</div>
            <div className="text-sm font-bold text-emerald-600 mt-0.5">
              {t('admin:license.value.hardwareBound')}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Apply Renewal Code */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-2">
          <KeyRound className="w-4 h-4 text-amber-600" />
          <span>{t('admin:license.section.applyCode')}</span>
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          {t('admin:license.section.applyCodeHint')}
        </p>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={codeToApply}
            onChange={e => setCodeToApply(e.target.value.toUpperCase())}
            placeholder={t('admin:license.placeholder.activationCode')}
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-800"
          />
          <button
            onClick={handleApply}
            disabled={isApplying || !codeToApply.trim()}
            className="h-10 px-5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs rounded-xl transition-colors shadow-xs shrink-0"
          >
            {isApplying ? t('admin:license.button.verifying') : t('admin:license.button.redeem')}
          </button>
        </div>
      </div>

      {/* 3. Software Owner & Reseller Toolkit — SaaS operator only */}
      {isPlatformAdmin && (
      <div className="bg-slate-900 text-slate-100 rounded-2xl p-5 sm:p-6 shadow-xl border border-slate-800">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <h3 className="text-sm font-bold text-white">
              {t('admin:license.section.adminToolkit')}
            </h3>
          </div>
          <span className="text-[11px] text-amber-400 font-mono">{t('admin:license.label.masterMode')}</span>
        </div>

        <p className="text-xs text-slate-400 mb-4">
          {t('admin:license.section.adminToolkitHint')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              {t('admin:license.field.targetClient')}
            </label>
            <select
              value={targetTenantId}
              onChange={e => setTargetTenantId(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
            >
              {tenants.map(tenant => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name} ({tenant.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              {t('admin:license.field.newExpiryDate')}
            </label>
            <input
              type="date"
              value={newExpiryDate}
              onChange={e => setNewExpiryDate(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              {t('admin:license.field.licenseTier')}
            </label>
            <select
              value={selectedTier}
              onChange={e => setSelectedTier(e.target.value as any)}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
            >
              <option value="Enterprise">{t('admin:license.tier.enterpriseOption')}</option>
              <option value="Pro">{t('admin:license.tier.proOption')}</option>
              <option value="Starter">{t('admin:license.tier.starterOption')}</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <button
            onClick={() => {
              const d = new Date();
              d.setDate(d.getDate() + 30);
              setNewExpiryDate(d.toISOString().slice(0, 10));
            }}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] text-slate-300"
          >
            {t('admin:license.button.plus30')}
          </button>
          <button
            onClick={() => {
              const d = new Date();
              d.setDate(d.getDate() + 90);
              setNewExpiryDate(d.toISOString().slice(0, 10));
            }}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] text-slate-300"
          >
            {t('admin:license.button.plus90')}
          </button>
          <button
            onClick={() => {
              const d = new Date();
              d.setFullYear(d.getFullYear() + 1);
              setNewExpiryDate(d.toISOString().slice(0, 10));
            }}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] text-slate-300"
          >
            {t('admin:license.button.plus1Year')}
          </button>
        </div>

        <button
          onClick={handleGenerateKey}
          className="w-full h-10 bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs rounded-xl transition-colors shadow-md shadow-amber-950/40"
        >
          {t('admin:license.button.generateKey')}
        </button>

        {generatedCode && (
          <div className="mt-4 p-3.5 bg-slate-950 border border-amber-500/40 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">{t('admin:license.label.compactKey')}</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(generatedCode);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 2000);
                  onShowToast(t('admin:license.toast.keyCopied'), 'ok');
                }}
                className="text-amber-400 hover:underline flex items-center gap-1 font-semibold"
              >
                {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey ? t('admin:license.button.copied') : t('admin:license.button.copy')}</span>
              </button>
            </div>
            <div className="font-mono font-bold text-amber-300 text-sm tracking-wider select-all">
              {generatedCode}
            </div>
            <div className="text-[11px] text-slate-400">
              {t('admin:license.hint.sendCode', { date: newExpiryDate })}
            </div>
          </div>
        )}

        {/* Remote Kill-Switch Demonstration */}
        <div className="mt-5 pt-4 border-t border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-white">{t('admin:license.section.killSwitch')}</div>
            <div className="text-[11px] text-slate-400">
              {t('admin:license.section.killSwitchHint')}
            </div>
          </div>
          <button
            onClick={() => handleToggleKillSwitch(license.status !== 'revoked')}
            className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
              license.status === 'revoked'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-red-600 hover:bg-red-500 text-white'
            }`}
          >
            {license.status === 'revoked' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            <span>{license.status === 'revoked' ? t('admin:license.button.restoreAccess') : t('admin:license.button.deactivateTerminal')}</span>
          </button>
        </div>
      </div>
      )}

      {/* 4. Progressive Web App (PWA) & Local IndexedDB Engine */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-amber-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {t('admin:license.section.pwa')}
              </h3>
              <p className="text-xs text-slate-500">
                {t('admin:license.section.pwaHint')}
              </p>
            </div>
          </div>
          <PWAInstallButton variant="prominent" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100 space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Database className="w-4 h-4 text-amber-600" />
              <span>{t('admin:license.pwa.indexedDb')}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              {t('admin:license.pwa.indexedDbHint')}
            </p>
          </div>

          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100 space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Wifi className="w-4 h-4 text-emerald-600" />
              <span>{t('admin:license.pwa.backgroundSync')}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              {t('admin:license.pwa.backgroundSyncHint')}
            </p>
          </div>

          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-100 space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Layers className="w-4 h-4 text-blue-600" />
              <span>{t('admin:license.pwa.precaching')}</span>
            </div>
            <p className="text-[11px] text-slate-500">
              {t('admin:license.pwa.precachingHint')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
