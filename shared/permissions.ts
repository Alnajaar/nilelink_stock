/**
 * Central permission matrix for NileLink Stock.
 *
 * This module is the single source of truth for "who may do what". It is imported
 * by both the Cloudflare Pages Functions API (`functions/api/**`) and the React
 * client (`src/**`) so a UI control and its API endpoint can never drift apart.
 *
 * Rules:
 *  - `platform_admin` (SaaS operator) implicitly holds every permission.
 *  - `owner` and `admin` are the business Owner level.
 *  - `manager`, `teamlead`, `cashier`, `staff` are tenant roles.
 */

export type ApiRole = 'platform_admin' | 'owner' | 'admin' | 'manager' | 'teamlead' | 'cashier' | 'staff';

export type Permission =
  /* stock & inventory */
  | 'stock.view'
  | 'stock.take'
  | 'stock.count'
  | 'stock.in'
  | 'stock.waste'
  | 'stock.audit'
  | 'stock.transfer'
  | 'stock.catalog'
  | 'stock.suppliers'
  | 'stock.orders'
  | 'stock.reports'
  | 'settings.manage'
  /* people */
  | 'history.view'
  | 'history.viewAll'
  | 'workforce.viewOwn'
  | 'workforce.viewAll'
  | 'workforce.approve'
  | 'workforce.export'
  | 'workforce.payroll'
  | 'workforce.schedule'
  | 'team.view'
  | 'team.manage'
  | 'team.verify'
  | 'team.invite'
  /* account & tenant administration */
  | 'account.verify'
  | 'tenant.view'
  | 'tenant.manage'
  | 'plan.view'
  | 'license.view'
  | 'license.manage'
  /* point of sale */
  | 'pos.sale'
  | 'pos.refund'
  | 'pos.register.manage'
  | 'pos.cash.manage'
  | 'pos.price.override'
  | 'pos.discount'
  | 'pos.cost.view'
  | 'support.contact'
  | 'platform.manage';

const OWNER_LEVEL: ApiRole[] = ['owner', 'admin'];
const MANAGER_LEVEL: ApiRole[] = ['manager'];
const ALL_TENANT_ROLES: ApiRole[] = ['cashier', 'staff', 'teamlead', 'manager', 'owner', 'admin'];

export const PERMISSION_MATRIX: Record<Permission, ApiRole[]> = {
  'stock.view': ALL_TENANT_ROLES,
  'stock.take': ALL_TENANT_ROLES,
  'stock.count': ALL_TENANT_ROLES,
  'stock.in': ['teamlead', 'manager', 'owner', 'admin'],
  'stock.waste': ['teamlead', 'manager', 'owner', 'admin'],
  'stock.audit': OWNER_LEVEL,
  'stock.transfer': OWNER_LEVEL,
  'stock.catalog': ['manager', 'owner', 'admin'],
  'stock.suppliers': ['manager', 'owner', 'admin'],
  'stock.orders': ['manager', 'owner', 'admin'],
  'stock.reports': ['manager', 'owner', 'admin'],
  'settings.manage': ['manager', 'owner', 'admin'],

  'history.view': ALL_TENANT_ROLES,
  'history.viewAll': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'workforce.viewOwn': ALL_TENANT_ROLES,
  'workforce.viewAll': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'workforce.approve': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'workforce.export': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'workforce.payroll': OWNER_LEVEL,
  'workforce.schedule': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'team.view': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'team.manage': OWNER_LEVEL,
  'team.verify': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'team.invite': OWNER_LEVEL,

  'account.verify': OWNER_LEVEL,
  'tenant.view': ALL_TENANT_ROLES,
  'tenant.manage': OWNER_LEVEL,
  'plan.view': OWNER_LEVEL,
  'license.view': OWNER_LEVEL,
  'license.manage': ['platform_admin'],
  'pos.sale': ALL_TENANT_ROLES,
  'pos.refund': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'pos.register.manage': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'pos.cash.manage': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'pos.price.override': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'pos.discount': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'pos.cost.view': MANAGER_LEVEL.concat(OWNER_LEVEL),
  'support.contact': ALL_TENANT_ROLES,
  'platform.manage': ['platform_admin']
};

export function isKnownRole(role: string | null | undefined): role is ApiRole {
  return role === 'platform_admin' || role === 'owner' || role === 'admin' ||
    role === 'manager' || role === 'teamlead' || role === 'cashier' || role === 'staff';
}

export function can(role: string | null | undefined, permission: Permission): boolean {
  if (!isKnownRole(role)) return false;
  if (role === 'platform_admin') return true;
  const allowed = PERMISSION_MATRIX[permission];
  return Array.isArray(allowed) && allowed.includes(role);
}

/** Owner level = business owner. `admin` and `owner` are the same level. */
export function isOwnerLevel(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'platform_admin';
}

/** True for roles that are employees of a tenant (everything except the SaaS operator). */
export function isTenantRole(role: string | null | undefined): boolean {
  return isKnownRole(role) && role !== 'platform_admin';
}

/* ------------------------------------------------------------------ *
 * API route table
 * ------------------------------------------------------------------ */

export interface ApiRouteRule {
  methods: string[];
  /** Matches the pathname only (query string is ignored). */
  pattern: RegExp;
  permission: Permission;
  /** When true the route is reachable without a session. */
  public?: boolean;
}

/**
 * Every API route that carries a role requirement. Routes not listed here keep
 * the checks that live inside their handler.
 */
export const API_ROUTE_RULES: ApiRouteRule[] = [
  { methods: ['GET'], pattern: /^\/api\/tenant\/entitlements$/, permission: 'plan.view' },
  { methods: ['GET'], pattern: /^\/api\/tenant\/billing$/, permission: 'plan.view' },
  { methods: ['POST'], pattern: /^\/api\/tenant\/activate-code$/, permission: 'plan.view' },
  { methods: ['POST'], pattern: /^\/api\/tenant\/renewal-request$/, permission: 'plan.view' },
  { methods: ['GET', 'POST'], pattern: /^\/api\/support\/tickets/, permission: 'support.contact' },
  { methods: ['GET'], pattern: /^\/api\/tenant\/lookup$/, permission: 'tenant.view', public: true },
  { methods: ['GET'], pattern: /^\/api\/tenants$/, permission: 'tenant.view' },
  { methods: ['PUT'], pattern: /^\/api\/tenants\/[^/]+$/, permission: 'tenant.manage' },

  { methods: ['GET'], pattern: /^\/api\/supermarket\/(customers|promotions|expenses|suppliers|purchase-orders|branch-transfers)/, permission: 'stock.reports' },
  { methods: ['POST', 'PUT', 'PATCH', 'DELETE'], pattern: /^\/api\/supermarket\/(customers|promotions|expenses|suppliers|purchase-orders|branch-transfers)/, permission: 'stock.catalog' },
  { methods: ['GET'], pattern: /^\/api\/supermarket\/reports/, permission: 'stock.reports' },
  { methods: ['POST'], pattern: /^\/api\/supermarket\/reports/, permission: 'stock.reports' },

  { methods: ['GET'], pattern: /^\/api\/inventory$/, permission: 'stock.view' },
  { methods: ['PUT'], pattern: /^\/api\/inventory$/, permission: 'stock.catalog' },
  { methods: ['GET'], pattern: /^\/api\/inventory\/catalog\/(search|lookup|batches)$/, permission: 'stock.view' },
  { methods: ['POST'], pattern: /^\/api\/inventory\/catalog\/bulk$/, permission: 'stock.catalog' },
  { methods: ['POST'], pattern: /^\/api\/inventory\/catalog\/receiving$/, permission: 'stock.in' },
  { methods: ['GET'], pattern: /^\/api\/inventory\/catalog\/(variance|price-history)$/, permission: 'stock.reports' },
  { methods: ['POST'], pattern: /^\/api\/inventory\/catalog\/variance$/, permission: 'stock.count' },
  { methods: ['POST'], pattern: /^\/api\/sync$/, permission: 'stock.take' },

  { methods: ['GET'], pattern: /^\/api\/workforce\/my-time$/, permission: 'workforce.viewOwn' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/my-time\/history$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/clock$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/overtime\/request$/, permission: 'workforce.viewOwn' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/employees$/, permission: 'team.view' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/employees$/, permission: 'team.manage' },
  { methods: ['PATCH'], pattern: /^\/api\/workforce\/employees\/[^/]+$/, permission: 'team.manage' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/employees\/[^/]+\/pin$/, permission: 'team.manage' },
  { methods: ['GET', 'POST'], pattern: /^\/api\/workforce\/employees\/[^/]+\/verification$/, permission: 'team.verify' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/time-entries$/, permission: 'workforce.viewAll' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/time-entries\/[^/]+\/audit$/, permission: 'workforce.viewAll' },
  { methods: ['PATCH'], pattern: /^\/api\/workforce\/time-entries\/[^/]+$/, permission: 'workforce.approve' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/timesheets\/approve$/, permission: 'workforce.approve' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/overtime\/review$/, permission: 'workforce.approve' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/payroll\/export$/, permission: 'workforce.payroll' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/schedules$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/schedules$/, permission: 'workforce.schedule' },
  { methods: ['PATCH', 'DELETE'], pattern: /^\/api\/workforce\/schedules\/[^/]+$/, permission: 'workforce.schedule' },
  { methods: ['GET', 'POST'], pattern: /^\/api\/workforce\/shift-swaps$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/shift-swaps\/[^/]+\/review$/, permission: 'workforce.schedule' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/time-reviews$/, permission: 'workforce.viewAll' },
  { methods: ['GET'], pattern: /^\/api\/workforce\/my-time-reviews$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/time-reviews$/, permission: 'workforce.viewOwn' },
  { methods: ['POST'], pattern: /^\/api\/workforce\/time-reviews\/[^/]+\/review$/, permission: 'workforce.approve' },
  { methods: ['GET', 'POST'], pattern: /^\/api\/workforce\/invites/, permission: 'team.invite' },
  { methods: ['DELETE'], pattern: /^\/api\/workforce\/invites\/[^/]+$/, permission: 'team.invite' },

  { methods: ['GET'], pattern: /^\/api\/content\/draft$/, permission: 'platform.manage' },
  { methods: ['PUT'], pattern: /^\/api\/content$/, permission: 'platform.manage' },
  { methods: ['GET'], pattern: /^\/api\/plans$/, permission: 'stock.reports', public: true },
  { methods: ['POST'], pattern: /^\/api\/plans$/, permission: 'platform.manage' },
  { methods: ['PUT'], pattern: /^\/api\/plans\/[^/]+$/, permission: 'platform.manage' },
  { methods: ['GET'], pattern: /^\/api\/superadmin\//, permission: 'platform.manage' }
];

export function matchApiRouteRule(method: string, pathname: string): ApiRouteRule | null {
  for (const rule of API_ROUTE_RULES) {
    if (!rule.methods.includes(method)) continue;
    if (rule.pattern.test(pathname)) return rule;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * UI view table
 * ------------------------------------------------------------------ */

export type ViewId =
  | 'take'
  | 'pos'
  | 'history'
  | 'count'
  | 'stockin'
  | 'waste'
  | 'autoorder'
  | 'prediction'
  | 'transfer'
  | 'suppliers'
  | 'overview'
  | 'manage'
  | 'audit'
  | 'stock'
  | 'excel'
  | 'team'
  | 'workforce'
  | 'plan'
  | 'license'
  | 'support'
  | 'superadmin'
  | 'customers'
  | 'promotions'
  | 'expenses'
  | 'purchasing'
  | 'reports';

export const VIEW_PERMISSIONS: Record<ViewId, Permission> = {
  take: 'stock.take',
  pos: 'pos.sale',
  history: 'history.view',
  count: 'stock.count',
  stockin: 'stock.in',
  waste: 'stock.waste',
  autoorder: 'stock.orders',
  prediction: 'stock.reports',
  transfer: 'stock.transfer',
  suppliers: 'stock.suppliers',
  overview: 'stock.reports',
  manage: 'settings.manage',
  audit: 'stock.audit',
  stock: 'stock.view',
  excel: 'stock.catalog',
  team: 'team.view',
  workforce: 'workforce.viewOwn',
  plan: 'plan.view',
  license: 'license.view',
  support: 'support.contact',
  superadmin: 'platform.manage',
  customers: 'stock.reports',
  promotions: 'pos.discount',
  expenses: 'stock.audit',
  purchasing: 'stock.orders',
  reports: 'stock.reports'
};

export function canAccessView(role: string | null | undefined, view: string): boolean {
  if (!(view in VIEW_PERMISSIONS)) return false;
  return can(role, VIEW_PERMISSIONS[view as ViewId]);
}

export function isViewId(value: string): value is ViewId {
  return value in VIEW_PERMISSIONS;
}

