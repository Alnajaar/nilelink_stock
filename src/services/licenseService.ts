import { CafeTenant, LicenseInfo, TenantEntitlements } from '../types/stock';
import { translateError } from '../i18n/errors';

function tierFromPlan(plan: string): LicenseInfo['tier'] {
  const normalized = plan.toLowerCase();
  if (normalized.includes('lifetime')) return 'Lifetime';
  if (normalized.includes('enterprise')) return 'Enterprise';
  if (normalized.includes('pro')) return 'Pro';
  return 'Starter';
}

export class LicenseManager {
  public static getLicenseStatus(cafe: CafeTenant, entitlements?: TenantEntitlements): LicenseInfo {
    const paidUntil = entitlements?.paidUntil || entitlements?.trialEnd || cafe.paidUntil;
    const expiry = paidUntil ? new Date(paidUntil) : null;
    const validExpiry = expiry && !Number.isNaN(expiry.getTime()) ? expiry : null;
    const daysLeft = validExpiry
      ? Math.max(0, Math.ceil((validExpiry.getTime() - Date.now()) / 86_400_000))
      : 0;
    const features = entitlements?.entitlements.features || {};
    let status: LicenseInfo['status'] = 'active';

    if (cafe.status === 'SUSPENDED') status = 'revoked';
    else if (entitlements?.mode === 'readonly' || cafe.status === 'EXPIRED') status = 'expired';
    else if (entitlements?.billingStatus === 'past_due' || (validExpiry && daysLeft <= 14)) status = 'warning';

    return {
      cafeId: cafe.id,
      cafeName: cafe.name,
      ownerEmail: cafe.adminEmail,
      tier: tierFromPlan(entitlements?.planName || cafe.plan),
      status,
      expiryDate: validExpiry?.toISOString() || '',
      daysLeft,
      warnDays: 14,
      contact: translateError('license_contact_support'),
      features: {
        liveDashboard: features.reports === true,
        autoOrder: features.auto_order === true,
        wasteAnalytics: features.waste_audit === true,
        multiTerminal: (entitlements?.entitlements.limits.max_terminals || 0) > 1,
        barcodeScanner: features.barcode_scanning === true,
        whatsappOrders: features.whatsapp_orders === true,
        excelImportExport: features.excel_export === true
      }
    };
  }
}
