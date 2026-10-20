import React from 'react';
import { CreditCard, Check, X, Sparkles, AlertTriangle, CalendarClock, Gauge } from 'lucide-react';
import { SubscriptionPlan, TenantEntitlements } from '../types/stock';
import {
  FEATURE_KEYS,
  FEATURE_LABELS,
  featureEnabled,
  limitValue,
  formatLimit
} from '../data/entitlementMeta';

interface PlanScreenProps {
  entitlements: TenantEntitlements | null;
  plans: SubscriptionPlan[];
  onOpenUpgrade: () => void;
}

/**
 * Owner-only subscription, billing and usage screen.
 *
 * The API rejects this data for every other role (`plan.view` permission), so
 * the screen is only ever mounted for the business owner.
 */
export const PlanScreen: React.FC<PlanScreenProps> = ({ entitlements, plans, onOpenUpgrade }) => {
  if (!entitlements) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
        <p className="text-sm text-slate-500">Loading your subscription…</p>
      </div>
    );
  }

  const currentPlan = plans.find(plan => plan.id === entitlements.planId);
  const limits: Array<{ key: string; label: string; used: number; max: number }> = [
    {
      key: 'max_items',
      label: 'Stock items',
      used: entitlements.usage.items,
      max: limitValue(entitlements.entitlements, 'max_items')
    },
    {
      key: 'max_employees',
      label: 'Employees',
      used: entitlements.usage.employees,
      max: limitValue(entitlements.entitlements, 'max_employees')
    },
    {
      key: 'max_branches',
      label: 'Branches',
      used: 1,
      max: limitValue(entitlements.entitlements, 'max_branches')
    },
    {
      key: 'max_terminals',
      label: 'Terminals',
      used: 1,
      max: limitValue(entitlements.entitlements, 'max_terminals')
    }
  ];

  const statusLabel = entitlements.billingStatus === 'trialing'
    ? 'Free trial'
    : entitlements.billingStatus === 'active'
      ? 'Active'
      : entitlements.billingStatus === 'past_due'
        ? 'Payment due'
        : entitlements.billingStatus === 'canceled'
          ? 'Cancelled'
          : 'Expired';

  const statusTone = entitlements.mode === 'readonly'
    ? 'bg-red-100 text-red-800 border-red-200'
    : entitlements.billingStatus === 'trialing'
      ? 'bg-amber-100 text-amber-900 border-amber-200'
      : 'bg-emerald-100 text-emerald-900 border-emerald-200';

  return (
    <div className="max-w-3xl mx-auto pb-24 space-y-4">
      <header>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-amber-600" />
          <span>Plan &amp; Billing</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Your subscription, usage and limits. Only the business owner can see this page.
        </p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">{entitlements.planName}</h3>
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${statusTone}`}>
                {statusLabel}
              </span>
            </div>
            {currentPlan && (
              <p className="text-sm text-slate-600 mt-1">
                {currentPlan.currency || 'USD'} {currentPlan.price} / {currentPlan.billingPeriod}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenUpgrade}
            className="h-11 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            {entitlements.mode === 'readonly' ? 'Reactivate' : 'Change plan'}
          </button>
        </div>

        {entitlements.mode === 'readonly' && (
          <p className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Your subscription has ended. You can still view and export data, but changes are locked until you renew.
            </span>
          </p>
        )}

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" /> Trial started
            </dt>
            <dd className="text-slate-900 font-bold mt-1">{entitlements.trialStart || '—'}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5" /> Renews / ends
            </dt>
            <dd className="text-slate-900 font-bold mt-1">{entitlements.paidUntil || entitlements.trialEnd || '—'}</dd>
          </div>
          <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
            <dt className="text-slate-500 font-semibold flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5" /> Days remaining
            </dt>
            <dd className="text-slate-900 font-bold mt-1 text-lg">{entitlements.daysLeft}</dd>
          </div>
        </dl>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">Usage against your limits</h3>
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
        <h3 className="text-sm font-bold text-slate-900">What is included</h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {FEATURE_KEYS.map(key => {
            const included = featureEnabled(entitlements.entitlements, key);
            return (
              <li key={key} className="flex items-center gap-2 text-xs">
                {included
                  ? <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                  : <X className="w-4 h-4 text-slate-300 shrink-0" />}
                <span className={included ? 'text-slate-700' : 'text-slate-400 line-through'}>
                  {FEATURE_LABELS[key]}
                </span>
              </li>
            );
          })}
        </ul>
        {entitlements.grandfathered && (
          <p className="text-[11px] text-slate-500">
            Your plan terms are locked in from your last change.
          </p>
        )}
      </section>
    </div>
  );
};
