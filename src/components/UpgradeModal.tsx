import React from 'react';
import { Check, X, Sparkles, Crown, ArrowUpRight, Zap } from 'lucide-react';
import { SubscriptionPlan, TenantEntitlements } from '../types/stock';
import { FEATURE_LABELS, FEATURE_KEYS, featureEnabled, limitValue, formatLimit } from '../data/entitlementMeta';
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

const PLAN_COPY_KEYS: Record<string, { badge: string; idealFor: string }> = {
  'plan-starter': { badge: 'starter', idealFor: 'starter' },
  'plan-pro': { badge: 'growth', idealFor: 'growth' },
  'plan-enterprise': { badge: 'enterprise', idealFor: 'enterprise' },
  'plan-lifetime': { badge: 'lifetime', idealFor: 'lifetime' }
};

interface UpgradeModalProps {
  entitlements: TenantEntitlements;
  plans: SubscriptionPlan[];
  businessType?: string | null;
  onClose: () => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  entitlements,
  plans,
  businessType,
  onClose,
  onShowToast
}) => {
  const { t, formatCurrency } = useI18n();
  const visiblePlans = plans.filter(plan => plan.id !== 'plan-free');

  const planNameLabel = (planId: string, fallback: string): string => {
    const dictKey = PLAN_NAME_KEYS[planId];
    return dictKey
      ? businessType !== undefined
        ? t(getBusinessTypeCopyKey(businessType, `wizard.plans.name.${dictKey}`))
        : t(`admin:plan.name.${dictKey}`)
      : fallback;
  };

  const planBadgeLabel = (plan: SubscriptionPlan): string => {
    const copy = PLAN_COPY_KEYS[plan.id];
    return businessType !== undefined && copy
      ? t(getBusinessTypeCopyKey(businessType, `upgrade.plans.badge.${copy.badge}`))
      : plan.badge || '';
  };

  const planAudience = (plan: SubscriptionPlan): string => {
    const copy = PLAN_COPY_KEYS[plan.id];
    return businessType !== undefined && copy
      ? t(getBusinessTypeCopyKey(businessType, `upgrade.plans.idealFor.${copy.idealFor}`))
      : plan.idealFor || '';
  };

  const featureLabel = (key: string): string =>
    translateFeatureLabel(t, key, FEATURE_LABELS[key] ?? key);

  const limitLabel = (planEntitlements: SubscriptionPlan['entitlements'], key: string): string => {
    const value = formatLimit(limitValue(planEntitlements, key));
    return value === 'Unlimited' ? t('admin:plan.limit.unlimited') : value;
  };

  const requestUpgrade = (plan: SubscriptionPlan) => {
    const currentName = planNameLabel(entitlements.planId, entitlements.planName);
    const targetName = planNameLabel(plan.id, plan.name);
    const subject = encodeURIComponent(t('admin:plan.email.subject', { plan: currentName, target: targetName }));
    const body = encodeURIComponent(
      t('admin:plan.email.body', {
        tenant: entitlements.tenantId,
        plan: currentName,
        target: targetName,
        currency: plan.currency || 'USD',
        price: plan.price,
        period: plan.billingPeriod
      })
    );
    window.location.href = `mailto:support@nilelink.app?subject=${subject}&body=${body}`;
    onShowToast(t('admin:plan.toast.emailOpening'), 'ok');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="w-full sm:max-w-3xl max-h-[92vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="sticky top-0 bg-gradient-to-r from-slate-900 to-slate-800 px-6 py-5 flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 text-amber-400">
              <Sparkles className="w-4 h-4" />
              <span className="text-xs font-bold uppercase tracking-wide">{t('admin:plan.modal.eyebrow')}</span>
            </div>
            <h2 className="mt-1 text-lg font-bold text-white">
              {t('admin:plan.modal.currentPlan', { plan: planNameLabel(entitlements.planId, entitlements.planName) })}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              {entitlements.grandfathered
                ? t('admin:plan.modal.grandfathered')
                : t('admin:plan.modal.usage', { items: entitlements.usage.items, employees: entitlements.usage.employees })}
            </p>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 h-9 w-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            aria-label={t('admin:plan.a11y.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-5 space-y-4">
          <p className="text-xs text-slate-500">
            {t('admin:plan.modal.hint')}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {visiblePlans.map(plan => {
              const isCurrent = plan.id === entitlements.planId;
              const highlight = plan.popular || Boolean(plan.badge) || plan.id === 'plan-pro';
              const badgeLabel = planBadgeLabel(plan);
              const audience = planAudience(plan);
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl border p-4 flex flex-col ${
                    highlight ? 'border-amber-400 bg-amber-50/50' : 'border-slate-200 bg-white'
                  } ${isCurrent ? 'ring-2 ring-slate-900' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900">{planNameLabel(plan.id, plan.name)}</h3>
                    {highlight && !isCurrent && <Crown className="w-4 h-4 text-amber-500" />}
                    {isCurrent && (
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-900 text-white">{t('admin:plan.badge.current')}</span>
                    )}
                  </div>
                  {badgeLabel && !isCurrent && (
                    <span className="mt-1 self-start text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500 text-amber-950">
                      {badgeLabel}
                    </span>
                  )}
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="text-2xl font-bold text-slate-900 font-mono">
                      {formatCurrency(plan.price, plan.currency || 'USD')}
                    </span>
                    <span className="text-xs text-slate-500">/{t('admin:plan.period.' + plan.billingPeriod)}</span>
                  </div>
                  {audience && <p className="mt-1 text-[11px] text-slate-500">{audience}</p>}

                  <ul className="mt-3 space-y-1.5 flex-1">
                    {FEATURE_KEYS.map(key => {
                      const included = featureEnabled(plan.entitlements, key);
                      return (
                        <li key={key} className="flex items-center gap-1.5 text-[11px]">
                          {included
                            ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            : <X className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
                          <span className={included ? 'text-slate-700' : 'text-slate-400 line-through'}>{featureLabel(key)}</span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-3 grid grid-cols-2 gap-1 text-[10px] text-slate-500">
                    <span>{t('admin:plan.limit.itemsShort')} <strong className="text-slate-700">{limitLabel(plan.entitlements, 'max_items')}</strong></span>
                    <span>{t('admin:plan.limit.employeesShort')} <strong className="text-slate-700">{limitLabel(plan.entitlements, 'max_employees')}</strong></span>
                    <span>{t('admin:plan.limit.branchesShort')} <strong className="text-slate-700">{limitLabel(plan.entitlements, 'max_branches')}</strong></span>
                    <span>{t('admin:plan.limit.terminalsShort')} <strong className="text-slate-700">{limitLabel(plan.entitlements, 'max_terminals')}</strong></span>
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
                    {isCurrent ? t('admin:plan.button.yourPlan') : <><Zap className="w-3.5 h-3.5" /> {t('admin:plan.button.request', { plan: planNameLabel(plan.id, plan.name) })} <ArrowUpRight className="w-3.5 h-3.5" /></>}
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
