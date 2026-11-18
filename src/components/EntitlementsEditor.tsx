import React from 'react';
import { Check, X, Lock } from 'lucide-react';
import { Entitlements } from '../types/stock';
import { FEATURE_LABELS, FEATURE_KEYS, LIMIT_LABELS, LIMIT_KEYS } from '../data/entitlementMeta';
import { useI18n } from '../i18n/I18nProvider';

interface EntitlementsEditorProps {
  value: Entitlements | undefined;
  onChange: (next: Entitlements) => void;
}

const DEFAULT_FEATURES: Record<string, boolean> = Object.fromEntries(FEATURE_KEYS.map(key => [key, false]));
const DEFAULT_LIMITS: Record<string, number> = { max_items: 150, max_employees: 3, max_branches: 1, max_terminals: 2 };

/** Entitlement keys are stable identifiers; only their display labels are translated. */
const FEATURE_LABEL_KEYS: Record<string, string> = {
  barcode_scanning: 'superAdmin:entitlements.feature.barcodeScanning',
  reports: 'superAdmin:entitlements.feature.reports',
  web_push: 'superAdmin:entitlements.feature.webPush',
  ai_forecast: 'superAdmin:entitlements.feature.aiForecast',
  waste_audit: 'superAdmin:entitlements.feature.wasteAudit',
  auto_order: 'superAdmin:entitlements.feature.autoOrder',
  pdf_export: 'superAdmin:entitlements.feature.pdfExport',
  excel_export: 'superAdmin:entitlements.feature.excelExport',
  timesheets: 'superAdmin:entitlements.feature.timesheets',
  branch_transfer: 'superAdmin:entitlements.feature.branchTransfer',
  api_access: 'superAdmin:entitlements.feature.apiAccess'
};

const LIMIT_LABEL_KEYS: Record<string, string> = {
  max_items: 'superAdmin:entitlements.limit.items',
  max_employees: 'superAdmin:entitlements.limit.employees',
  max_branches: 'superAdmin:entitlements.limit.branches',
  max_terminals: 'superAdmin:entitlements.limit.terminals'
};

export const normalizeEntitlements = (value: Entitlements | undefined): Entitlements => ({
  features: { ...DEFAULT_FEATURES, ...(value?.features || {}) },
  limits: { ...DEFAULT_LIMITS, ...(value?.limits || {}) }
});

export const EntitlementsEditor: React.FC<EntitlementsEditorProps> = ({ value, onChange }) => {
  const { t } = useI18n();
  const entitlements = normalizeEntitlements(value);

  const featureLabel = (key: string): string => {
    const dictKey = FEATURE_LABEL_KEYS[key];
    if (!dictKey) return FEATURE_LABELS[key] ?? key;
    const translated = t(dictKey);
    return translated === dictKey ? FEATURE_LABELS[key] ?? key : translated;
  };

  const limitLabel = (key: string): string => {
    const dictKey = LIMIT_LABEL_KEYS[key];
    if (!dictKey) return LIMIT_LABELS[key] ?? key;
    const translated = t(dictKey);
    return translated === dictKey ? LIMIT_LABELS[key] ?? key : translated;
  };

  const toggleFeature = (key: string) => {
    onChange({
      ...entitlements,
      features: { ...entitlements.features, [key]: !entitlements.features[key] }
    });
  };

  const setLimit = (key: string, raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
    onChange({ ...entitlements, limits: { ...entitlements.limits, [key]: next } });
  };

  return (
    <div className="space-y-3">
      <div>
        <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 text-emerald-600" /> {t('superAdmin:entitlements.editor.features')}
        </h4>
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {FEATURE_KEYS.map(key => {
            const enabled = entitlements.features[key] === true;
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleFeature(key)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  enabled
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-400'
                }`}
              >
                <span>{featureLabel(key)}</span>
                {enabled ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <h4 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-slate-500" /> {t('superAdmin:entitlements.editor.limits')}
        </h4>
        <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {LIMIT_KEYS.map(key => (
            <label key={key} className="text-[11px] font-semibold text-slate-600">
              {limitLabel(key)}
              <input
                type="number"
                min={0}
                value={entitlements.limits[key] ?? 0}
                onChange={e => setLimit(key, e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-mono"
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
};
