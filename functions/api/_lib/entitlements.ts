import {
  AuthEnv,
  AuthenticatedUser,
  D1Database,
  HttpError,
  requireDatabase,
  requireSession
} from './security';

export interface Entitlements {
  features: Record<string, boolean>;
  limits: Record<string, number>;
}

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';
export type AccessMode = 'full' | 'readonly';
export type LimitResource = 'items' | 'employees' | 'branches';

export const FEATURE_KEYS = [
  'barcode_scanning',
  'reports',
  'web_push',
  'ai_forecast',
  'waste_audit',
  'auto_order',
  'pdf_export',
  'excel_export',
  'timesheets',
  'branch_transfer',
  'api_access'
] as const;

export const LIMIT_KEYS = ['max_items', 'max_employees', 'max_branches', 'max_terminals'] as const;

const RESOURCE_LIMIT: Record<LimitResource, string> = {
  items: 'max_items',
  employees: 'max_employees',
  branches: 'max_branches'
};

const RESOURCE_LABEL: Record<LimitResource, string> = {
  items: 'inventory items',
  employees: 'employees',
  branches: 'branches'
};

// Conservative baseline applied when a plan predates entitlement columns.
const FALLBACK_FEATURES: Record<string, boolean> = {
  barcode_scanning: true,
  reports: true,
  web_push: true,
  ai_forecast: false,
  waste_audit: false,
  auto_order: false,
  pdf_export: false,
  excel_export: false,
  timesheets: false,
  branch_transfer: false,
  api_access: false
};

const FALLBACK_LIMITS: Record<string, number> = {
  max_items: 150,
  max_employees: 3,
  max_branches: 1,
  max_terminals: 2
};

export interface AccessContext {
  tenantId: string;
  planId: string;
  planName: string;
  status: 'ACTIVE' | 'EXPIRED' | 'TRIAL' | 'SUSPENDED';
  billingStatus: BillingStatus;
  mode: AccessMode;
  trialStart: string | null;
  trialEnd: string | null;
  paidUntil: string | null;
  daysLeft: number;
  entitlements: Entitlements;
  usage: { items: number; employees: number };
  grandfathered: boolean;
}

function parseEntitlements(raw: string | null | undefined, maxItems: number, maxEmployees: number, maxBranches: number, maxTerminals: number): Entitlements {
  const features: Record<string, boolean> = { ...FALLBACK_FEATURES };
  const limits: Record<string, number> = {
    ...FALLBACK_LIMITS,
    max_items: maxItems,
    max_employees: maxEmployees,
    max_branches: maxBranches,
    max_terminals: maxTerminals
  };
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (record.features && typeof record.features === 'object' && !Array.isArray(record.features)) {
          for (const key of FEATURE_KEYS) {
            const value = (record.features as Record<string, unknown>)[key];
            if (typeof value === 'boolean') features[key] = value;
          }
        }
        if (record.limits && typeof record.limits === 'object' && !Array.isArray(record.limits)) {
          for (const key of LIMIT_KEYS) {
            const value = (record.limits as Record<string, unknown>)[key];
            if (Number.isSafeInteger(value) && (value as number) >= 0) limits[key] = value as number;
          }
        }
      }
    } catch {
      /* malformed entitlements fall back to column-backed defaults */
    }
  }
  return { features, limits };
}

export function canUse(entitlements: Entitlements, feature: string): boolean {
  return entitlements.features[feature] === true;
}

export function limitOf(entitlements: Entitlements, key: string): number {
  return Number.isFinite(entitlements.limits[key]) ? entitlements.limits[key] : 0;
}

export function assertFeature(entitlements: Entitlements, feature: string, planName: string): void {
  if (!canUse(entitlements, feature)) {
    throw new HttpError(403, `"${feature.replace(/_/g, ' ')}" is not included in the ${planName} plan. Upgrade to unlock it.`);
  }
}

interface PlanRow {
  id: string;
  name: string;
  maxItems: number;
  maxEmployees: number;
  maxBranches: number;
  maxTerminals: number;
  entitlementsJson: string | null;
}

interface TenantAccessRow {
  planId: string;
  planName: string;
  status: 'ACTIVE' | 'EXPIRED' | 'TRIAL' | 'SUSPENDED';
  paidUntil: string | null;
  trialStart: string | null;
  trialEnd: string | null;
  grandfathered: number;
  planSnapshotJson: string | null;
}

const PLAN_ACCESS_SELECT = `SELECT p.id, p.name, p.max_items AS maxItems, p.max_employees AS maxEmployees,
  p.max_branches AS maxBranches, p.max_terminals AS maxTerminals, p.entitlements_json AS entitlementsJson
  FROM plans p`;

const TENANT_ACCESS_SELECT = `SELECT t.plan_id AS planId, p.name AS planName, t.status,
  t.paid_until AS paidUntil, t.trial_start AS trialStart, t.trial_end AS trialEnd,
  t.grandfathered AS grandfathered, t.plan_snapshot_json AS planSnapshotJson
  FROM tenants t JOIN plans p ON p.id = t.plan_id`;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysUntil(date: string | null): number {
  if (!date) return 0;
  const diff = Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`);
  return Math.ceil(diff / 86_400_000);
}

function deriveBilling(status: TenantAccessRow['status'], paidUntil: string | null, trialEnd: string | null): BillingStatus {
  if (status === 'SUSPENDED') return 'canceled';
  if (status === 'EXPIRED') return 'expired';
  const horizon = status === 'TRIAL' ? (trialEnd || paidUntil) : paidUntil;
  if (horizon && horizon.slice(0, 10) < today()) return 'expired';
  return status === 'TRIAL' ? 'trialing' : 'active';
}

// Loads full entitlement + billing context for a tenant. Throws 404 when unknown.
export async function loadTenantAccess(db: D1Database, tenantId: string): Promise<AccessContext> {
  const tenant = await db.prepare(`${TENANT_ACCESS_SELECT} WHERE t.id = ?`).bind(tenantId).first<TenantAccessRow>();
  if (!tenant) throw new HttpError(404, 'Workspace was not found.');

  let plan: PlanRow | null;
  let grandfathered = false;
  if (tenant.grandfathered === 1 && tenant.planSnapshotJson) {
    // Grandfathered tenants keep the plan values frozen at the time of the change.
    grandfathered = true;
    try {
      const snapshot = JSON.parse(tenant.planSnapshotJson) as Partial<PlanRow>;
      plan = {
        id: tenant.planId,
        name: tenant.planName,
        maxItems: Number(snapshot.maxItems) || 1,
        maxEmployees: Number(snapshot.maxEmployees) || 1,
        maxBranches: Number(snapshot.maxBranches) || 1,
        maxTerminals: Number(snapshot.maxTerminals) || 1,
        entitlementsJson: typeof snapshot.entitlementsJson === 'string' ? snapshot.entitlementsJson : null
      };
    } catch {
      grandfathered = false;
      plan = await db.prepare(`${PLAN_ACCESS_SELECT} WHERE p.id = ?`).bind(tenant.planId).first<PlanRow>();
    }
  } else {
    plan = await db.prepare(`${PLAN_ACCESS_SELECT} WHERE p.id = ?`).bind(tenant.planId).first<PlanRow>();
  }
  if (!plan) throw new HttpError(404, 'Subscription plan was not found.');

  const entitlements = parseEntitlements(
    plan.entitlementsJson, plan.maxItems, plan.maxEmployees, plan.maxBranches, plan.maxTerminals
  );

  const usageRows = await db.prepare(
    `SELECT
      (SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?) AS items,
      (SELECT COUNT(*) FROM employees WHERE tenant_id = ? AND active = 1) AS employees`
  ).bind(tenantId, tenantId).first<{ items: number; employees: number }>();

  const billingStatus = deriveBilling(tenant.status, tenant.paidUntil, tenant.trialEnd);
  const horizon = tenant.status === 'TRIAL' ? (tenant.trialEnd || tenant.paidUntil) : tenant.paidUntil;
  const mode: AccessMode = billingStatus === 'expired' || billingStatus === 'canceled' ? 'readonly' : 'full';

  return {
    tenantId,
    planId: tenant.planId,
    planName: tenant.planName,
    status: tenant.status,
    billingStatus,
    mode,
    trialStart: tenant.trialStart,
    trialEnd: tenant.trialEnd,
    paidUntil: tenant.paidUntil,
    daysLeft: mode === 'full' ? Math.max(0, daysUntil(horizon)) : 0,
    entitlements,
    usage: { items: Number(usageRows?.items || 0), employees: Number(usageRows?.employees || 0) },
    grandfathered
  };
}

export function assertWritable(access: AccessContext): void {
  if (access.mode === 'readonly') {
    throw new HttpError(402, `Your subscription is ${access.billingStatus === 'canceled' ? 'inactive' : 'expired'}. You can view and export data, but changes are locked. Renew or upgrade to continue editing.`);
  }
}

export async function checkLimit(
  db: D1Database,
  tenantId: string,
  resource: LimitResource,
  additional = 0
): Promise<void> {
  const access = await loadTenantAccess(db, tenantId);
  assertWritable(access);
  const limitKey = RESOURCE_LIMIT[resource];
  const limit = limitOf(access.entitlements, limitKey);
  const current = resource === 'items' ? access.usage.items
    : resource === 'employees' ? access.usage.employees
    : 0;
  if (current + additional > limit) {
    throw new HttpError(
      409,
      `This would exceed the ${limit} ${RESOURCE_LABEL[resource]} allowed on the ${access.planName} plan. Upgrade to add more.`
    );
  }
}

export function publicEntitlements(access: AccessContext) {
  return {
    tenantId: access.tenantId,
    planId: access.planId,
    planName: access.planName,
    status: access.status,
    billingStatus: access.billingStatus,
    mode: access.mode,
    trialStart: access.trialStart,
    trialEnd: access.trialEnd,
    paidUntil: access.paidUntil,
    daysLeft: access.daysLeft,
    grandfathered: access.grandfathered,
    entitlements: access.entitlements,
    usage: access.usage
  };
}

// Convenience wrapper returning the access context for an authenticated tenant user.
// Unlike requireTenantRole, this does NOT throw for expired/canceled tenants; it loads a
// read-only AccessContext so callers can decide whether to allow the request.
export async function requireTenantAccess(
  request: Request,
  env: AuthEnv,
  tenantId: string,
  roles: AuthenticatedUser['role'][],
  options: { allowReadOnly?: boolean } = {}
): Promise<{ user: AuthenticatedUser; access: AccessContext }> {
  const user = await requireSession(request, env);
  const db = requireDatabase(env);
  if (user.role !== 'platform_admin') {
    if (!user.tenantId || user.tenantId !== tenantId || !roles.includes(user.role)) {
      throw new HttpError(403, 'You are not allowed to access this tenant.');
    }
  }
  const access = await loadTenantAccess(db, tenantId);
  if (access.mode === 'readonly' && !options.allowReadOnly) {
    assertWritable(access);
  }
  return { user, access };
}
