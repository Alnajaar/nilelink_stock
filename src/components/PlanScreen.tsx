import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, Check, X, Sparkles, AlertTriangle, CalendarClock, Gauge, KeyRound, ReceiptText, Send } from 'lucide-react';
import { SubscriptionPlan, TenantEntitlements, TenantBilling } from '../types/stock';
import { ApiService } from '../services/apiService';
import {
  FEATURE_KEYS,
  FEATURE_LABELS,
  featureEnabled,
  limitValue,
  formatLimit
} from '../data/entitlementMeta';
import { useI18n } from '../i18n/I18nProvider';
import { featureLabel as translateFeatureLabel } from '../i18n/lookup';
import { getBusinessTypeCopyKey } from '../businessTypes';

/** Plan identifiers are stable API values; only their display names are translated. */
const PLAN_NAME_KEYS: Record<string, string> = {
  'plan-starter': 'starter',
  'plan-pro': 'growth',
  'plan-enterprise': 'enterprise',
  'plan-lifetime': 'lifetime',
  'plan-free': 'free'
};

interface PlanScreenProps {
  entitlements: TenantEntitlements | null;
  plans: SubscriptionPlan[];
  businessType?: string | null;
  onOpenUpgrade: () => void;
  onRefreshEntitlements?: () => Promise<void>;
}

const TERM_OPTIONS = [3, 6, 12, 24];

const monthlyPrice = (plan: SubscriptionPlan): number => {
  switch (plan.billingPeriod) {
    case 'quarterly': return plan.price / 3;
    case 'annual': return plan.price / 12;
    case 'lifetime': return plan.price;
    default: return plan.price;
  }
};

/**
 * Owner-only subscription, billing and usage screen.
 *
 * The API rejects this data for every other role (`plan.view` permission), so
 * the screen is only ever mounted for the business owner.
 */
export const PlanScreen: React.FC<PlanScreenProps> = ({ entitlements, plans, businessType, onOpenUpgrade, onRefreshEntitlements }) => {
  const { t, formatCurrency, formatDate } = useI18n();
  const [billing, setBilling] = useState<TenantBilling | null>(null);
  const [activationCode, setActivationCode] = useState('');
  const [renewalPlanId, setRenewalPlanId] = useState('');
  const [renewalTerm, setRenewalTerm] = useState(12);
  const [renewalNote, setRenewalNote] = useState('');
  const [busy, setBusy] = useState<'activate' | 'renew' | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const loadBilling = useCallback(async () => {
    if (!entitlements?.tenantId) return;
    try {
      setBilling(await ApiService.getTenantBilling(entitlements.tenantId));
    } catch {
      setBilling(null);
    }
  }, [entitlements?.tenantId]);

  useEffect(() => {
    void loadBilling();
    if (plans.length && !renewalPlanId) {
      setRenewalPlanId(entitlements?.planId || plans[0].id);
    }
  }, [loadBilling, plans, renewalPlanId, entitlements?.planId]);

  const handleActivate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activationCode.trim() || busy) return;
    setBusy('activate');
    setNotice(null);
    try {
      const result = await ApiService.activateLicenseCode(activationCode.trim());
      setNotice({ tone: 'ok', text: t('admin:plan.billing.activated', { date: formatDate(new Date(result.paidUntil)) }) });
      setActivationCode('');
      await Promise.all([loadBilling(), onRefreshEntitlements?.()]);
    } catch (error) {
      setNotice({ tone: 'err', text: error instanceof Error ? error.message : t('admin:plan.billing.activateFailed') });
    } finally {
      setBusy(null);
    }
  };

  const handleRenewal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renewalPlanId || busy) return;
    setBusy('renew');
    setNotice(null);
    try {
      await ApiService.requestRenewal(renewalPlanId, renewalTerm, renewalNote.trim() || undefined);
      setNotice({ tone: 'ok', text: t('admin:plan.billing.renewalSent') });
      setRenewalNote('');
      await loadBilling();
    } catch (error) {
      setNotice({ tone: 'err', text: error instanceof Error ? error.message : t('admin:plan.billing.renewalFailed') });
    } finally {
      setBusy(null);
    }
  };

  const planNameLabel = (planId: string, fallback: string): string => {
    const dictKey = PLAN_NAME_KEYS[planId];
    return dictKey
      ? businessType !== undefined
        ? t(getBusinessTypeCopyKey(businessType, `wizard.plans.name.${dictKey}`))
        : t(`admin:plan.name.${dictKey}`)
      : fallback;
  };

  const featureLabel = (key: string): string =>
    translateFeatureLabel(t, key, FEATURE_LABELS[key] ?? key);

  if (!entitlements) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
        <p className="text-sm text-slate-500">{t('admin:plan.loading')}</p>
      </div>
    );
  }

  const currentPlan = plans.find(plan => plan.id === entitlements.planId);
  const limits: Array<{ key: string; label: string; used: number; max: number }> = [
    {
      key: 'max_items',
      label: t('admin:plan.limit.items'),
      used: entitlements.usage.items,
      max: limitValue(entitlements.entitlements, 'max_items')
    },
    {
      key: 'max_employees',
      label: t('admin:plan.limit.employees'),
      used: entitlements.usage.employees,
      max: limitValue(entitlements.entitlements, 'max_employees')
    },
    {
      key: 'max_branches',
      label: t('admin:plan.limit.branches'),
      used: 1,
      max: limitValue(entitlements.entitlements, 'max_branches')
    },
    {
      key: 'max_terminals',
      label: t('admin:plan.limit.terminals'),
      used: 1,
      max: limitValue(entitlements.entitlements, 'max_terminals')
    }
  ];

  const statusLabel = entitlements.billingStatus === 'trialing'
    ? t('admin:plan.status.trialing')
    : entitlements.billingStatus === 'active'
      ? t('admin:plan.status.active')
      : entitlements.billingStatus === 'past_due'
        ? t('admin:plan.status.pastDue')
        : entitlements.billingStatus === 'canceled'
          ? t('admin:plan.status.cancelled')
          : t('admin:plan.status.expired');

  const statusTone = entitlements.mode === 'readonly'
    ? 'bg-red-100 text-red-800 border-red-200'
    : entitlements.billingStatus === 'trialing'
      ? 'bg-amber-100 text-amber-900 border-amber-200'
      : 'bg-emerald-100 text-emerald-900 border-emerald-200';

  const renewalPlan = plans.find(plan => plan.id === renewalPlanId);
  const renewalDiscount = renewalPlan?.termDiscounts?.[String(renewalTerm)] || 0;
  const renewalTotal = renewalPlan
    ? monthlyPrice(renewalPlan) * renewalTerm * (1 - renewalDiscount / 100)
    : 0;

  return (
    <div className="max-w-3xl mx-auto pb-24 space-y-4">
      <header>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-amber-600" />
          <span>{t('admin:plan.screen.title')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {t('admin:plan.screen.subtitle')}
        </p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">{planNameLabel(entitlements.planId, entitlements.planName)}</h3>
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${statusTone}`}>
                {statusLabel}
              </span>
            </div>
            {currentPlan && (
              <p className="text-sm text-slate-600 mt-1">
                {currentPlan.currency || 'USD'} {formatCurrency(currentPlan.price, currentPlan.currency || 'USD')} / {t('admin:plan.period.' + currentPlan.billingPeriod)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenUpgrade}
            className="h-11 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            {entitlements.mode === 'readonly' ? t('admin:plan.button.reactivate') : t('admin:plan.button.changePlan')}
          </button>
        </div>

        {entitlements.mode === 'readonly' && (
          <p className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {t('admin:plan.notice.expired')}
            </span>
          </p>
        )}

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" /> {t('admin:plan.label.trialStarted')}
            </dt>
            <dd className="text-slate-900 font-bold mt-1">{entitlements.trialStart ? formatDate(new Date(entitlements.trialStart)) : '—'}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" /> {t('admin:plan.label.renewsEnds')}
            </dt>
            <dd className="text-slate-900 font-bold mt-1">{entitlements.paidUntil ? formatDate(new Date(entitlements.paidUntil)) : entitlements.trialEnd ? formatDate(new Date(entitlements.trialEnd)) : '—'}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5" /> {t('admin:plan.label.daysRemaining')}
            </dt>
            <dd className="text-slate-900 font-bold mt-1 text-lg">{entitlements.daysLeft}</dd>
          </div>
        </dl>
      </section>

      {notice && (
        <p className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
          notice.tone === 'ok'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-red-50 border-red-200 text-red-800'
        }`}>
          {notice.text}
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <KeyRound className="w-4.5 h-4.5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t('admin:plan.billing.activateTitle')}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{t('admin:plan.billing.activateHint')}</p>
          </div>
        </div>
        <form onSubmit={handleActivate} className="flex flex-col sm:flex-row gap-2">
          <input
            value={activationCode}
            onChange={event => setActivationCode(event.target.value)}
            placeholder={t('admin:plan.billing.activatePlaceholder')}
            autoComplete="off"
            spellCheck={false}
            dir="ltr"
            className="flex-1 h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-800 focus:outline-none focus:border-slate-800"
          />
          <button
            type="submit"
            disabled={busy !== null || activationCode.trim().length < 20}
            className="h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-semibold transition-colors"
          >
            {busy === 'activate' ? t('common:loading') : t('admin:plan.billing.activateButton')}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
            <Send className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t('admin:plan.billing.renewalTitle')}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{t('admin:plan.billing.renewalHint')}</p>
          </div>
        </div>
        <form onSubmit={handleRenewal} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
              {t('admin:plan.billing.plan')}
              <select
                value={renewalPlanId}
                onChange={event => setRenewalPlanId(event.target.value)}
                className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
              >
                {plans.map(plan => (
                  <option key={plan.id} value={plan.id}>{planNameLabel(plan.id, plan.name)}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('admin:plan.billing.term')}
              <select
                value={renewalTerm}
                onChange={event => setRenewalTerm(Number(event.target.value))}
                className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
              >
                {TERM_OPTIONS.map(months => (
                  <option key={months} value={months}>
                    {t('admin:plan.billing.months', { count: months })}
                    {(renewalPlan?.termDiscounts?.[String(months)] || 0) > 0
                      ? ` · -${renewalPlan?.termDiscounts?.[String(months)]}%`
                      : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {renewalPlan && (
            <p className="text-xs text-slate-600">
              {t('admin:plan.billing.estimatedTotal')}{' '}
              <strong className="text-slate-900 font-mono">
                {renewalPlan.currency || 'USD'} {formatCurrency(renewalTotal, renewalPlan.currency || 'USD')}
              </strong>
            </p>
          )}
          <textarea
            value={renewalNote}
            onChange={event => setRenewalNote(event.target.value)}
            placeholder={t('admin:plan.billing.notePlaceholder')}
            maxLength={1000}
            rows={2}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-slate-800"
          />
          <button
            type="submit"
            disabled={busy !== null || !renewalPlanId}
            className="h-11 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-sm font-semibold transition-colors"
          >
            {busy === 'renew' ? t('common:loading') : t('admin:plan.billing.renewalButton')}
          </button>
        </form>
      </section>

      {billing && (billing.invoices.length > 0 || billing.renewalRequests.length > 0) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ReceiptText className="w-4 h-4 text-slate-500" /> {t('admin:plan.billing.history')}
          </h3>
          {billing.renewalRequests.some(item => item.status === 'pending') && (
            <p className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              {t('admin:plan.billing.pendingRenewal')}
            </p>
          )}
          <ul className="divide-y divide-slate-100">
            {billing.invoices.map(invoice => (
              <li key={invoice.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800 truncate">
                    {invoice.note || t('admin:plan.billing.invoice')}
                  </p>
                  <p className="text-slate-500">{formatDate(new Date(invoice.issuedAt))}</p>
                </div>
                <div className="text-end shrink-0">
                  <p className="font-mono font-bold text-slate-900">
                    {invoice.currency} {formatCurrency(invoice.amountMinor / 100, invoice.currency)}
                  </p>
                  <p className={invoice.status === 'paid' ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                    {t(`admin:plan.billing.status.${invoice.status}`)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t('admin:plan.section.usage')}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {limits.map(limit => {
            const unlimited = limit.max >= 1_000_000;
            const percent = unlimited ? 0 : Math.min(100, Math.round((limit.used / Math.max(1, limit.max)) * 100));
            const near = !unlimited && percent >= 80;
            return (
              <div key={limit.key} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">{limit.label}</span>
                  <span className={`font-bold ${near ? 'text-amber-700' : 'text-slate-900'}`}>
                    {limit.used} / {unlimited ? '∞' : limit.max}
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${near ? 'bg-amber-500' : 'bg-emerald-500'}`}
                    style={{ width: `${unlimited ? 6 : Math.max(3, percent)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t('admin:plan.section.included')}</h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {FEATURE_KEYS.map(key => {
            const included = featureEnabled(entitlements.entitlements, key);
            return (
              <li key={key} className="flex items-center gap-2 text-xs">
                {included
                  ? <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  : <X className="w-4 h-4 text-slate-300 shrink-0" />}
                <span className={included ? 'text-slate-700' : 'text-slate-400 line-through'}>
                  {featureLabel(key)}
                </span>
              </li>
            );
          })}
        </ul>
        {entitlements.grandfathered && (
          <p className="text-[11px] text-slate-500">
            {t('admin:plan.notice.grandfathered')}
          </p>
        )}
      </section>
    </div>
  );
};
