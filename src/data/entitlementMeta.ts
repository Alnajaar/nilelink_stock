import { Entitlements } from '../types/stock';

export const FEATURE_LABELS: Record<string, string> = {
  barcode_scanning: 'Barcode scanning',
  reports: 'Reports & exports',
  web_push: 'Push notifications',
  ai_forecast: 'AI demand forecast',
  waste_audit: 'Waste & shrinkage audit',
  auto_order: 'Automatic reordering',
  pdf_export: 'PDF export',
  excel_export: 'Excel export',
  timesheets: 'Timesheets & payroll',
  branch_transfer: 'Branch transfers',
  api_access: 'API access'
};

export const FEATURE_KEYS = Object.keys(FEATURE_LABELS);

export const LIMIT_LABELS: Record<string, string> = {
  max_items: 'Stock items',
  max_employees: 'Employees',
  max_branches: 'Branches',
  max_terminals: 'Terminals'
};

export const LIMIT_KEYS = Object.keys(LIMIT_LABELS);

export function featureEnabled(entitlements: Entitlements | undefined, key: string): boolean {
  return entitlements?.features?.[key] === true;
}

export function limitValue(entitlements: Entitlements | undefined, key: string): number {
  const value = entitlements?.limits?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function formatLimit(value: number): string {
  return value >= 1_000_000 ? 'Unlimited' : String(value);
}
