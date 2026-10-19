import React from 'react';
import { Check, X, Sparkles, Crown, ArrowUpRight, Zap } from 'lucide-react';
import { SubscriptionPlan, TenantEntitlements } from '../types/stock';
import { FEATURE_LABELS, FEATURE_KEYS, featureEnabled, limitValue, formatLimit } from '../data/entitlementMeta';

interface UpgradeModalProps {
  entitlements: TenantEntitlements;
  plans: SubscriptionPlan[];
  onClose: () => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  entitlements,
  plans,
  onClose,
  onShowToast
}) => {
  const visiblePlans = plans.filter(plan => plan.id !== 'plan-free');

  const requestUpgrade = (plan: SubscriptionPlan) => {
    const subject = encodeURIComponent(`Upgrade request: ${entitlements.planName} → ${plan.name}`);
    const body = encodeURIComponent(
      `Hello NileLink team,\n\nI would like to upgrade my workspace "${entitlements.tenantId}" to the ${plan.name} plan.\n\n` +
      `Current plan: ${entitlements.planName}\nRequested plan: ${plan.name} (${plan.currency || 'USD'} ${plan.price}/${plan.billingPeriod})\n\nThank you.`
    );
    window.location.href = `mailto:support@nilelink.app?subject=${subject}&body=${body}`;
    onShowToast('Opening your email app to request the upgrade…', 'ok');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="w-full sm:max-w-3xl max-h-[92vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="sticky top-0 bg-gradient-to-r from-slate-900 to-slate-800 px-6 py-5 flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 text-amber-400">
              <Sparkles className="w-4 h-4" />
              <span className="text-xs font-bold uppercase tracking-wide">Plans &amp; upgrades</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-white">
              You are on the {entitlements.planName} plan
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              {entitlements.grandfathered
                ? 'Your plan terms are locked in from your last change.'
                : `Using ${entitlements.usage.items} items and ${entitlements.usage.employees} employees`}
            </p>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 h-9 w-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-5 space-y-4">
          <p className="text-xs text-slate-500">
            Upgrades are activated by our team. Pick a plan below and we will reach out to complete the switch.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {visiblePlans.map(plan => {
              const isCurrent = plan.id === entitlements.planId;
              const highlight = plan.popular || Boolean(plan.badge) || plan.id === 'plan-pro';
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl border p-4 flex flex-col ${
                    highlight ? 'border-amber-400 bg-amber-50/50' : 'border-slate-200 bg-white'
                  } ${isCurrent ? 'ring-2 ring-slate-900' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900">{plan.name}</h3>
                    {highlight && !isCurrent && <Crown className="w-4 h-4 text-amber-500" />}
                    {isCurrent && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-900 text-white">Current</span>
                    )}
                  </div>
                  {plan.badge && !isCurrent && (
                    <span className="mt-1 self-start text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500 text-amber-950">
                      {plan.badge}
                    </span>
                  )}
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="text-2xl font-bold text-slate-900 font-mono">
                      {plan.currency || 'USD'} {plan.price}
                    </span>
                    <span className="text-xs text-slate-500">/{plan.billingPeriod}</span>
                  </div>
                  {plan.idealFor && <p className="mt-1 text-[11px] text-slate-500">{plan.idealFor}</p>}

                  <ul className="mt-3 space-y-1.5 flex-1">
                    {FEATURE_KEYS.map(key => {
                      const included = featureEnabled(plan.entitlements, key);
                      return (
                        <li key={key} className="flex items-center gap-1.5 text-[11px]">
                          {included
                            ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            : <X className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
                          <span className={included ? 'text-slate-700' : 'text-slate-400 line-through'}>{FEATURE_LABELS[key]}</span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-3 grid grid-cols-2 gap-1 text-[10px] text-slate-500">
                    <span>Items: <strong className="text-slate-700">{formatLimit(limitValue(plan.entitlements, 'max_items'))}</strong></span>
                    <span>Staff: <strong className="text-slate-700">{formatLimit(limitValue(plan.entitlements, 'max_employees'))}</strong></span>
                    <span>Branches: <strong className="text-slate-700">{formatLimit(limitValue(plan.entitlements, 'max_branches'))}</strong></span>
                    <span>Terminals: <strong className="text-slate-700">{formatLimit(limitValue(plan.entitlements, 'max_terminals'))}</strong></span>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent}
                    onClick={() => requestUpgrade(plan)}
                    className={`mt-3 h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                      isCurrent
                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        : highlight
                          ? 'bg-amber-500 hover:bg-amber-400 text-amber-950'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {isCurrent ? 'Your plan' : <><Zap className="w-3.5 h-3.5" /> Request {plan.name} <ArrowUpRight className="w-3.5 h-3.5" /></>}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
