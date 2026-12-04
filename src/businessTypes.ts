export type BusinessType = 'coffee_shop' | 'restaurant' | 'supermarket';

export interface BusinessTypeContext {
  businessType?: string | null;
  branchTypeOverrides?: Record<string, BusinessType> | null;
}

export type BusinessModule =
  | 'stock'
  | 'take_to_bar'
  | 'recipes'
  | 'waste'
  | 'pos'
  | 'barcode'
  | 'pricing'
  | 'suppliers'
  | 'expiry'
  | 'returns'
  | 'cash_drawer'
  | 'count'
  | 'stockin'
  | 'transfers'
  | 'history'
  | 'reports'
  | 'workforce'
  | 'settings'
  | 'plan'
  | 'support';

export interface BusinessTypeConfig {
  id: BusinessType;
  label: string;
  shortLabel: string;
  description: string;
  primaryActionLabel: string;
  modules: BusinessModule[];
  onboardingZones: readonly string[];
}

export const DEFAULT_BUSINESS_TYPE: BusinessType = 'coffee_shop';

export const BUSINESS_TYPE_REGISTRY: Record<BusinessType, BusinessTypeConfig> = {
  coffee_shop: {
    id: 'coffee_shop',
    label: 'Coffee Shop',
    shortLabel: 'Coffee',
    description: 'Inventory, stock control and quick bar operations for coffee-focused stores.',
    primaryActionLabel: 'Take items to Bar',
    modules: ['stock', 'take_to_bar', 'waste'],
    onboardingZones: ['bar', 'kitchen', 'cold', 'dry']
  },
  restaurant: {
    id: 'restaurant',
    label: 'Restaurant',
    shortLabel: 'Restaurant',
    description: 'Kitchen and service inventory workflows for restaurant operators.',
    primaryActionLabel: 'Take items to Bar',
    modules: ['stock', 'take_to_bar', 'recipes', 'waste'],
    onboardingZones: ['bar', 'kitchen', 'cold', 'dry']
  },
  supermarket: {
    id: 'supermarket',
    label: 'Supermarket',
    shortLabel: 'Supermarket',
    description: 'Retail operations with POS, barcode selling and fast cashier workflows.',
    primaryActionLabel: 'Point of Sale',
    modules: ['stock', 'pos', 'barcode', 'pricing', 'suppliers', 'expiry', 'returns', 'cash_drawer', 'waste', 'count', 'stockin', 'transfers', 'history', 'reports', 'workforce', 'settings', 'plan', 'support'],
    onboardingZones: ['dairy', 'bakery', 'beverages', 'produce', 'meat', 'frozen', 'snacks', 'cleaning', 'personalCare', 'household']
  }
};

export function getBusinessType(value?: string | null): BusinessType {
  if (!value) return DEFAULT_BUSINESS_TYPE;
  if (value in BUSINESS_TYPE_REGISTRY) {
    return value as BusinessType;
  }

  const normalized = value.toLowerCase().replace(/[^a-z_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (normalized in BUSINESS_TYPE_REGISTRY) {
    return normalized as BusinessType;
  }

  const legacyMap: Record<string, BusinessType> = {
    coffee: 'coffee_shop',
    coffeeshop: 'coffee_shop',
    cafe: 'coffee_shop',
    restaurant: 'restaurant',
    supermarket: 'supermarket',
    retail: 'supermarket'
  };

  return legacyMap[normalized] ?? DEFAULT_BUSINESS_TYPE;
}

export function getBusinessTypeCopyKey(value: string | null | undefined, key: string): string {
  return `shell:businessType.${getBusinessType(value)}.${key}`;
}

export function isBusinessTypeEnabled(value: string | null | undefined, module: BusinessModule): boolean {
  const businessType = getBusinessType(value);
  return BUSINESS_TYPE_REGISTRY[businessType].modules.includes(module) &&
    isViewAllowedForBusinessType(businessType, MODULE_VIEWS[module]);
}

export function hasModule(value: string | null | undefined, module: BusinessModule): boolean {
  return isBusinessTypeEnabled(value, module);
}

const MODULE_VIEWS: Record<BusinessModule, string> = {
  stock: 'stock',
  take_to_bar: 'take',
  recipes: 'recipes',
  waste: 'waste',
  pos: 'pos',
  barcode: 'pos',
  pricing: 'stock',
  suppliers: 'suppliers',
  expiry: 'stockin',
  returns: 'history',
  cash_drawer: 'pos',
  count: 'count',
  stockin: 'stockin',
  transfers: 'transfer',
  history: 'history',
  reports: 'overview',
  workforce: 'workforce',
  settings: 'manage',
  plan: 'plan',
  support: 'support'
};

export function getEffectiveBusinessType(
  value: string | null | undefined,
  branchTypeOverrides?: Record<string, BusinessType> | null,
  branchId?: string | null
): BusinessType {
  const overrideKey = branchId && branchTypeOverrides ? branchTypeOverrides[branchId] : undefined;
  return getBusinessType(overrideKey ?? value ?? DEFAULT_BUSINESS_TYPE);
}

export function getPrimaryActionLabel(value: string | null | undefined): string {
  return BUSINESS_TYPE_REGISTRY[getBusinessType(value)].primaryActionLabel;
}

export const VIEW_ALLOWLIST: Record<BusinessType, readonly string[]> = {
  coffee_shop: ['take', 'recipes', 'menu', 'barista', 'roastery', 'overview', 'stock', 'stockin', 'count', 'waste', 'history', 'transfer', 'suppliers', 'team', 'workforce', 'plan', 'license', 'support', 'manage', 'audit', 'excel', 'autoorder', 'prediction'],
  restaurant: ['take', 'recipes', 'menu', 'barista', 'roastery', 'overview', 'stock', 'stockin', 'count', 'waste', 'history', 'transfer', 'suppliers', 'team', 'workforce', 'plan', 'license', 'support', 'manage', 'audit', 'excel', 'autoorder', 'prediction'],
  supermarket: ['pos', 'overview', 'stock', 'stockin', 'count', 'waste', 'history', 'suppliers', 'team', 'workforce', 'plan', 'support', 'manage', 'prediction', 'customers', 'promotions', 'expenses', 'purchasing', 'reports', 'transfer']
};

export function isViewAllowedForBusinessType(businessType: string | null | undefined, view: string): boolean {
  const type = getBusinessType(businessType);
  return VIEW_ALLOWLIST[type].includes(view);
}

export function defaultViewForBusinessType(businessType: string | null | undefined, role: string | null | undefined): string {
  const type = getBusinessType(businessType);
  if (role === 'superadmin') return 'superadmin';
  const tillRole = role === 'cashier' || role === 'staff' || role === 'teamlead';
  if (type === 'supermarket') {
    return tillRole ? 'pos' : 'overview';
  }
  return tillRole ? 'take' : 'overview';
}

export function blockedViewFallbackForBusinessType(businessType: string | null | undefined): 'pos' | null {
  return getBusinessType(businessType) === 'supermarket' ? 'pos' : null;
}

export function getBusinessTypeOptions() {
  return Object.values(BUSINESS_TYPE_REGISTRY);
}

/** POS view is exclusive to supermarkets. */
export function isPosViewAllowed(businessType: string | null | undefined): boolean {
  return getBusinessType(businessType) === 'supermarket';
}

/** The linked-product supplier directory is a supermarket-only retail view. */
export function isRetailSupplierDirectoryEnabled(businessType: string | null | undefined): boolean {
  return getBusinessType(businessType) === 'supermarket';
}

/** Cashier PIN and register-access copy is shown on the supermarket team view only. */
export function isRetailPosTeamEnabled(businessType: string | null | undefined): boolean {
  return getBusinessType(businessType) === 'supermarket';
}
