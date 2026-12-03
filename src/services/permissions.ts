/**
 * Client-side view of the shared permission matrix.
 *
 * The UI role names differ slightly from the API role names:
 *  - UI `admin`    is the business Owner (API `owner`)
 *  - UI `superadmin` is the SaaS operator (API `platform_admin`)
 *
 * Everything is normalised to the API role names before the shared matrix is
 * consulted, so the browser and the server always agree on who may do what.
 */
import {
  ApiRole,
  Permission,
  ViewId,
  PERMISSION_MATRIX,
  VIEW_PERMISSIONS,
  can as canShared,
  isKnownRole,
  isViewId
} from '../../shared/permissions';
import { isViewAllowedForBusinessType } from '../businessTypes';

export type { ApiRole, Permission, ViewId };
export { PERMISSION_MATRIX, VIEW_PERMISSIONS, isViewId, isKnownRole };

export function normalizeRole(role: string | null | undefined): ApiRole | null {
  if (role === 'superadmin') return 'platform_admin';
  if (isKnownRole(role)) return role;
  return null;
}

export function can(role: string | null | undefined, permission: Permission): boolean {
  return canShared(normalizeRole(role), permission);
}

export function canAccessView(role: string | null | undefined, view: string, businessType?: string | null): boolean {
  if (!isViewId(view)) return false;
  return can(role, VIEW_PERMISSIONS[view]) &&
    (businessType === undefined || isViewAllowedForBusinessType(businessType, view));
}

/** The business Owner (UI role `admin`) and the SaaS operator. */
export function isOwnerRole(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'superadmin';
}

/** The SaaS operator only. */
export function isPlatformRole(role: string | null | undefined): boolean {
  return role === 'superadmin';
}

/** Everything except the SaaS operator: the tenant's own people. */
export function isTenantPerson(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'manager' || role === 'teamlead' || role === 'cashier' || role === 'staff';
}

/** The default landing view for a role. */
export function defaultViewFor(role: string | null | undefined): ViewId {
  if (role === 'cashier' || role === 'staff' || role === 'teamlead') return 'take';
  if (role === 'superadmin') return 'superadmin';
  return 'overview';
}
