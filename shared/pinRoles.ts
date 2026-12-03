/**
 * Shared PIN-login role map.
 *
 * Tenant employees sign in with their own PIN; the server identifies the role
 * from the PIN hash. The SaaS operator keeps the separate Super Admin login.
 */
import type { ApiRole } from './permissions';

/** Roles allowed to sign in on a store terminal with a tenant employee PIN. */
export const TERMINAL_PIN_ROLES: readonly ApiRole[] = [
  'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'
];

/** Roles allowed to open a POS till. Mirrors functions/api/_lib/pos.ts. */
export const POS_PIN_ROLES: readonly ApiRole[] = [
  'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'
];

/** Localized label used for each PIN session role. */
export const PIN_ROLE_LABEL_KEYS: Record<ApiRole, string> = {
  platform_admin: 'enums:role.platform_admin',
  owner: 'enums:role.owner',
  admin: 'enums:role.owner',
  manager: 'enums:role.manager',
  teamlead: 'enums:role.teamlead',
  cashier: 'enums:role.cashier',
  staff: 'enums:role.staff'
};

export function isTerminalPinRole(role: string | null | undefined): boolean {
  return TERMINAL_PIN_ROLES.includes(role as ApiRole);
}

export function isPosPinRole(role: string | null | undefined): boolean {
  return POS_PIN_ROLES.includes(role as ApiRole);
}

/** Maps both API and UI role names to an existing translated role label. */
export function pinRoleLabelKey(role: string | null | undefined): string {
  if (role === 'superadmin') return PIN_ROLE_LABEL_KEYS.platform_admin;
  return PIN_ROLE_LABEL_KEYS[role as ApiRole] ?? PIN_ROLE_LABEL_KEYS.staff;
}
