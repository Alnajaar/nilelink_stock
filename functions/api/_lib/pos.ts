import {
  AuthEnv,
  AuthenticatedUser,
  D1Database,
  HttpError,
  constantTimeEqual,
  clearLoginRateLimit,
  enforceLoginRateLimit,
  hashPassword,
  hmacSha256,
  id,
  json,
  randomToken,
  readJson,
  requireDatabase,
  requireSameOrigin,
  requireSession,
  sha256,
  upgradeEmployeePinHash
} from './security';
import { can, Permission } from '../../../shared/permissions';
import { isSafeItemImageUrl } from '../../../shared/itemImage';
import { assertWritable, limitOf, loadTenantAccess } from './entitlements';
import type { PosDashboardOperational } from '../../../src/types/pos';
import {
  calculateCartTotals,
  calculateRefundBreakdownMinor,
  calculateSaleLineTotals,
  discountExceedsLimit
} from '../../../shared/posMath';

interface PosEnv extends AuthEnv {}

interface PosUser extends AuthenticatedUser {
  employeeId: string;
  employeeBranchId: string | null;
  branchId: string;
}

interface BranchRow {
  id: string;
  tenantId: string;
  active: number;
}

interface InventoryRow {
  id: string;
  name: string;
  currentStock: number;
  dataJson: string;
}

interface SaleReplay {
  id: string;
  payloadHash: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  createdAt: string;
  linesJson?: string;
}

function parseSaleJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    const parsed = JSON.parse(value) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

interface PosTokenClaims {
  sub: string;
  tenantId: string;
  branchId: string;
  exp: number;
}

function encodeBase64Url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): string {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
}

function posSigningSecret(env: PosEnv): string {
  if (!env.POS_SESSION_SECRET || env.POS_SESSION_SECRET.length < 32) {
    throw new HttpError(503, 'pos_sessions_not_configured');
  }
  return env.POS_SESSION_SECRET;
}

function positiveInteger(value: unknown, code: string, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || Number(value) <= 0 || Number(value) > maximum) {
    throw new HttpError(400, code);
  }
  return Number(value);
}

function nonNegativeInteger(value: unknown, code: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new HttpError(400, code);
  return Number(value);
}

function boundedText(value: unknown, min: number, max: number, code: string): string {
  if (typeof value !== 'string') throw new HttpError(400, code);
  const text = value.trim();
  if (text.length < min || text.length > max) throw new HttpError(400, code);
  return text;
}

async function signedPosToken(env: PosEnv, claims: PosTokenClaims): Promise<string> {
  const payload = encodeBase64Url(JSON.stringify(claims));
  return `${payload}.${await hmacSha256(posSigningSecret(env), payload)}`;
}

async function readPosClaims(env: PosEnv, token: string): Promise<PosTokenClaims> {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) throw new HttpError(401, 'pos_session_invalid');
  if (!constantTimeEqual(signature, await hmacSha256(posSigningSecret(env), payload))) {
    throw new HttpError(401, 'pos_session_invalid');
  }
  let claims: PosTokenClaims;
  try {
    claims = JSON.parse(decodeBase64Url(payload)) as PosTokenClaims;
  } catch {
    throw new HttpError(401, 'pos_session_invalid');
  }
  if (!claims.sub || !claims.tenantId || !claims.branchId || !Number.isSafeInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(401, 'pos_session_expired');
  }
  return claims;
}

async function requirePosUser(request: Request, env: PosEnv): Promise<PosUser> {
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (!token || token.length > 2_048) throw new HttpError(401, 'pos_session_required');
  const claims = await readPosClaims(env, token);
  const db = requireDatabase(env);
  // POS tokens are already HMAC-signed with POS_SESSION_SECRET. Validate the
  // current user/employee directly: no session row is read or written.
  const row = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
        e.id AS employeeId, e.branch_id AS employeeBranchId
      FROM users u
      JOIN employees e ON e.user_id = u.id AND e.tenant_id = u.tenant_id
      WHERE u.id = ? AND u.tenant_id = ? AND e.active = 1 AND u.active = 1`
  ).bind(claims.sub, claims.tenantId).first<Omit<PosUser, 'branchId'>>();
  if (!row || row.id !== claims.sub || row.tenantId !== claims.tenantId) {
    throw new HttpError(401, 'pos_session_invalid');
  }
  return { ...row, branchId: claims.branchId };
}

function assertPermission(user: PosUser, permission: Permission): void {
  if (!can(user.role, permission)) throw new HttpError(403, 'pos_action_not_allowed');
}

/** Cashiers and floor staff are tied to their assigned branch. */
function isBranchScopedRole(role: string | null | undefined): boolean {
  return role === 'cashier' || role === 'staff' || role === 'teamlead';
}

/** Roles whose dashboard is the narrow, own-sales till view. */
function isTillDashboardRole(role: string | null | undefined): boolean {
  return role === 'cashier' || role === 'staff';
}

async function requireBranch(
  db: D1Database,
  user: PosUser,
  tenantId: string,
  branchId: string
): Promise<BranchRow> {
  if (!tenantId || !branchId || user.tenantId !== tenantId || user.branchId !== branchId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  const branch = await db.prepare(
    `SELECT b.id, b.tenant_id AS tenantId, b.active FROM pos_branches b
     JOIN tenants t ON t.id = b.tenant_id
     WHERE b.tenant_id = ? AND b.id = ? AND t.status IN ('ACTIVE', 'TRIAL')
       AND (t.paid_until IS NULL OR t.paid_until >= ?)`
  ).bind(tenantId, branchId, new Date().toISOString().slice(0, 10)).first<BranchRow>();
  if (!branch || Number(branch.active) !== 1) throw new HttpError(404, 'pos_branch_not_found');
  if (isBranchScopedRole(user.role) &&
      (user.employeeBranchId || tenantId) !== branchId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (user.employeeBranchId && user.employeeBranchId !== branchId && !['owner', 'admin'].includes(user.role)) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  return branch;
}

async function assertActiveShift(db: D1Database, user: PosUser, branchId: string): Promise<string | null> {
  const setting = await db.prepare(
    'SELECT require_active_shift AS required FROM pos_settings WHERE tenant_id = ?'
  ).bind(user.tenantId).first<{ required: number }>();
  const shift = await db.prepare(
    `SELECT id FROM time_entries WHERE tenant_id = ? AND employee_id = ?
      AND clock_out IS NULL AND (branch_id IS NULL OR branch_id = ?)
     ORDER BY clock_in DESC LIMIT 1`
  ).bind(user.tenantId, user.employeeId, branchId).first<{ id: string }>();
  if (Number(setting?.required || 0) === 1 && !shift) throw new HttpError(403, 'pos_active_shift_required');
  return shift?.id || null;
}

async function requireOpenRegister(
  db: D1Database,
  user: PosUser,
  tenantId: string,
  branchId: string,
  sessionId: string
) {
  await requireBranch(db, user, tenantId, branchId);
  const session = await db.prepare(
    `SELECT id, register_id AS registerId, opening_float_minor AS openingFloatMinor,
       opened_by AS openedBy, opened_at AS openedAt
     FROM pos_register_sessions WHERE id = ? AND tenant_id = ? AND branch_id = ? AND closed_at IS NULL`
  ).bind(sessionId, tenantId, branchId).first<{
    id: string; registerId: string; openingFloatMinor: number; openedBy: string; openedAt: string;
  }>();
  if (!session) throw new HttpError(409, 'pos_register_session_not_open');
  await assertActiveShift(db, user, branchId);
  return session;
}

async function recordAudit(
  _db: D1Database,
  user: PosUser,
  branchId: string,
  action: string,
  entityType: string,
  entityId: string,
  after: unknown,
  reason = '',
  approverId: string | null = null,
  before: unknown = null
): Promise<void> {
  // Non-sale admin actions are recorded in Workers Logs, not D1. Sale-specific
  // audit facts remain on the sale row in audit_json for receipts and history.
  console.info('pos.audit', JSON.stringify({
    tenantId: user.tenantId, branchId, actorId: user.id, approverId, action,
    entityType, entityId, reason, before, after
  }));
}

async function pinEmployee(
  db: D1Database,
  env: PosEnv,
  tenantId: string,
  branchId: string,
  pin: unknown,
  allowedRoles: AuthenticatedUser['role'][]
) {
  if (typeof pin !== 'string' || !/^\d{6,8}$/.test(pin)) throw new HttpError(401, 'pos_pin_invalid');
  const pepper = env.EMPLOYEE_PIN_PEPPER;
  if (!pepper || pepper.length < 32) throw new HttpError(503, 'employee_pin_not_configured');
  const lookup = await hmacSha256(pepper, `${tenantId}:${pin}`);
  const row = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
       e.id AS employeeId, e.branch_id AS employeeBranchId,
       e.pin_hash AS pinHash, e.pin_salt AS pinSalt,
       e.failed_pin_attempts AS failedAttempts, e.pin_locked_until AS lockedUntil
     FROM employees e JOIN users u ON u.id = e.user_id
     WHERE e.tenant_id = ? AND e.pin_lookup_hash = ? AND e.active = 1 AND u.active = 1`
  ).bind(tenantId, lookup).first<{
    id: string; email: string; name: string; role: AuthenticatedUser['role']; tenantId: string;
    employeeId: string; employeeBranchId: string | null; pinHash: string; pinSalt: string;
    failedAttempts: number | null; lockedUntil: string | null;
  }>();
  if (row?.lockedUntil && row.lockedUntil > new Date().toISOString()) {
    throw new HttpError(429, 'pin_locked');
  }
  const candidate = await hashPassword(pin, row?.pinSalt || 'pos-invalid-pin-salt');
  if (!row || candidate.hash !== row.pinHash || !allowedRoles.includes(row.role)) {
    if (row && candidate.hash !== row.pinHash) {
      // A resolved lookup hash with a different stored hash is a legacy or
      // corrupted record; count it against that employee like invite login does.
      const attempts = Number(row.failedAttempts || 0) + 1;
      const lockedUntil = attempts >= 5
        ? new Date(Date.now() + 15 * 60_000).toISOString()
        : null;
      await db.prepare(
        'UPDATE employees SET failed_pin_attempts = ?, pin_locked_until = ? WHERE id = ?'
      ).bind(attempts, lockedUntil, row.employeeId).run();
    }
    throw new HttpError(401, 'pos_pin_invalid');
  }
  if (isBranchScopedRole(row.role) &&
      (row.employeeBranchId || tenantId) !== branchId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (row.employeeBranchId && row.employeeBranchId !== branchId && !['owner', 'admin'].includes(row.role)) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  await upgradeEmployeePinHash(db, row.employeeId, row.id, pin, row.pinHash, row.pinSalt);
  // The lockout counter is only advanced on failure.
  return row;
}

async function createPinSession(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const body = await readJson<{ tenantId?: unknown; branchId?: unknown; pin?: unknown }>(request, 4_096);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const db = requireDatabase(env);
  const branch = await db.prepare(
    'SELECT id FROM pos_branches WHERE tenant_id = ? AND id = ? AND active = 1'
  ).bind(tenantId, branchId).first<{ id: string }>();
  if (!branch) throw new HttpError(404, 'pos_branch_not_found');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rateSubject = `pos-pin:${ip}:${tenantId}:${branchId}`;
  await enforceLoginRateLimit(db, rateSubject, 8);
  const employee = await pinEmployee(db, env, tenantId, branchId, body.pin, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
  await clearLoginRateLimit(db, rateSubject);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const token = await signedPosToken(env, {
    sub: employee.id,
    tenantId,
    branchId,
    exp: Math.floor(expiresAt.getTime() / 1000)
  });
  // Stateless signed token: no pos_pin_sessions INSERT.
  return json({ success: true, token, expiresAt: expiresAt.toISOString(), user: {
    id: employee.id, name: employee.name, role: employee.role, branchId
  } }, 201);
}

async function createManagerOverride(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const cashier = await requirePosUser(request, env);
  const body = await readJson<{
    tenantId?: unknown; branchId?: unknown; registerSessionId?: unknown;
    pin?: unknown; permission?: unknown; reason?: unknown;
  }>(request, 4_096);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const registerSessionId = boundedText(body.registerSessionId, 8, 64, 'pos_register_session_required');
  await requireOpenRegister(requireDatabase(env), cashier, tenantId, branchId, registerSessionId);
  const permission = body.permission;
  if (!['pos.refund', 'pos.price.override', 'pos.discount', 'pos.cash.manage', 'pos.register.manage'].includes(String(permission))) {
    throw new HttpError(400, 'pos_override_permission_invalid');
  }
  const reason = boundedText(body.reason, 3, 240, 'pos_override_reason_required');
  const db = requireDatabase(env);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rateSubject = `pos-manager-pin:${ip}:${tenantId}:${branchId}`;
  await enforceLoginRateLimit(db, rateSubject, 8);
  const approver = await pinEmployee(db, env, tenantId, branchId, body.pin, ['owner', 'admin', 'manager']);
  if (!can(approver.role, permission as Permission)) throw new HttpError(403, 'pos_override_not_authorized');
  await clearLoginRateLimit(db, rateSubject);
  const now = Math.floor(Date.now() / 1000);
  const nonce = randomToken(16);
  const expiresAt = new Date((now + 300) * 1000).toISOString();
  await db.prepare(
    `INSERT INTO pos_manager_overrides
       (nonce, tenant_id, branch_id, actor_id, approver_id, permission, reason, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(nonce, tenantId, branchId, cashier.id, approver.id, permission, reason, expiresAt, new Date().toISOString()).run();
  const payload = encodeBase64Url(JSON.stringify({
    sub: approver.id,
    actorId: cashier.id,
    tenantId,
    branchId,
    permission,
    reason,
    exp: now + 300,
    nonce
  }));
  const token = `${payload}.${await hmacSha256(posSigningSecret(env), payload)}`;
  await recordAudit(db, cashier, branchId, 'manager.override_issued', 'permission', String(permission),
    { approverId: approver.id, expiresAt }, reason, approver.id);
  return json({ success: true, overrideToken: token, expiresInSeconds: 300, approver: {
    id: approver.id, name: approver.name
  } }, 201);
}

async function verifyOverride(
  env: PosEnv,
  request: Request,
  user: PosUser,
  tenantId: string,
  branchId: string,
  permission: Permission,
  reason: string
): Promise<string> {
  const token = request.headers.get('x-pos-manager-override') || '';
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined ||
      !constantTimeEqual(signature, await hmacSha256(posSigningSecret(env), payload))) {
    throw new HttpError(403, 'pos_manager_approval_required');
  }
  let claims: {
    sub: string; actorId: string; tenantId: string; branchId: string;
    permission: string; reason: string; exp: number; nonce: string;
  };
  try {
    claims = JSON.parse(decodeBase64Url(payload)) as typeof claims;
  } catch {
    throw new HttpError(403, 'pos_manager_approval_invalid');
  }
  if (claims.actorId !== user.id || claims.tenantId !== tenantId || claims.branchId !== branchId ||
      claims.permission !== permission || claims.reason !== reason || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(403, 'pos_manager_approval_invalid');
  }
  const db = requireDatabase(env);
  const override = await db.prepare(
    `SELECT approver_id AS approverId FROM pos_manager_overrides
     WHERE nonce = ? AND tenant_id = ? AND branch_id = ? AND actor_id = ? AND permission = ?
       AND reason = ? AND consumed_at IS NULL AND expires_at > ?`
  ).bind(claims.nonce, tenantId, branchId, user.id, permission, reason, new Date().toISOString())
    .first<{ approverId: string }>();
  if (!override || override.approverId !== claims.sub) throw new HttpError(403, 'pos_manager_approval_invalid');
  const approver = await db.prepare(
    `SELECT role FROM users WHERE id = ? AND tenant_id = ? AND active = 1`
  ).bind(claims.sub, tenantId).first<{ role: AuthenticatedUser['role'] }>();
  if (!approver || !can(approver.role, permission)) throw new HttpError(403, 'pos_manager_approval_invalid');
  const consumed = await db.prepare(
    'UPDATE pos_manager_overrides SET consumed_at = ? WHERE nonce = ? AND consumed_at IS NULL'
  ).bind(new Date().toISOString(), claims.nonce).run();
  const consumedCount = (consumed as { meta?: { changes?: number } })?.meta?.changes;
  if (consumedCount === 0) throw new HttpError(403, 'pos_manager_approval_invalid');
  return claims.sub;
}

async function createRegister(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.register.manage');
  const body = await readJson<{ tenantId?: unknown; branchId?: unknown; name?: unknown }>(request, 4_096);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const name = boundedText(body.name, 1, 80, 'pos_register_name_required');
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  const access = await loadTenantAccess(db, tenantId);
  assertWritable(access);
  const terminalLimit = limitOf(access.entitlements, 'max_terminals');
  const registerId = id();
  const now = new Date().toISOString();
  const insertResult = await db.prepare(
    `INSERT INTO pos_registers (id, tenant_id, branch_id, name, created_by, created_at)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM pos_registers WHERE tenant_id = ? AND active = 1) < ?`
  ).bind(registerId, tenantId, branchId, name, user.id, now, tenantId, terminalLimit).run() as {
    meta?: { changes?: number };
    changes?: number;
  };
  const inserted = insertResult.meta?.changes ?? insertResult.changes ?? 0;
  if (inserted !== 1) {
    throw new HttpError(409, 'limit_exceeded', {
      limit: terminalLimit,
      resource: 'max_terminals',
      plan: access.planName
    });
  }
  await recordAudit(db, user, branchId, 'register.created', 'register', registerId, { name });
  return json({ success: true, register: { id: registerId, tenantId, branchId, name, active: true } }, 201);
}

async function openRegister(request: Request, env: PosEnv, registerId: string): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.register.manage');
  const body = await readJson<{ tenantId?: unknown; branchId?: unknown; openingFloatMinor?: unknown }>(request, 4_096);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const openingFloatMinor = nonNegativeInteger(body.openingFloatMinor, 'pos_opening_float_invalid');
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  await assertActiveShift(db, user, branchId);
  const register = await db.prepare(
    `SELECT id FROM pos_registers WHERE id = ? AND tenant_id = ? AND branch_id = ? AND active = 1`
  ).bind(registerId, tenantId, branchId).first<{ id: string }>();
  if (!register) throw new HttpError(404, 'pos_register_not_found');
  const now = new Date().toISOString();
  const sessionId = id();
  try {
    await db.prepare(
      `INSERT INTO pos_register_sessions
         (id, tenant_id, branch_id, register_id, opened_by, opened_at, opening_float_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(sessionId, tenantId, branchId, registerId, user.id, now, openingFloatMinor).run();
  } catch {
    throw new HttpError(409, 'pos_register_already_open');
  }
  await recordAudit(db, user, branchId, 'register.opened', 'register_session', sessionId, { openingFloatMinor });
  return json({ success: true, registerSession: { id: sessionId, registerId, branchId, openingFloatMinor, openedAt: now } }, 201);
}

async function closeRegister(request: Request, env: PosEnv, sessionId: string): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.register.manage');
  const body = await readJson<{
    tenantId?: unknown; branchId?: unknown; countedCashMinor?: unknown; blindCount?: unknown;
  }>(request, 4_096);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const countedCashMinor = nonNegativeInteger(body.countedCashMinor, 'pos_counted_cash_invalid');
  const blindCount = body.blindCount === true;
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  const session = await db.prepare(
    `SELECT id, opening_float_minor AS openingFloatMinor FROM pos_register_sessions
     WHERE id = ? AND tenant_id = ? AND branch_id = ? AND closed_at IS NULL`
  ).bind(sessionId, tenantId, branchId).first<{ id: string; openingFloatMinor: number }>();
  if (!session) throw new HttpError(409, 'pos_register_session_not_open');
  const cash = await registerCashTotals(db, tenantId, sessionId, Number(session.openingFloatMinor));
  const expectedCashMinor = cash.expectedCashMinor;
  const now = new Date().toISOString();
  const updated = await db.prepare(
    `UPDATE pos_register_sessions SET closed_by = ?, closed_at = ?, counted_cash_minor = ?, blind_count = ?
     WHERE id = ? AND tenant_id = ? AND branch_id = ? AND closed_at IS NULL`
  ).bind(user.id, now, countedCashMinor, blindCount ? 1 : 0, sessionId, tenantId, branchId).run();
  const changes = (updated as { meta?: { changes?: number } })?.meta?.changes;
  if (changes === 0) throw new HttpError(409, 'pos_register_session_not_open');
  const overShortMinor = countedCashMinor - expectedCashMinor;
  await recordAudit(db, user, branchId, 'register.closed', 'register_session', sessionId, {
    countedCashMinor, expectedCashMinor, overShortMinor, blindCount,
    payInTotalMinor: cash.payInTotalMinor, payOutTotalMinor: cash.payOutTotalMinor
  });
  const zReport = await registerReport(db, tenantId, sessionId, cash, countedCashMinor, overShortMinor, blindCount);
  return json({ success: true, zReport });
}

/**
 * Everything the drawer should hold: the float, cash sales, cash refunds and
 * paid in/out movements. Integer minor units, no division.
 */
async function registerCashTotals(
  db: D1Database,
  tenantId: string,
  sessionId: string,
  openingFloatMinor: number
) {
  const cashSales = await db.prepare(
    `SELECT COALESCE(SUM(p.amount_minor), 0) AS total FROM pos_payments_read p
     JOIN pos_sales s ON s.id = p.sale_id AND s.tenant_id = p.tenant_id
     WHERE s.tenant_id = ? AND s.register_session_id = ? AND p.method = 'cash'`
  ).bind(tenantId, sessionId).first<{ total: number }>();
  const cashRefunds = await db.prepare(
    `SELECT COALESCE(SUM(amount_minor), 0) AS total FROM pos_refunds
     WHERE tenant_id = ? AND register_session_id = ? AND payment_method = 'cash' AND status = 'posted'`
  ).bind(tenantId, sessionId).first<{ total: number }>();
  const movements = await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN movement_type = 'pay_in' THEN amount_minor ELSE 0 END), 0) AS payIn,
       COALESCE(SUM(CASE WHEN movement_type = 'pay_out' THEN amount_minor ELSE 0 END), 0) AS payOut
     FROM pos_cash_movements WHERE tenant_id = ? AND register_session_id = ?`
  ).bind(tenantId, sessionId).first<{ payIn: number; payOut: number }>();
  const cashSalesMinor = Number(cashSales?.total || 0);
  const cashRefundsMinor = Number(cashRefunds?.total || 0);
  const payInTotalMinor = Number(movements?.payIn || 0);
  const payOutTotalMinor = Number(movements?.payOut || 0);
  const expectedCashMinor = openingFloatMinor + cashSalesMinor - cashRefundsMinor +
    payInTotalMinor - payOutTotalMinor;
  if (!Number.isSafeInteger(expectedCashMinor)) throw new HttpError(409, 'pos_cash_total_invalid');
  return {
    openingFloatMinor,
    cashSalesMinor,
    cashRefundsMinor,
    payInTotalMinor,
    payOutTotalMinor,
    expectedCashMinor
  };
}

async function readRegisterSummary(
  request: Request,
  env: PosEnv,
  url: URL,
  sessionId: string
): Promise<Response> {
  const user = await requirePosUser(request, env);
  const tenantId = boundedText(url.searchParams.get('tenantId'), 8, 64, 'pos_tenant_required');
  const branchId = boundedText(url.searchParams.get('branchId'), 8, 64, 'pos_branch_required');
  assertPermission(user, 'pos.cash.manage');
  const db = requireDatabase(env);
  const session = await requireOpenRegister(db, user, tenantId, branchId, sessionId);
  const cash = await registerCashTotals(
    db, tenantId, sessionId, Number(session.openingFloatMinor)
  );
  const { results } = await db.prepare(
    `SELECT id, movement_type AS type, amount_minor AS amountMinor, reason, created_at AS createdAt
     FROM pos_cash_movements WHERE tenant_id = ? AND register_session_id = ?
     ORDER BY created_at DESC LIMIT 50`
  ).bind(tenantId, sessionId).all<{
    id: string; type: string; amountMinor: number; reason: string; createdAt: string;
  }>();
  return json({
    success: true,
    summary: { registerSessionId: sessionId, registerId: session.registerId, ...cash },
    movements: results
  });
}

interface RegisterCashTotals {
  openingFloatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  payInTotalMinor: number;
  payOutTotalMinor: number;
  expectedCashMinor: number;
}

async function registerReport(
  db: D1Database,
  tenantId: string,
  sessionId: string,
  cash: RegisterCashTotals,
  countedCashMinor: number,
  overShortMinor: number,
  blindCount: boolean
) {
  const totals = await db.prepare(
    `SELECT COUNT(*) AS saleCount, COALESCE(SUM(s.total_minor), 0) AS salesTotalMinor,
       COALESCE(SUM(s.tax_minor), 0) AS salesTaxMinor,
       COALESCE(SUM(s.discount_minor), 0) AS discountMinor
     FROM pos_sales s WHERE s.tenant_id = ? AND s.register_session_id = ?`
  ).bind(tenantId, sessionId).first<{
    saleCount: number; salesTotalMinor: number; salesTaxMinor: number; discountMinor: number;
  }>();
  const refundTotals = await db.prepare(
    `SELECT COUNT(*) AS refundCount, COALESCE(SUM(r.amount_minor), 0) AS refundTotalMinor,
       COALESCE(SUM(r.tax_minor), 0) AS refundTaxMinor
     FROM pos_refunds r WHERE r.tenant_id = ? AND r.register_session_id = ? AND r.status = 'posted'`
  ).bind(tenantId, sessionId).first<{
    refundCount: number; refundTotalMinor: number; refundTaxMinor: number;
  }>();
  const session = await db.prepare(
    `SELECT s.opened_at AS openedAt, s.closed_at AS closedAt, s.blind_count AS blindCount,
       r.name AS registerName, b.name AS branchName,
       COALESCE(uo.name, '') AS openedByName, COALESCE(uc.name, '') AS closedByName
     FROM pos_register_sessions s
     JOIN pos_registers r ON r.id = s.register_id AND r.tenant_id = s.tenant_id
     JOIN pos_branches b ON b.id = s.branch_id AND b.tenant_id = s.tenant_id
     LEFT JOIN users uo ON uo.id = s.opened_by
     LEFT JOIN users uc ON uc.id = s.closed_by
     WHERE s.tenant_id = ? AND s.id = ?`
  ).bind(tenantId, sessionId).first<{
    openedAt: string; closedAt: string | null; blindCount: number;
    registerName: string; branchName: string; openedByName: string; closedByName: string;
  }>();
  const paymentTotals = await db.prepare(
    `SELECT p.method AS method, COALESCE(SUM(p.amount_minor), 0) AS amountMinor
     FROM pos_payments_read p
     JOIN pos_sales s ON s.id = p.sale_id AND s.tenant_id = p.tenant_id
     WHERE s.tenant_id = ? AND s.register_session_id = ?
     GROUP BY p.method`
  ).bind(tenantId, sessionId).all<{ method: string; amountMinor: number }>();
  const taxByRate = await db.prepare(
    `SELECT i.tax_rate_bps AS rateBps, COALESCE(SUM(i.line_subtotal_minor), 0) AS netMinor,
       COALESCE(SUM(i.line_tax_minor), 0) AS taxMinor
     FROM pos_sale_items_read i
     JOIN pos_sales s ON s.id = i.sale_id AND s.tenant_id = i.tenant_id
     WHERE s.tenant_id = ? AND s.register_session_id = ?
     GROUP BY i.tax_rate_bps ORDER BY i.tax_rate_bps`
  ).bind(tenantId, sessionId).all<{ rateBps: number; netMinor: number; taxMinor: number }>();
  const movements = await db.prepare(
    `SELECT m.movement_type AS type, m.amount_minor AS amountMinor, m.reason AS reason,
       m.created_at AS createdAt, COALESCE(u.name, '') AS actorName
     FROM pos_cash_movements m LEFT JOIN users u ON u.id = m.actor_id
     WHERE m.tenant_id = ? AND m.register_session_id = ?
     ORDER BY m.created_at`
  ).bind(tenantId, sessionId).all<{
    type: string; amountMinor: number; reason: string; createdAt: string; actorName: string;
  }>();
  // Who approved what while this drawer was open; the report has to name them.
  const approvals = await db.prepare(
    `SELECT o.permission AS permission, o.reason AS reason, o.created_at AS createdAt,
       COALESCE(u.name, '') AS approverName
     FROM pos_manager_overrides o LEFT JOIN users u ON u.id = o.approver_id
     WHERE o.tenant_id = ? AND o.consumed_at IS NOT NULL
       AND o.created_at >= ? AND o.created_at <= ?
     ORDER BY o.created_at`
  ).bind(tenantId, session?.openedAt ?? '', session?.closedAt ?? new Date().toISOString())
    .all<{ permission: string; reason: string; createdAt: string; approverName: string }>();

  const byMethod = new Map(paymentTotals.results.map(row => [row.method, Number(row.amountMinor)]));
  return {
    registerSessionId: sessionId,
    branchName: session?.branchName ?? '',
    registerName: session?.registerName ?? '',
    openedByName: session?.openedByName ?? '',
    closedByName: session?.closedByName ?? '',
    openedAt: session?.openedAt ?? '',
    closedAt: session?.closedAt ?? null,
    blindCount,
    saleCount: Number(totals?.saleCount || 0),
    salesTotalMinor: Number(totals?.salesTotalMinor || 0),
    salesTaxMinor: Number(totals?.salesTaxMinor || 0),
    discountMinor: Number(totals?.discountMinor || 0),
    refundCount: Number(refundTotals?.refundCount || 0),
    refundTotalMinor: Number(refundTotals?.refundTotalMinor || 0),
    refundTaxMinor: Number(refundTotals?.refundTaxMinor || 0),
    netSalesMinor: Number(totals?.salesTotalMinor || 0) - Number(refundTotals?.refundTotalMinor || 0),
    cashSalesMinor: cash.cashSalesMinor,
    cardSalesMinor: byMethod.get('card') ?? 0,
    otherSalesMinor: (byMethod.get('other') ?? 0) + (byMethod.get('store_credit') ?? 0),
    cashRefundsMinor: cash.cashRefundsMinor,
    openingFloatMinor: cash.openingFloatMinor,
    payInTotalMinor: cash.payInTotalMinor,
    payOutTotalMinor: cash.payOutTotalMinor,
    expectedCashMinor: blindCount ? null : cash.expectedCashMinor,
    countedCashMinor,
    overShortMinor,
    taxByRate: taxByRate.results.map(row => ({
      rateBps: Number(row.rateBps),
      netMinor: Number(row.netMinor),
      taxMinor: Number(row.taxMinor)
    })),
    movements: movements.results.map(row => ({
      type: row.type,
      amountMinor: Number(row.amountMinor),
      reason: row.reason,
      createdAt: row.createdAt,
      actorName: row.actorName
    })),
    approvals: approvals.results
  };
}

async function listRegisters(request: Request, env: PosEnv, url: URL): Promise<Response> {
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const tenantId = url.searchParams.get('tenantId') || '';
  const branchId = url.searchParams.get('branchId') || '';
  await requireBranch(requireDatabase(env), user, tenantId, branchId);
  const { results } = await requireDatabase(env).prepare(
    `SELECT r.id, r.name, s.id AS registerSessionId,
       s.opening_float_minor AS openingFloatMinor, s.opened_at AS openedAt
     FROM pos_registers r LEFT JOIN pos_register_sessions s
       ON s.tenant_id = r.tenant_id AND s.register_id = r.id AND s.closed_at IS NULL
     WHERE r.tenant_id = ? AND r.branch_id = ? AND r.active = 1
     ORDER BY r.name COLLATE NOCASE`
  ).bind(tenantId, branchId).all<{
    id: string; name: string; registerSessionId: string | null;
    openingFloatMinor: number | null; openedAt: string | null;
  }>();
  // The float is cash-manager information: a cashier only needs to know which
  // register is open on this branch.
  const mayManageCash = can(user.role, 'pos.cash.manage');
  return json({ success: true, registers: results.map(register => {
    const view: Record<string, unknown> = {
      id: register.id,
      name: register.name,
      open: Boolean(register.registerSessionId),
      registerSessionId: register.registerSessionId
    };
    if (mayManageCash) {
      view.openingFloatMinor = Number(register.openingFloatMinor || 0);
      view.openedAt = register.openedAt;
    }
    return view;
  }) });
}

async function postSale(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const body = await readJson<{
    tenantId?: unknown; branchId?: unknown; registerSessionId?: unknown;
    saleId?: unknown; deviceId?: unknown; deviceSequence?: unknown; expectedTotalMinor?: unknown;
    lines?: unknown; payments?: unknown; discount?: unknown; voidedLines?: unknown;
    customer?: unknown;
  }>(request, 64_000);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const registerSessionId = boundedText(body.registerSessionId, 8, 64, 'pos_register_session_required');
  const customer = body.customer === undefined || body.customer === null || body.customer === ''
    ? null
    : boundedText(body.customer, 1, 120, 'pos_customer_invalid');
  const saleId = boundedText(body.saleId, 36, 36, 'pos_sale_id_invalid');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saleId)) {
    throw new HttpError(400, 'pos_sale_id_invalid');
  }
  const deviceId = boundedText(body.deviceId, 1, 100, 'pos_device_id_invalid');
  const deviceSequence = positiveInteger(body.deviceSequence, 'pos_device_sequence_invalid');
  const expectedTotalMinor = nonNegativeInteger(body.expectedTotalMinor, 'pos_total_invalid');
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100 ||
      !Array.isArray(body.payments) || body.payments.length < 1 || body.payments.length > 8) {
    throw new HttpError(400, 'pos_sale_lines_or_payments_invalid');
  }
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  const canonicalHash = await sha256(JSON.stringify(body));
  const duplicate = await db.prepare(
    `SELECT id, client_payload_hash AS payloadHash, subtotal_minor AS subtotalMinor,
       tax_minor AS taxMinor, total_minor AS totalMinor, currency, created_at AS createdAt,
       lines_json AS linesJson
     FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?`
  ).bind(tenantId, saleId).first<SaleReplay>();
  if (duplicate) {
    if (duplicate.payloadHash !== canonicalHash) throw new HttpError(409, 'pos_sale_replay_mismatch');
    const documentLines = parseSaleJson<Array<{ id: string }>>(duplicate.linesJson, []);
    let itemCount = documentLines.length;
    if (itemCount === 0) {
      const legacy = await db.prepare(
        'SELECT COUNT(*) AS count FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ?'
      ).bind(tenantId, duplicate.id).first<{ count: number }>();
      itemCount = Number(legacy?.count || 0);
    }
    return json({ success: true, replayed: true, sale: {
      id: duplicate.id, subtotalMinor: duplicate.subtotalMinor, taxMinor: duplicate.taxMinor,
      totalMinor: duplicate.totalMinor, currency: duplicate.currency, createdAt: duplicate.createdAt,
      itemCount
    } });
  }
  const lastDeviceSequence = await db.prepare(
    `SELECT MAX(device_sequence) AS sequence FROM pos_sales
     WHERE tenant_id = ? AND branch_id = ? AND device_id = ?`
  ).bind(tenantId, branchId, deviceId).first<{ sequence: number | null }>();
  if (Number(lastDeviceSequence?.sequence || 0) >= deviceSequence) {
    throw new HttpError(409, 'pos_device_sequence_replayed');
  }
  const session = await requireOpenRegister(db, user, tenantId, branchId, registerSessionId);
  const shiftId = await assertActiveShift(db, user, branchId);
  const parsedLines: Array<{
    id: string; itemId: string; name: string; sku: string | null; barcode: string | null;
    quantityMilli: number; priceMinor: number; taxRateBps: number; taxInclusive: boolean;
    subtotalMinor: number; taxMinor: number; totalMinor: number;
  }> = [];
  const aggregateQuantities = new Map<string, number>();
  const stockByItem = new Map<string, number>();
  for (const rawLine of body.lines) {
    if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) throw new HttpError(400, 'pos_sale_line_invalid');
    const line = rawLine as Record<string, unknown>;
    const itemId = boundedText(line.itemId, 1, 100, 'pos_item_id_invalid');
    const quantityMilli = positiveInteger(line.quantityMilli, 'pos_quantity_invalid', 1_000_000_000);
    const item = await db.prepare(
      'SELECT id, name, current_stock AS currentStock, data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).bind(tenantId, itemId).first<InventoryRow>();
    if (!item) throw new HttpError(409, 'pos_product_unavailable');
    stockByItem.set(itemId, Number(item.currentStock));
    let data: Record<string, unknown>;
    try { data = JSON.parse(item.dataJson) as Record<string, unknown>; }
    catch { throw new HttpError(409, 'pos_product_invalid'); }
    if (data.archived === true) throw new HttpError(409, 'pos_product_unavailable');
    const priceMinor = nonNegativeInteger(data.sellPriceMinor, 'pos_product_price_missing');
    const taxRateBps = nonNegativeInteger(data.taxRateBps ?? 0, 'pos_product_tax_invalid');
    if (taxRateBps > 10_000) throw new HttpError(409, 'pos_product_tax_invalid');
    const taxInclusive = data.taxInclusive === true;
    let calculated;
    try {
      calculated = calculateSaleLineTotals(priceMinor, quantityMilli, taxRateBps, taxInclusive);
    } catch {
      throw new HttpError(409, 'pos_total_out_of_range');
    }
    const nextQty = (aggregateQuantities.get(itemId) || 0) + quantityMilli;
    if (!Number.isSafeInteger(nextQty)) throw new HttpError(400, 'pos_quantity_invalid');
    aggregateQuantities.set(itemId, nextQty);
    const barcode = typeof data.barcode === 'string' && data.barcode.trim()
      ? data.barcode.trim()
      : Array.isArray(data.barcodes) && typeof data.barcodes[0] === 'string' && data.barcodes[0].trim()
        ? data.barcodes[0].trim()
        : null;
    parsedLines.push({
      id: id(), itemId, name: item.name, sku: typeof data.sku === 'string' ? data.sku : null,
      barcode, quantityMilli, priceMinor, taxRateBps, taxInclusive,
      subtotalMinor: calculated.subtotalMinor, taxMinor: calculated.taxMinor, totalMinor: calculated.totalMinor
    });
  }
  const voidedLines = parseVoidedLines(body.voidedLines);
  const parsedDiscount = parseDiscountInput(body.discount);
  const settingsRow = await db.prepare(
    `SELECT max_discount_bps AS maxDiscountBps,
       tax_on_discounted_base AS taxOnDiscountedBase,
       allow_negative_stock AS allowNegativeStock
     FROM pos_settings WHERE tenant_id = ?`
  ).bind(tenantId).first<{
    maxDiscountBps: number; taxOnDiscountedBase: number; allowNegativeStock: number;
  }>();
  const taxOnDiscountedBase = Number(settingsRow?.taxOnDiscountedBase ?? 1) === 1;
  const grossTotalMinor = parsedLines.reduce((sum, line) => sum + line.totalMinor, 0);
  const netBeforeDiscount = parsedLines.reduce((sum, line) => sum + line.subtotalMinor, 0);
  if (![grossTotalMinor, netBeforeDiscount].every(Number.isSafeInteger)) {
    throw new HttpError(400, 'pos_total_out_of_range');
  }

  let cart: ReturnType<typeof calculateCartTotals>;
  try {
    cart = calculateCartTotals(
      parsedLines.map(line => ({
        subtotalMinor: line.subtotalMinor,
        taxMinor: line.taxMinor,
        totalMinor: line.totalMinor,
        taxRateBps: line.taxRateBps
      })),
      parsedDiscount
        ? parsedDiscount.rateBps === undefined
          ? { amountMinor: parsedDiscount.amountMinor }
          : { rateBps: parsedDiscount.rateBps }
        : undefined,
      { taxOnDiscountedBase }
    );
  } catch {
    throw new HttpError(400, 'pos_discount_invalid');
  }

  const subtotalMinor = cart.subtotalMinor;
  const taxMinor = cart.taxMinor;
  const totalMinor = cart.totalMinor;
  let discountMinor = cart.discountMinor;
  let discountApprovedBy: string | null = null;
  let discountReason = '';
  if (parsedDiscount) {
    discountReason = parsedDiscount.reason;
    const maxDiscountBps = Number(settingsRow?.maxDiscountBps ?? DEFAULT_MAX_DISCOUNT_BPS);
    const overLimit = parsedDiscount.rateBps !== undefined
      ? parsedDiscount.rateBps > maxDiscountBps
      : discountExceedsLimit(discountMinor, netBeforeDiscount, maxDiscountBps);
    if (overLimit) {
      discountApprovedBy = await verifyOverride(
        env, request, user, tenantId, branchId, 'pos.discount', discountReason
      );
    }
  }
  // Persist the discounted line values (tax recomputed on the reduced base).
  parsedLines.forEach((line, index) => {
    line.subtotalMinor = cart.lines[index].subtotalMinor;
    line.taxMinor = cart.lines[index].taxMinor;
    line.totalMinor = cart.lines[index].totalMinor;
  });
  if (!discountMinor) discountMinor = 0;
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new HttpError(400, 'pos_total_out_of_range');
    if (expectedTotalMinor !== totalMinor) {
      await recordAudit(db, user, branchId, 'sale.total_mismatch', 'sale', saleId,
        { clientTotalMinor: expectedTotalMinor, serverTotalMinor: totalMinor }, 'client_total_mismatch');
      throw new HttpError(409, 'pos_total_mismatch');
    }
    if (Number(settingsRow?.allowNegativeStock || 0) !== 1) {
      for (const [itemId, quantityMilli] of aggregateQuantities) {
        const availableMilli = Math.floor((stockByItem.get(itemId) || 0) * 1_000 + 1e-8);
        if (quantityMilli > availableMilli) throw new HttpError(409, 'pos_insufficient_stock');
      }
    }
  let paymentsTotal = 0;
  const payments: Array<{
    id: string; method: string; amountMinor: number; changeMinor: number; reference: string | null;
  }> = [];
  for (const rawPayment of body.payments) {
    if (!rawPayment || typeof rawPayment !== 'object' || Array.isArray(rawPayment)) throw new HttpError(400, 'pos_payment_invalid');
    const payment = rawPayment as Record<string, unknown>;
    const method = payment.method;
    if (!['cash', 'card', 'other', 'store_credit'].includes(String(method))) throw new HttpError(400, 'pos_payment_method_invalid');
    const amountMinor = positiveInteger(payment.amountMinor, 'pos_payment_amount_invalid');
    const tenderedMinor = payment.tenderedMinor === undefined
      ? amountMinor
      : positiveInteger(payment.tenderedMinor, 'pos_payment_tender_invalid');
    if ((method === 'cash' && tenderedMinor < amountMinor) ||
        (method !== 'cash' && tenderedMinor !== amountMinor)) {
      throw new HttpError(400, 'pos_payment_tender_invalid');
    }
    paymentsTotal += amountMinor;
    if (!Number.isSafeInteger(paymentsTotal)) throw new HttpError(400, 'pos_payment_amount_invalid');
    payments.push({
      id: id(), method: String(method), amountMinor,
      reference: typeof payment.reference === 'string' ? payment.reference.slice(0, 120) : null,
      changeMinor: tenderedMinor - amountMinor
    });
  }
  if (paymentsTotal !== totalMinor) throw new HttpError(409, 'pos_payment_total_mismatch');
  const tenant = await db.prepare('SELECT currency, timezone AS timeZone FROM tenants WHERE id = ?').bind(tenantId)
    .first<{ currency: string; timeZone: string | null }>();
  if (!tenant) throw new HttpError(404, 'pos_tenant_not_found');
  const now = new Date().toISOString();
  const { day: summaryDay, hour: summaryHour } = zonedSaleDay(now, tenant.timeZone);
  // One sale INSERT plus one stock UPDATE per distinct item. Line items,
  // payments, stock movements and audit facts travel with the sale row so
  // checkout no longer amplifies into one D1 write per ledger child row.
  const documentLines = parsedLines.map(line => ({
    id: line.id,
    itemId: line.itemId,
    itemName: line.name,
    sku: line.sku,
    barcode: line.barcode,
    quantityMilli: line.quantityMilli,
    unitPriceMinor: line.priceMinor,
    taxRateBps: line.taxRateBps,
    taxInclusive: line.taxInclusive,
    subtotalMinor: line.subtotalMinor,
    taxMinor: line.taxMinor,
    totalMinor: line.totalMinor
  }));
  const documentPayments = payments.map(payment => ({
    id: payment.id,
    method: payment.method,
    amountMinor: payment.amountMinor,
    changeMinor: payment.changeMinor,
    reference: payment.reference
  }));
  const documentStock = parsedLines.map(line => ({
    saleItemId: line.id,
    itemId: line.itemId,
    quantityMilli: -line.quantityMilli,
    movementType: 'sale'
  }));
  const documentVoids = voidedLines.map(voided => ({
    reason: voided.reason,
    itemId: voided.itemId,
    itemName: voided.itemName,
    quantityMilli: voided.quantityMilli,
    unitPriceMinor: voided.unitPriceMinor
  }));
  const documentAudit: Array<Record<string, unknown>> = [{
    action: 'sale.posted',
    actorId: user.id,
    at: now,
    after: { totalMinor, subtotalMinor, taxMinor, discountMinor, currency: tenant.currency }
  }];
  if (parsedDiscount) {
    documentAudit.push({
      action: 'sale.discount',
      actorId: user.id,
      approverId: discountApprovedBy,
      reason: discountReason,
      at: now,
      after: {
        discountMinor,
        grossTotalMinor,
        rateBps: parsedDiscount.rateBps ?? null,
        amountMinor: parsedDiscount.amountMinor ?? null
      }
    });
  }
  for (const voided of voidedLines) {
    documentAudit.push({
      action: 'sale.line_voided',
      actorId: user.id,
      reason: voided.reason,
      at: now,
      before: {
        itemId: voided.itemId,
        itemName: voided.itemName,
        quantityMilli: voided.quantityMilli,
        unitPriceMinor: voided.unitPriceMinor
      }
    });
  }
  // Workers Logs replace the per-action D1 audit row. No secret or payment
  // instrument is included in the structured event.
  console.info('pos.sale.posted', JSON.stringify({
    tenantId, branchId, saleId, actorId: user.id, totalMinor, currency: tenant.currency
  }));
  // `totalMinor` below is the amount actually charged (after the cart discount).
  const statements = [db.prepare(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, shift_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
        total_minor, customer, created_at, lines_json, payments_json, stock_movements_json,
        voids_json, audit_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    saleId, tenantId, branchId, registerSessionId, user.id, shiftId, deviceId, deviceSequence,
    saleId, canonicalHash, tenant.currency, subtotalMinor, taxMinor, discountMinor, totalMinor,
    customer, now,
    JSON.stringify(documentLines), JSON.stringify(documentPayments), JSON.stringify(documentStock),
    JSON.stringify(documentVoids), JSON.stringify(documentAudit)
  )];
  for (const [itemId, quantityMilli] of aggregateQuantities) {
    const quantity = quantityMilli / 1_000;
    statements.push(db.prepare(
      `UPDATE inventory_items SET current_stock = current_stock - ?,
        data_json = json_set(data_json, '$.currentStock', current_stock - ?), updated_at = ?
       WHERE tenant_id = ? AND id = ?
         AND (? = 1 OR current_stock >= ?)`
    ).bind(quantity, quantity, now, tenantId, itemId,
      Number(settingsRow?.allowNegativeStock || 0) === 1 ? 1 : 0,
      quantity));
  }
  // Bounded dashboard aggregates are updated in the same batch as the sale.
  // A second sale never rewrites the whole aggregate; each upsert is atomic,
  // so concurrent checkouts cannot lose each other's totals.
  const voidTotalMinor = documentVoids.reduce(
    (sum, voided) => sum + Math.round(Number(voided.unitPriceMinor || 0) * voided.quantityMilli / 1_000), 0
  );
  const itemTotals = new Map<string, { name: string; quantityMilli: number; totalMinor: number }>();
  for (const line of parsedLines) {
    const current = itemTotals.get(line.itemId) ?? { name: line.name, quantityMilli: 0, totalMinor: 0 };
    current.quantityMilli += line.quantityMilli;
    current.totalMinor += line.totalMinor;
    itemTotals.set(line.itemId, current);
  }
  statements.push(
    db.prepare(
      `INSERT INTO pos_sales_day_summary
         (tenant_id, branch_id, day, sale_count, revenue_minor, tax_minor, void_count, void_total_minor)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, branch_id, day) DO UPDATE SET
         sale_count = sale_count + 1,
         revenue_minor = revenue_minor + excluded.revenue_minor,
         tax_minor = tax_minor + excluded.tax_minor,
         void_count = void_count + excluded.void_count,
         void_total_minor = void_total_minor + excluded.void_total_minor`
    ).bind(tenantId, branchId, summaryDay, totalMinor, taxMinor, documentVoids.length, voidTotalMinor),
    db.prepare(
      `INSERT INTO pos_sales_hour_summary
         (tenant_id, branch_id, day, hour, sale_count, total_minor)
       VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT (tenant_id, branch_id, day, hour) DO UPDATE SET
         sale_count = sale_count + 1,
         total_minor = total_minor + excluded.total_minor`
    ).bind(tenantId, branchId, summaryDay, summaryHour, totalMinor)
  );
  for (const [itemId, totals] of itemTotals) {
    statements.push(db.prepare(
      `INSERT INTO pos_sales_item_summary
         (tenant_id, branch_id, day, item_id, item_name, quantity_milli, total_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, branch_id, day, item_id) DO UPDATE SET
         item_name = excluded.item_name,
         quantity_milli = quantity_milli + excluded.quantity_milli,
         total_minor = total_minor + excluded.total_minor`
    ).bind(tenantId, branchId, summaryDay, itemId, totals.name, totals.quantityMilli, totals.totalMinor));
  }
  statements.push(db.prepare(
    `INSERT INTO pos_sales_cashier_summary
       (tenant_id, branch_id, day, cashier_id, shift_id, cashier_name, sale_count, total_minor)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT (tenant_id, branch_id, day, cashier_id, shift_id) DO UPDATE SET
       cashier_name = excluded.cashier_name,
       sale_count = sale_count + 1,
       total_minor = total_minor + excluded.total_minor`
  ).bind(tenantId, branchId, summaryDay, user.id, shiftId || '', user.name, totalMinor));
  try {
    await db.batch(statements);
  } catch (error) {
    const replay = await db.prepare(
      `SELECT id, client_payload_hash AS payloadHash, subtotal_minor AS subtotalMinor,
         tax_minor AS taxMinor, total_minor AS totalMinor, currency, created_at AS createdAt,
         lines_json AS linesJson
       FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?`
    ).bind(tenantId, saleId).first<SaleReplay>();
    if (replay) {
      const documentLines = parseSaleJson<Array<{ id: string }>>(replay.linesJson, []);
      let itemCount = documentLines.length;
      if (itemCount === 0) {
        const legacy = await db.prepare(
          'SELECT COUNT(*) AS count FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ?'
        ).bind(tenantId, replay.id).first<{ count: number }>();
        itemCount = Number(legacy?.count || 0);
      }
      if (replay.payloadHash === canonicalHash) return json({ success: true, replayed: true, sale: {
        id: replay.id, subtotalMinor: replay.subtotalMinor, taxMinor: replay.taxMinor,
        totalMinor: replay.totalMinor, currency: replay.currency, createdAt: replay.createdAt,
        itemCount
      } });
      throw new HttpError(409, 'pos_sale_replay_mismatch');
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('pos_device_sequence_replayed')) throw new HttpError(409, 'pos_device_sequence_replayed');
    if (message.includes('current_stock')) throw new HttpError(409, 'pos_insufficient_stock');
    throw error;
  }
  const stockUpdates = Array.from(aggregateQuantities, ([itemId, quantityMilli]) => ({
    id: itemId,
    currentStock: Math.max(0, (stockByItem.get(itemId) || 0) - quantityMilli / 1_000)
  }));
  return json({ success: true, replayed: false, sale: {
    id: saleId, totalMinor, subtotalMinor, taxMinor, discountMinor, currency: tenant.currency,
    createdAt: now, itemCount: parsedLines.length, stockUpdates
  } }, 201);
}

async function readSale(request: Request, env: PosEnv, saleId: string): Promise<Response> {
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const url = new URL(request.url);
  const tenantId = url.searchParams.get('tenantId') || '';
  const branchId = url.searchParams.get('branchId') || '';
  const registerSessionId = url.searchParams.get('registerSessionId') || '';
  await requireOpenRegister(requireDatabase(env), user, tenantId, branchId, registerSessionId);
  const db = requireDatabase(env);
  // A till user may look up a receipt to refund it, but only their own receipt.
  const restrictToOwnSales = !isSalesHistoryManager(user.role);
  const sale = await db.prepare(
    `SELECT s.id, s.cashier_id AS cashierId, s.currency, s.subtotal_minor AS subtotalMinor,
       s.tax_minor AS taxMinor, s.discount_minor AS discountMinor, s.total_minor AS totalMinor,
       s.customer, s.created_at AS createdAt
     FROM pos_sales s
     WHERE s.tenant_id = ? AND s.branch_id = ? AND s.client_sale_id = ?
       ${restrictToOwnSales ? 'AND s.cashier_id = ?' : ''}`
  ).bind(tenantId, branchId, saleId, ...(restrictToOwnSales ? [user.id] : [])).first<{
    id: string; cashierId: string; currency: string; subtotalMinor: number; taxMinor: number;
    discountMinor: number; totalMinor: number; customer: string | null; createdAt: string;
  }>();
  if (!sale) throw new HttpError(404, 'pos_sale_not_found');
  const [lines, payments, refunds] = await Promise.all([
    db.prepare(
      `SELECT id, item_id AS itemId, item_name AS itemName, sku, barcode, quantity_milli AS quantityMilli,
         unit_price_minor AS unitPriceMinor, tax_rate_bps AS taxRateBps, tax_inclusive AS taxInclusive,
         line_subtotal_minor AS subtotalMinor, line_tax_minor AS taxMinor, line_total_minor AS totalMinor
       FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ? ORDER BY sort_key`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT method, amount_minor AS amountMinor, change_minor AS changeMinor, reference
       FROM pos_payments_read WHERE tenant_id = ? AND sale_id = ? ORDER BY created_at, id`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT COALESCE(SUM(amount_minor), 0) AS refundedMinor,
         COALESCE(SUM(tax_minor), 0) AS refundedTaxMinor
       FROM pos_refunds WHERE tenant_id = ? AND sale_id = ? AND status = 'posted'`
    ).bind(tenantId, sale.id).first<{ refundedMinor: number; refundedTaxMinor: number }>()
  ]);
  return json({ success: true, sale: {
    ...sale,
    lines: lines.results.map(line => ({ ...line, taxInclusive: Number(line.taxInclusive) === 1 })),
    payments: payments.results,
    refundedMinor: Number(refunds?.refundedMinor || 0),
    refundedTaxMinor: Number(refunds?.refundedTaxMinor || 0)
  } });
}

async function readPublicReceipt(env: PosEnv, saleId: string): Promise<Response> {
  const db = requireDatabase(env);
  const header = await db.prepare(
    `SELECT s.id, s.created_at AS createdAt, s.currency,
       s.subtotal_minor AS subtotalMinor, s.tax_minor AS taxMinor,
       s.discount_minor AS discountMinor, s.total_minor AS totalMinor,
       s.lines_json AS linesJson,
       t.name AS tenantName, t.admin_phone AS tenantPhone, t.admin_email AS tenantEmail,
       t.city AS tenantCity, ps.receipt_company_name AS receiptCompanyName,
       ps.receipt_address AS receiptAddress, ps.receipt_phone AS receiptPhone,
       ps.receipt_email AS receiptEmail, ps.receipt_logo_url AS receiptLogoUrl,
       ps.receipt_footer AS receiptFooter, ps.tax_number AS taxNumber
     FROM pos_sales s
     JOIN tenants t ON t.id = s.tenant_id
     LEFT JOIN pos_settings ps ON ps.tenant_id = s.tenant_id
     WHERE s.id = ?`
  ).bind(saleId).first<{
    id: string;
    createdAt: string;
    currency: string;
    subtotalMinor: number;
    taxMinor: number;
    discountMinor: number;
    totalMinor: number;
    linesJson: string;
    tenantName: string;
    tenantPhone: string | null;
    tenantEmail: string;
    tenantCity: string | null;
    receiptCompanyName: string | null;
    receiptAddress: string | null;
    receiptPhone: string | null;
    receiptEmail: string | null;
    receiptLogoUrl: string | null;
    receiptFooter: string | null;
    taxNumber: string | null;
  }>();
  if (!header) throw new HttpError(404, 'pos_receipt_not_found');
  const [lines, payments] = await Promise.all([
    db.prepare(
      `SELECT item_name AS itemName, quantity_milli AS quantityMilli,
          line_total_minor AS totalMinor, line_tax_minor AS taxMinor,
          tax_rate_bps AS taxRateBps
         FROM pos_sale_items_read WHERE tenant_id = (
           SELECT tenant_id FROM pos_sales WHERE id = ?
         ) AND sale_id = ? ORDER BY sort_key`
    ).bind(saleId, saleId).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT method, amount_minor AS amountMinor, change_minor AS changeMinor
         FROM pos_payments_read WHERE sale_id = ? ORDER BY created_at, id`
    ).bind(saleId).all<Record<string, unknown>>()
  ]);
  const legacyLines = parseSaleJson<Array<{
    itemName?: string; quantityMilli?: number; totalMinor?: number; taxMinor?: number; taxRateBps?: number;
  }>>(header.linesJson, []);
  const receiptLines = lines.results.length > 0
    ? lines.results.map(line => ({
        name: String(line.itemName || ''),
        quantityMilli: Number(line.quantityMilli),
        totalMinor: Number(line.totalMinor),
        taxMinor: Number(line.taxMinor),
        taxRateBps: Number(line.taxRateBps)
      }))
    : legacyLines.map(line => ({
        name: String(line.itemName || ''),
        quantityMilli: Number(line.quantityMilli || 0),
        totalMinor: Number(line.totalMinor || 0),
        taxMinor: Number(line.taxMinor || 0),
        taxRateBps: Number(line.taxRateBps || 0)
      }));
  return json({
    success: true,
    receipt: {
      saleId: header.id,
      createdAt: header.createdAt,
      currency: header.currency,
      lines: receiptLines,
      subtotalMinor: Number(header.subtotalMinor),
      taxMinor: Number(header.taxMinor),
      discountMinor: Number(header.discountMinor),
      totalMinor: Number(header.totalMinor),
      discount: null,
      payments: payments.results.map(payment => ({
        method: String(payment.method),
        amountMinor: Number(payment.amountMinor),
        changeMinor: Number(payment.changeMinor)
      })),
      changeMinor: payments.results.reduce((total, payment) => total + Number(payment.changeMinor || 0), 0),
      voidedLines: []
    },
    business: {
      name: header.receiptCompanyName?.trim() || header.tenantName,
      address: header.receiptAddress?.trim() || header.tenantCity || '',
      phone: header.receiptPhone?.trim() || header.tenantPhone || '',
      email: header.receiptEmail?.trim() || header.tenantEmail,
      taxNumber: header.taxNumber || '',
      footer: header.receiptFooter || '',
      logoUrl: isSafeItemImageUrl(header.receiptLogoUrl) ? header.receiptLogoUrl : ''
    }
  }, 200, { 'Cache-Control': 'private, no-store' });
}

async function postCashMovement(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.cash.manage');
  const body = await readJson<{
    tenantId?: unknown; branchId?: unknown; registerSessionId?: unknown;
    movementId?: unknown; type?: unknown; amountMinor?: unknown; reason?: unknown;
  }>(request, 8_192);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const sessionId = boundedText(body.registerSessionId, 8, 64, 'pos_register_session_required');
  const movementId = boundedText(body.movementId, 36, 36, 'pos_movement_id_invalid');
  if (!/^[0-9a-f-]{36}$/i.test(movementId)) throw new HttpError(400, 'pos_movement_id_invalid');
  if (body.type !== 'pay_in' && body.type !== 'pay_out') throw new HttpError(400, 'pos_movement_type_invalid');
  const amountMinor = positiveInteger(body.amountMinor, 'pos_movement_amount_invalid');
  const reason = boundedText(body.reason, 3, 240, 'pos_movement_reason_required');
  const db = requireDatabase(env);
  await requireOpenRegister(db, user, tenantId, branchId, sessionId);
  const existing = await db.prepare(
    `SELECT id, movement_type AS type, amount_minor AS amountMinor, reason
     FROM pos_cash_movements WHERE tenant_id = ? AND client_movement_id = ?`
  ).bind(tenantId, movementId).first<{ id: string; type: string; amountMinor: number; reason: string }>();
  if (existing) {
    if (existing.type !== body.type || existing.amountMinor !== amountMinor || existing.reason !== reason) {
      throw new HttpError(409, 'pos_movement_replay_mismatch');
    }
    return json({ success: true, replayed: true, movement: existing });
  }
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO pos_cash_movements
       (id, tenant_id, branch_id, register_session_id, actor_id, movement_type, amount_minor,
        reason, client_movement_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id(), tenantId, branchId, sessionId, user.id, body.type, amountMinor, reason, movementId, now).run();
  await recordAudit(db, user, branchId, 'cash.movement', 'register_session', sessionId,
    { type: body.type, amountMinor }, reason);
  return json({ success: true, replayed: false }, 201);
}

async function postRefund(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  const body = await readJson<{
    tenantId?: unknown; branchId?: unknown; registerSessionId?: unknown; saleId?: unknown;
    reason?: unknown; lines?: unknown; paymentMethod?: unknown;
  }>(request, 32_000);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const registerSessionId = boundedText(body.registerSessionId, 8, 64, 'pos_register_session_required');
  const saleId = boundedText(body.saleId, 36, 36, 'pos_sale_id_invalid');
  const reason = boundedText(body.reason, 3, 240, 'pos_refund_reason_required');
  const paymentMethod = body.paymentMethod ?? 'cash';
  if (!['cash', 'card', 'other', 'store_credit'].includes(String(paymentMethod))) {
    throw new HttpError(400, 'pos_refund_payment_method_invalid');
  }
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 100) {
    throw new HttpError(400, 'pos_refund_lines_invalid');
  }
  const db = requireDatabase(env);
  await requireOpenRegister(db, user, tenantId, branchId, registerSessionId);
  let approvedBy: string | null = null;
  if (!can(user.role, 'pos.refund')) {
    approvedBy = await verifyOverride(env, request, user, tenantId, branchId, 'pos.refund', reason);
  }
  // Refunds must not become a back door to another cashier's receipt.
  const restrictToOwnSales = !isSalesHistoryManager(user.role);
  const sale = await db.prepare(
    `SELECT s.id, s.branch_id AS branchId, s.total_minor AS totalMinor
     FROM pos_sales s
    WHERE s.tenant_id = ? AND s.client_sale_id = ?
      ${restrictToOwnSales ? 'AND s.cashier_id = ?' : ''}`
  ).bind(tenantId, saleId, ...(restrictToOwnSales ? [user.id] : []))
    .first<{ id: string; branchId: string; totalMinor: number }>();
  if (!sale || sale.branchId !== branchId) throw new HttpError(404, 'pos_sale_not_found');
  const refundLines: Array<{
    saleItemId: string; itemId: string; quantityMilli: number;
    amountMinor: number; taxMinor: number; restock: boolean;
  }> = [];
  let amountMinor = 0;
  let refundTaxMinor = 0;
  for (const rawLine of body.lines) {
    if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) throw new HttpError(400, 'pos_refund_line_invalid');
    const line = rawLine as Record<string, unknown>;
    const saleItemId = boundedText(line.saleItemId, 8, 64, 'pos_sale_item_invalid');
    const quantityMilli = positiveInteger(line.quantityMilli, 'pos_refund_quantity_invalid');
    if (typeof line.restock !== 'boolean') throw new HttpError(400, 'pos_refund_restock_required');
    const original = await db.prepare(
      `SELECT id, item_id AS itemId, quantity_milli AS quantityMilli,
         line_total_minor AS lineTotalMinor, line_tax_minor AS lineTaxMinor
       FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ? AND id = ?`
    ).bind(tenantId, sale.id, saleItemId).first<{
      id: string; itemId: string; quantityMilli: number;
      lineTotalMinor: number; lineTaxMinor: number;
    }>();
    if (!original) throw new HttpError(404, 'pos_sale_item_not_found');
    const alreadyRefunded = await db.prepare(
      `SELECT COALESCE(SUM(ri.quantity_milli), 0) AS quantityMilli
       FROM pos_refund_items ri JOIN pos_refunds r ON r.id = ri.refund_id AND r.tenant_id = ri.tenant_id
       WHERE ri.tenant_id = ? AND ri.sale_item_id = ? AND r.status = 'posted'`
    ).bind(tenantId, saleItemId).first<{ quantityMilli: number }>();
    const remaining = Number(original.quantityMilli) - Number(alreadyRefunded?.quantityMilli || 0);
    if (quantityMilli > remaining) throw new HttpError(409, 'pos_refund_quantity_exceeded');
    const previouslyRefundedMilli = Number(alreadyRefunded?.quantityMilli || 0);
    let breakdown: { amountMinor: number; taxMinor: number };
    try {
      breakdown = calculateRefundBreakdownMinor(
        Number(original.lineTotalMinor),
        Number(original.lineTaxMinor),
        Number(original.quantityMilli),
        previouslyRefundedMilli,
        quantityMilli
      );
    } catch {
      throw new HttpError(409, 'pos_refund_quantity_exceeded');
    }
    amountMinor += breakdown.amountMinor;
    refundTaxMinor += breakdown.taxMinor;
    refundLines.push({
      saleItemId, itemId: original.itemId, quantityMilli,
      amountMinor: breakdown.amountMinor, taxMinor: breakdown.taxMinor, restock: line.restock
    });
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new HttpError(400, 'pos_refund_total_invalid');
  const settings = await db.prepare(
    'SELECT refund_manager_limit_minor AS approvalLimit FROM pos_settings WHERE tenant_id = ?'
  ).bind(tenantId).first<{ approvalLimit: number }>();
  if (amountMinor > Number(settings?.approvalLimit || 0) && !approvedBy) {
    approvedBy = await verifyOverride(env, request, user, tenantId, branchId, 'pos.refund', reason);
  }
  const refundId = id();
  const now = new Date().toISOString();
  // Legacy refund tables still have foreign keys to pos_sale_items. Materialise
  // JSON lines only when a refund is requested, keeping normal checkout free of
  // child-row writes.
  const materialise = await db.prepare(
    `SELECT si.id, si.item_id AS itemId, si.item_name AS itemName, si.sku, si.barcode,
            si.quantity_milli AS quantityMilli, si.unit_price_minor AS unitPriceMinor,
            si.tax_rate_bps AS taxRateBps, si.tax_inclusive AS taxInclusive,
            si.line_subtotal_minor AS subtotalMinor, si.line_tax_minor AS taxMinor,
            si.line_total_minor AS totalMinor
       FROM pos_sale_items_read si
      WHERE si.tenant_id = ? AND si.sale_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM pos_sale_items p
           WHERE p.tenant_id = si.tenant_id AND p.id = si.id
        )`
  ).bind(tenantId, sale.id).all<Record<string, unknown>>();
  const legacyLines = materialise.results.map(line => db.prepare(
    `INSERT INTO pos_sale_items
       (id, tenant_id, sale_id, item_id, item_name, sku, barcode, quantity_milli,
        unit_price_minor, tax_rate_bps, tax_inclusive, line_subtotal_minor,
        line_tax_minor, line_total_minor)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    line.id, tenantId, sale.id, line.itemId, line.itemName, line.sku, line.barcode,
    line.quantityMilli, line.unitPriceMinor, line.taxRateBps, line.taxInclusive,
    line.subtotalMinor, line.taxMinor, line.totalMinor
  ));
  const statements = [...legacyLines, db.prepare(
    `INSERT INTO pos_refunds
       (id, tenant_id, branch_id, sale_id, register_session_id, requested_by, approved_by, reason,
        payment_method, amount_minor, tax_minor, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?)`
  ).bind(refundId, tenantId, branchId, sale.id, registerSessionId, user.id, approvedBy,
     reason, paymentMethod, amountMinor, refundTaxMinor, now)];
  for (const line of refundLines) {
    const refundItemId = id();
    statements.push(db.prepare(
      `INSERT INTO pos_refund_items
         (id, tenant_id, refund_id, sale_item_id, quantity_milli, tax_minor, restock)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(refundItemId, tenantId, refundId, line.saleItemId, line.quantityMilli,
      line.taxMinor, line.restock ? 1 : 0));
    statements.push(db.prepare(
      `INSERT INTO pos_stock_movements
         (id, tenant_id, branch_id, sale_id, sale_item_id, item_id, quantity_milli, movement_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id(), tenantId, branchId, sale.id, line.saleItemId, line.itemId, line.quantityMilli,
      line.restock ? 'refund_restock' : 'refund_damaged', now));
    if (line.restock) {
      statements.push(db.prepare(
        `UPDATE inventory_items SET current_stock = current_stock + ?,
          data_json = json_set(data_json, '$.currentStock', current_stock + ?), updated_at = ?
         WHERE tenant_id = ? AND id = ?`
      ).bind(line.quantityMilli / 1_000, line.quantityMilli / 1_000, now, tenantId, line.itemId));
    }
  }
  console.info('pos.audit', JSON.stringify({
    tenantId, branchId, actorId: user.id, approverId: approvedBy,
    action: 'sale.refunded', entityType: 'refund', entityId: refundId, reason,
    before: { saleId, saleTotalMinor: sale.totalMinor },
    after: { saleId, refundId, amountMinor, taxMinor: refundTaxMinor }
  }));
  try {
    await db.batch(statements);
  } catch (error) {
    if (error instanceof Error && error.message.includes('pos_refund_quantity_exceeded')) {
      throw new HttpError(409, 'pos_refund_quantity_exceeded');
    }
    throw error;
  }
  return json({ success: true, refund: {
    id: refundId, saleId, amountMinor, taxMinor: refundTaxMinor, approvedBy
  } }, 201);
}

const DEFAULT_MAX_DISCOUNT_BPS = 1_000;

interface ParsedDiscount {
  rateBps?: number;
  amountMinor?: number;
  reason: string;
}

function parseDiscountInput(raw: unknown): ParsedDiscount | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'pos_discount_invalid');
  const input = raw as Record<string, unknown>;
  const reason = boundedText(input.reason, 3, 240, 'pos_discount_reason_required');
  if (input.kind === 'percent') {
    const rateBps = nonNegativeInteger(input.rateBps, 'pos_discount_invalid');
    if (rateBps === 0 || rateBps > 10_000) throw new HttpError(400, 'pos_discount_invalid');
    return { rateBps, reason };
  }
  if (input.kind === 'amount') {
    const amountMinor = positiveInteger(input.amountMinor, 'pos_discount_invalid');
    return { amountMinor, reason };
  }
  throw new HttpError(400, 'pos_discount_invalid');
}

interface ParsedVoid {
  itemId: string;
  itemName: string;
  quantityMilli: number;
  reason: string;
  unitPriceMinor: number | null;
}

function parseVoidedLines(raw: unknown): ParsedVoid[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new HttpError(400, 'pos_void_lines_invalid');
  return raw.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HttpError(400, 'pos_void_lines_invalid');
    }
    const line = entry as Record<string, unknown>;
    return {
      itemId: boundedText(line.itemId, 1, 100, 'pos_void_lines_invalid'),
      itemName: boundedText(line.itemName, 1, 200, 'pos_void_lines_invalid'),
      quantityMilli: positiveInteger(line.quantityMilli, 'pos_void_lines_invalid'),
      reason: boundedText(line.reason, 3, 240, 'pos_void_reason_required'),
      unitPriceMinor: line.unitPriceMinor === undefined || line.unitPriceMinor === null
        ? null
        : nonNegativeInteger(line.unitPriceMinor, 'pos_void_lines_invalid')
    };
  });
}

async function readSettings(request: Request, env: PosEnv, url: URL): Promise<Response> {
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const tenantId = url.searchParams.get('tenantId') || '';
  const branchId = url.searchParams.get('branchId') || '';
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  const row = await db.prepare(
    `SELECT max_discount_bps AS maxDiscountBps,
       refund_manager_limit_minor AS refundManagerLimitMinor,
       tax_on_discounted_base AS taxOnDiscountedBase,
       allow_negative_stock AS allowNegativeStock,
       receipt_paper AS receiptPaper,
       auto_print_receipt AS autoPrintReceipt,
       receipt_footer AS receiptFooter,
       tax_number AS taxNumber,
       receipt_company_name AS receiptCompanyName,
       receipt_address AS receiptAddress,
       receipt_phone AS receiptPhone,
       receipt_email AS receiptEmail,
       receipt_logo_url AS receiptLogoUrl
     FROM pos_settings WHERE tenant_id = ?`
  ).bind(tenantId).first<SettingsRow>();
  return json({
    success: true,
    settings: { ...settingsView(row), lastChange: await lastSettingsChange(db, tenantId) }
  });
}

/** Who changed the POS settings last and when, from the append-only audit log. */
async function lastSettingsChange(
  db: D1Database,
  tenantId: string
): Promise<{ at: string; by: string; byId: string } | null> {
  const own = await db.prepare(
    'SELECT last_change_json AS lastChangeJson FROM pos_settings WHERE tenant_id = ?'
  ).bind(tenantId).first<{ lastChangeJson: string | null }>();
  const parsed = parseSaleJson<{ at?: string; byId?: string; by?: string } | null>(own?.lastChangeJson, null);
  if (parsed?.at && parsed.byId && parsed.by) {
    return { at: parsed.at, byId: parsed.byId, by: parsed.by };
  }
  const row = await db.prepare(
    `SELECT a.created_at AS at, a.actor_id AS byId, COALESCE(u.name, a.actor_id) AS by
     FROM pos_audit_log_read a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.tenant_id = ? AND a.action = 'settings.updated'
     ORDER BY a.created_at DESC LIMIT 1`
  ).bind(tenantId).first<{ at: string; byId: string; by: string }>();
  return row ?? null;
}

interface SettingsRow {
  maxDiscountBps: number | null;
  refundManagerLimitMinor: number | null;
  taxOnDiscountedBase: number | null;
  allowNegativeStock: number | null;
  receiptPaper: string | null;
  autoPrintReceipt: number | null;
  receiptFooter: string | null;
  taxNumber: string | null;
  receiptCompanyName: string | null;
  receiptAddress: string | null;
  receiptPhone: string | null;
  receiptEmail: string | null;
  receiptLogoUrl: string | null;
}

function settingsView(row: SettingsRow | null) {
  return {
    maxDiscountBps: Number(row?.maxDiscountBps ?? DEFAULT_MAX_DISCOUNT_BPS),
    refundManagerLimitMinor: Number(row?.refundManagerLimitMinor ?? 0),
    taxOnDiscountedBase: Number(row?.taxOnDiscountedBase ?? 1) === 1,
    allowNegativeStock: Number(row?.allowNegativeStock ?? 0) === 1,
    receiptPaper: row?.receiptPaper === '58mm' || row?.receiptPaper === 'a4' ? row.receiptPaper : '80mm',
    autoPrintReceipt: Number(row?.autoPrintReceipt ?? 1) === 1,
    receiptFooter: row?.receiptFooter ?? '',
    taxNumber: row?.taxNumber ?? '',
    receiptCompanyName: row?.receiptCompanyName ?? '',
    receiptAddress: row?.receiptAddress ?? '',
    receiptPhone: row?.receiptPhone ?? '',
    receiptEmail: row?.receiptEmail ?? '',
    receiptLogoUrl: row?.receiptLogoUrl ?? ''
  };
}

/**
 * Owner/admin settings write over a POS PIN session. Values are validated
 * field-by-field; audit metadata never copies receipt contact details or logos.
 */
async function updateSettings(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  if (!['owner', 'admin'].includes(user.role)) throw new HttpError(403, 'pos_settings_forbidden');
  const body = await readJson<Record<string, unknown>>(request, 450_000);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);
  await db.prepare('INSERT OR IGNORE INTO pos_settings (tenant_id) VALUES (?)').bind(tenantId).run();

  const before = await db.prepare(
    `SELECT max_discount_bps AS maxDiscountBps,
       refund_manager_limit_minor AS refundManagerLimitMinor,
       tax_on_discounted_base AS taxOnDiscountedBase,
       allow_negative_stock AS allowNegativeStock,
       receipt_paper AS receiptPaper,
       auto_print_receipt AS autoPrintReceipt,
       receipt_footer AS receiptFooter,
       tax_number AS taxNumber,
       receipt_company_name AS receiptCompanyName,
       receipt_address AS receiptAddress,
       receipt_phone AS receiptPhone,
       receipt_email AS receiptEmail,
       receipt_logo_url AS receiptLogoUrl
     FROM pos_settings WHERE tenant_id = ?`
  ).bind(tenantId).first<SettingsRow>();
  const current = settingsView(before);

  const maxDiscountBps = body.maxDiscountBps === undefined
    ? current.maxDiscountBps
    : nonNegativeInteger(body.maxDiscountBps, 'pos_settings_discount_invalid');
  if (maxDiscountBps > 10_000) throw new HttpError(400, 'pos_settings_discount_invalid');
  const refundManagerLimitMinor = body.refundManagerLimitMinor === undefined
    ? current.refundManagerLimitMinor
    : nonNegativeInteger(body.refundManagerLimitMinor, 'pos_settings_refund_limit_invalid');
  const taxOnDiscountedBase = body.taxOnDiscountedBase === undefined
    ? current.taxOnDiscountedBase
    : body.taxOnDiscountedBase === true;
  const allowNegativeStock = body.allowNegativeStock === undefined
    ? current.allowNegativeStock
    : body.allowNegativeStock === true;
  const receiptPaper = body.receiptPaper === undefined
    ? current.receiptPaper
    : body.receiptPaper;
  if (!['58mm', '80mm', 'a4'].includes(String(receiptPaper))) {
    throw new HttpError(400, 'pos_settings_paper_invalid');
  }
  const autoPrintReceipt = body.autoPrintReceipt === undefined
    ? current.autoPrintReceipt
    : body.autoPrintReceipt;
  if (typeof autoPrintReceipt !== 'boolean') {
    throw new HttpError(400, 'pos_settings_auto_print_invalid');
  }
  const receiptFooter = body.receiptFooter === undefined
    ? current.receiptFooter
    : String(body.receiptFooter).trim().slice(0, 240);
  const taxNumber = body.taxNumber === undefined
    ? current.taxNumber
    : String(body.taxNumber).trim().slice(0, 40);
  if (taxNumber && !/^[0-9A-Za-z-]{3,40}$/.test(taxNumber)) {
    throw new HttpError(400, 'pos_settings_tax_number_invalid');
  }
  const receiptText = (key: string, currentValue: string, maxLength: number): string => {
    if (body[key] === undefined) return currentValue;
    if (typeof body[key] !== 'string' || body[key].length > maxLength) {
      throw new HttpError(400, 'pos_settings_receipt_details_invalid');
    }
    return body[key].trim();
  };
  const receiptCompanyName = receiptText('receiptCompanyName', current.receiptCompanyName, 120);
  const receiptAddress = receiptText('receiptAddress', current.receiptAddress, 240);
  const receiptPhone = receiptText('receiptPhone', current.receiptPhone, 40);
  const receiptEmail = receiptText('receiptEmail', current.receiptEmail, 254);
  if (receiptEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptEmail)) {
    throw new HttpError(400, 'pos_settings_receipt_details_invalid');
  }
  const receiptLogoUrl = receiptText('receiptLogoUrl', current.receiptLogoUrl, 400_000);
  if (receiptLogoUrl && !isSafeItemImageUrl(receiptLogoUrl)) {
    throw new HttpError(400, 'pos_settings_receipt_logo_invalid');
  }

  const after = {
    maxDiscountBps, refundManagerLimitMinor, taxOnDiscountedBase,
    allowNegativeStock, receiptPaper, autoPrintReceipt, receiptFooter, taxNumber,
    receiptCompanyName, receiptAddress, receiptPhone, receiptEmail, receiptLogoUrl
  };
  const changedFields = (Object.keys(after) as Array<keyof typeof after>)
    .filter(key => current[key] !== after[key]);
  const at = new Date().toISOString();
  await db.prepare(
    `UPDATE pos_settings SET
       max_discount_bps = ?, refund_manager_limit_minor = ?, tax_on_discounted_base = ?,
       allow_negative_stock = ?, receipt_paper = ?, receipt_footer = ?, tax_number = ?,
       auto_print_receipt = ?,
       receipt_company_name = ?, receipt_address = ?, receipt_phone = ?, receipt_email = ?,
       receipt_logo_url = ?,
       last_change_json = ?
     WHERE tenant_id = ?`
  ).bind(
    after.maxDiscountBps, after.refundManagerLimitMinor, after.taxOnDiscountedBase ? 1 : 0,
    after.allowNegativeStock ? 1 : 0, after.receiptPaper, after.receiptFooter, after.taxNumber,
    after.autoPrintReceipt ? 1 : 0,
    after.receiptCompanyName, after.receiptAddress, after.receiptPhone, after.receiptEmail,
    after.receiptLogoUrl,
    JSON.stringify({ at, byId: user.id, by: user.name }), tenantId
  ).run();
  console.info('pos.audit', JSON.stringify({
    tenantId, branchId, actorId: user.id, action: 'settings.updated',
    entityType: 'pos_settings', entityId: tenantId, changedFields
  }));
  return json({
    success: true,
    // Same shape as GET so the screen can show the audit line without a reload.
    settings: { ...after, lastChange: { at, byId: user.id, by: user.name } }
  });
}

const CATALOG_CACHE_SECONDS = 30;

/** Workers exposes `caches.default`; the DOM lib used by tsc does not declare it. */
function defaultCache(): Cache | null {
  if (typeof caches === 'undefined') return null;
  return (caches as unknown as { default?: Cache }).default ?? null;
}

async function readCatalog(request: Request, env: PosEnv, url: URL): Promise<Response> {
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const tenantId = url.searchParams.get('tenantId') || '';
  const branchId = url.searchParams.get('branchId') || '';
  const registerSessionId = url.searchParams.get('registerSessionId') || '';
  await requireOpenRegister(requireDatabase(env), user, tenantId, branchId, registerSessionId);
  const mayViewCost = can(user.role, 'pos.cost.view');
  const cache = defaultCache();
  const db = requireDatabase(env);
  const { results: categoryRows } = await db.prepare(
    `SELECT name, color, image_url AS imageUrl, updated_at AS updatedAt
     FROM inventory_categories WHERE tenant_id = ?`
  ).bind(tenantId).all<{ name: string; color: string; imageUrl: string | null; updatedAt: string }>();
  const categoryMap = new Map(categoryRows.map(category => [category.name.trim().toLowerCase(), category]));
  const categoryVersion = await sha256(JSON.stringify(categoryRows));
  const cacheKey = new Request(
    `https://catalog-cache.nilelink.internal/${encodeURIComponent(tenantId)}/${mayViewCost ? 'cost' : 'public'}/${categoryVersion}`,
    { method: 'GET' }
  );
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  const { results } = await requireDatabase(env).prepare(
    `SELECT id, name, current_stock AS currentStock, data_json AS dataJson
     FROM inventory_items WHERE tenant_id = ? ORDER BY name COLLATE NOCASE LIMIT 50000`
  ).bind(tenantId).all<InventoryRow>();
  const items = results.map(row => {
    let data: Record<string, unknown>;
    try { data = JSON.parse(row.dataJson) as Record<string, unknown>; }
    catch { return null; }
    if (data.archived === true) return null;
    const publicItem: Record<string, unknown> = {
      id: row.id,
      name: row.name,
      category: data.category,
      unit: data.unit,
      currentStock: row.currentStock,
      ...(typeof data.nameEn === 'string' ? { nameEn: data.nameEn } : {}),
      ...(typeof data.nameAr === 'string' ? { nameAr: data.nameAr } : {}),
      ...(typeof data.brand === 'string' ? { brand: data.brand } : {}),
      ...(isSafeItemImageUrl(data.imageUrl) ? { imageUrl: data.imageUrl } : {}),
      sku: data.sku,
      barcode: data.barcode,
      barcodes: data.barcodes,
      sellPriceMinor: Number.isSafeInteger(data.sellPriceMinor) ? data.sellPriceMinor : null,
      taxRateBps: Number.isSafeInteger(data.taxRateBps) ? data.taxRateBps : 0,
      taxInclusive: data.taxInclusive === true
    };
    const category = typeof data.category === 'string'
      ? categoryMap.get(data.category.trim().toLowerCase())
      : undefined;
    if (category) {
      publicItem.categoryColor = category.color;
      if (isSafeItemImageUrl(category.imageUrl)) publicItem.categoryImageUrl = category.imageUrl;
    }
    if (mayViewCost) publicItem.costMinor = Number.isSafeInteger(data.costMinor) ? data.costMinor : null;
    return publicItem;
  }).filter((item): item is Record<string, unknown> => item !== null);
  const response = json({ success: true, items }, 200, {
    'Cache-Control': `public, max-age=${CATALOG_CACHE_SECONDS}`
  });
  if (cache) await cache.put(cacheKey, response.clone());
  return response;
}

interface SalesHistoryActor extends DashboardActor {}

interface SalesHistoryQuery {
  tenantId: string;
  branchId: string;
  from: string;
  to: string;
  cashierId: string | null;
  registerId: string | null;
  paymentMethod: string | null;
  refunded: boolean;
  voided: boolean;
  search: string;
  page: number;
  pageSize: number;
}

interface SalesHistoryRow {
  id: string;
  receiptNo: string;
  createdAt: string;
  customer: string | null;
  cashierId: string;
  cashierName: string | null;
  registerId: string;
  registerName: string | null;
  itemCount: number;
  totalMinor: number;
  currency: string;
  refundedMinor: number;
  voided: number;
  paymentMethods: string | null;
}

const SALES_HISTORY_MANAGER_ROLES = ['owner', 'admin', 'manager', 'platform_admin'];

function isSalesHistoryManager(role: string): boolean {
  return SALES_HISTORY_MANAGER_ROLES.includes(role);
}

function historyBoolean(value: string | null): boolean {
  return value === '1' || value === 'true';
}

function historyInteger(value: string | null, fallback: number, min: number, max: number, code: string): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new HttpError(400, code);
  return parsed;
}

async function salesHistoryContext(
  request: Request,
  env: PosEnv,
  db: D1Database,
  url: URL
): Promise<{ actor: SalesHistoryActor; tenantId: string; branchId: string; usedPosToken: boolean }> {
  const usedPosToken = (request.headers.get('authorization') || '').startsWith('Bearer ');
  const actor = await dashboardActor(request, env, db, url);
  const tenantId = usedPosToken
    ? (url.searchParams.get('tenantId') || actor.tenantId || '')
    : boundedText(url.searchParams.get('tenantId'), 8, 64, 'pos_tenant_required');
  const branchId = usedPosToken
    ? (url.searchParams.get('branchId') || actor.branchId || '')
    : boundedText(url.searchParams.get('branchId'), 8, 64, 'pos_branch_required');
  if (actor.role !== 'platform_admin' && actor.tenantId !== tenantId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (usedPosToken && actor.branchId !== branchId) throw new HttpError(403, 'pos_branch_forbidden');
  if (actor.employeeBranchId && actor.employeeBranchId !== branchId &&
      !['owner', 'admin', 'platform_admin'].includes(actor.role)) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  const tenant = await db.prepare(
    `SELECT b.active, t.business_type AS businessType, t.status, t.paid_until AS paidUntil
       FROM pos_branches b JOIN tenants t ON t.id = b.tenant_id
      WHERE b.tenant_id = ? AND b.id = ?`
  ).bind(tenantId, branchId).first<{
    active: number; businessType: string; status: string; paidUntil: string | null;
  }>();
  if (!tenant || Number(tenant.active) !== 1 || !['ACTIVE', 'TRIAL'].includes(tenant.status) ||
      (tenant.paidUntil !== null && tenant.paidUntil < new Date().toISOString().slice(0, 10))) {
    throw new HttpError(404, 'pos_branch_not_found');
  }
  if (tenant.businessType !== 'supermarket') throw new HttpError(403, 'pos_sales_history_not_supported');
  return { actor, tenantId, branchId, usedPosToken };
}

function salesHistoryQuery(url: URL, actor: SalesHistoryActor, tenantId: string, branchId: string): SalesHistoryQuery {
  const from = parseDashboardDate(url.searchParams.get('from') || '1970-01-01');
  const to = parseDashboardDate(url.searchParams.get('to') || '2999-12-31');
  if (from > to) throw new HttpError(400, 'pos_sales_history_date_range_invalid');
  const requestedCashier = url.searchParams.get('cashierId');
  let cashierId: string | null = null;
  if (isSalesHistoryManager(actor.role)) {
    if (requestedCashier) cashierId = boundedText(requestedCashier, 1, 64, 'pos_sales_history_cashier_invalid');
  } else {
    if (requestedCashier && requestedCashier !== actor.id) throw new HttpError(403, 'pos_sales_history_forbidden');
    cashierId = actor.id;
  }
  const registerId = url.searchParams.get('registerId');
  const paymentMethod = url.searchParams.get('paymentMethod');
  if (paymentMethod && !['cash', 'card', 'other', 'store_credit'].includes(paymentMethod)) {
    throw new HttpError(400, 'pos_sales_history_payment_invalid');
  }
  const search = url.searchParams.get('search')?.trim() || '';
  if (search.length > 120) throw new HttpError(400, 'pos_sales_history_search_invalid');
  return {
    tenantId, branchId, from, to, cashierId,
    registerId: registerId ? boundedText(registerId, 1, 64, 'pos_sales_history_register_invalid') : null,
    paymentMethod,
    refunded: historyBoolean(url.searchParams.get('refunded')),
    voided: historyBoolean(url.searchParams.get('voided')),
    search,
    page: historyInteger(url.searchParams.get('page'), 1, 1, 100_000, 'pos_sales_history_page_invalid'),
    pageSize: historyInteger(url.searchParams.get('pageSize'), 25, 1, 100, 'pos_sales_history_page_size_invalid')
  };
}

function salesHistoryWhere(query: SalesHistoryQuery): { sql: string; args: Array<string | number> } {
  const predicates = [
    's.tenant_id = ?', 's.branch_id = ?',
    's.created_at >= ?', 's.created_at < ?'
  ];
  const args: Array<string | number> = [
    query.tenantId, query.branchId,
    `${query.from}T00:00:00.000Z`, `${nextDashboardDate(query.to)}T00:00:00.000Z`
  ];
  if (query.cashierId) {
    predicates.push('s.cashier_id = ?');
    args.push(query.cashierId);
  }
  if (query.registerId) {
    predicates.push('rs.register_id = ?');
    args.push(query.registerId);
  }
  if (query.paymentMethod) {
    predicates.push(`EXISTS (
      SELECT 1 FROM pos_payments_read p
       WHERE p.tenant_id = s.tenant_id AND p.sale_id = s.id AND p.method = ?)`);
    args.push(query.paymentMethod);
  }
  if (query.refunded) {
    predicates.push(`EXISTS (
      SELECT 1 FROM pos_refunds r
       WHERE r.tenant_id = s.tenant_id AND r.sale_id = s.id AND r.status = 'posted')`);
  }
  if (query.voided) {
    predicates.push(`EXISTS (
      SELECT 1 FROM pos_audit_log_read a
       WHERE a.tenant_id = s.tenant_id AND a.entity_type = 'sale'
         AND a.entity_id = s.id AND a.action = 'sale.line_voided')`);
  }
  if (query.search) {
    const escaped = query.search.replace(/[\\%_]/g, '\\$&');
    const like = `%${escaped}%`;
    predicates.push(`(
      s.client_sale_id LIKE ? ESCAPE '\\'
      OR COALESCE(s.customer, '') LIKE ? ESCAPE '\\'
      OR EXISTS (
        SELECT 1 FROM pos_sale_items_read si
        LEFT JOIN inventory_items i ON i.tenant_id = si.tenant_id AND i.id = si.item_id
         WHERE si.tenant_id = s.tenant_id AND si.sale_id = s.id
           AND COALESCE(si.barcode, si.sku, json_extract(i.data_json, '$.barcode'), '') LIKE ? ESCAPE '\\'
      )
    )`);
    args.push(like, like, like);
  }
  return { sql: predicates.join(' AND '), args };
}

const SALES_HISTORY_FROM = `FROM pos_sales s
  JOIN pos_register_sessions rs ON rs.tenant_id = s.tenant_id AND rs.id = s.register_session_id
  LEFT JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
  LEFT JOIN pos_registers rg ON rg.tenant_id = rs.tenant_id AND rg.id = rs.register_id`;

async function loadSalesHistoryRows(
  db: D1Database,
  query: SalesHistoryQuery,
  limit: number,
  offset = 0
): Promise<{ rows: SalesHistoryRow[]; total: number; totalMinor: number }> {
  const where = salesHistoryWhere(query);
  const summary = await db.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(s.total_minor), 0) AS totalMinor ${SALES_HISTORY_FROM}
      WHERE ${where.sql}`
  ).bind(...where.args).first<{ total: number; totalMinor: number }>();
  const result = await db.prepare(
    `SELECT s.id, s.client_sale_id AS receiptNo, s.created_at AS createdAt, s.customer,
        s.cashier_id AS cashierId, u.name AS cashierName, rs.register_id AS registerId,
        rg.name AS registerName, s.currency, s.total_minor AS totalMinor,
        (SELECT COUNT(*) FROM pos_sale_items_read si
          WHERE si.tenant_id = s.tenant_id AND si.sale_id = s.id) AS itemCount,
        COALESCE((SELECT SUM(r.amount_minor) FROM pos_refunds r
          WHERE r.tenant_id = s.tenant_id AND r.sale_id = s.id AND r.status = 'posted'), 0) AS refundedMinor,
        CASE WHEN EXISTS (
          SELECT 1 FROM pos_audit_log_read a
           WHERE a.tenant_id = s.tenant_id AND a.entity_type = 'sale'
             AND a.entity_id = s.id AND a.action = 'sale.line_voided'
        ) THEN 1 ELSE 0 END AS voided,
        (SELECT GROUP_CONCAT(DISTINCT p.method) FROM pos_payments_read p
          WHERE p.tenant_id = s.tenant_id AND p.sale_id = s.id) AS paymentMethods
       ${SALES_HISTORY_FROM}
      WHERE ${where.sql}
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT ? OFFSET ?`
  ).bind(...where.args, limit, offset).all<SalesHistoryRow>();
  return {
    rows: result.results.map(row => ({
      ...row,
      itemCount: Number(row.itemCount),
      totalMinor: Number(row.totalMinor),
      refundedMinor: Number(row.refundedMinor),
      voided: Number(row.voided)
    })),
    total: Number(summary?.total || 0),
    totalMinor: Number(summary?.totalMinor || 0)
  };
}

async function recordHistoryAudit(
  _db: D1Database,
  actor: SalesHistoryActor,
  branchId: string,
  action: string,
  entityId: string,
  after: unknown,
  reason = ''
): Promise<void> {
  console.info('pos.audit', JSON.stringify({
    tenantId: actor.tenantId, branchId, actorId: actor.id, action,
    entityType: 'sale', entityId, reason, after
  }));
}

async function findHistorySale(
  db: D1Database,
  actor: SalesHistoryActor,
  tenantId: string,
  branchId: string,
  saleId: string
): Promise<{ id: string; receiptNo: string; cashierId: string }> {
  const ownOnly = !isSalesHistoryManager(actor.role);
  const sale = await db.prepare(
    `SELECT id, client_sale_id AS receiptNo, cashier_id AS cashierId
       FROM pos_sales
      WHERE tenant_id = ? AND branch_id = ? AND client_sale_id = ?
        AND (? = 0 OR cashier_id = ?)`
  ).bind(tenantId, branchId, saleId, ownOnly ? 1 : 0, actor.id).first<{
    id: string; receiptNo: string; cashierId: string;
  }>();
  if (!sale) throw new HttpError(404, 'pos_sale_not_found');
  return sale;
}

async function loadSalesHistoryDetail(
  db: D1Database,
  actor: SalesHistoryActor,
  tenantId: string,
  branchId: string,
  saleId: string
): Promise<Record<string, unknown>> {
  const sale = await findHistorySale(db, actor, tenantId, branchId, saleId);
  const [header, lines, payments, refund, voids, reprints] = await Promise.all([
    db.prepare(
      `SELECT s.id, s.client_sale_id AS receiptNo, s.created_at AS createdAt, s.customer,
          s.cashier_id AS cashierId, u.name AS cashierName, rs.register_id AS registerId,
          rg.name AS registerName, s.currency, s.subtotal_minor AS subtotalMinor,
          s.tax_minor AS taxMinor, s.discount_minor AS discountMinor, s.total_minor AS totalMinor,
          s.reprint_count AS reprintCount
         FROM pos_sales s
         JOIN pos_register_sessions rs ON rs.tenant_id = s.tenant_id AND rs.id = s.register_session_id
         LEFT JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
         LEFT JOIN pos_registers rg ON rg.tenant_id = rs.tenant_id AND rg.id = rs.register_id
        WHERE s.tenant_id = ? AND s.branch_id = ? AND s.id = ?`
    ).bind(tenantId, branchId, sale.id).first<Record<string, unknown>>(),
    db.prepare(
      `SELECT id, item_id AS itemId, item_name AS itemName, sku, barcode,
          quantity_milli AS quantityMilli, unit_price_minor AS unitPriceMinor,
          tax_rate_bps AS taxRateBps, tax_inclusive AS taxInclusive,
          line_subtotal_minor AS subtotalMinor, line_tax_minor AS taxMinor,
          line_total_minor AS totalMinor
         FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ? ORDER BY sort_key`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT method, amount_minor AS amountMinor, change_minor AS changeMinor, reference
         FROM pos_payments_read WHERE tenant_id = ? AND sale_id = ? ORDER BY created_at, id`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT COALESCE(SUM(amount_minor), 0) AS refundedMinor,
          COALESCE(SUM(tax_minor), 0) AS refundedTaxMinor
         FROM pos_refunds WHERE tenant_id = ? AND sale_id = ? AND status = 'posted'`
    ).bind(tenantId, sale.id).first<{ refundedMinor: number; refundedTaxMinor: number }>(),
    db.prepare(
      `SELECT reason, created_at AS at, after_json AS afterJson, before_json AS beforeJson
         FROM pos_audit_log_read
        WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?
          AND action = 'sale.line_voided' ORDER BY created_at, id`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT COUNT(*) AS count FROM pos_audit_log_read
        WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ? AND action = 'sale.reprint'`
    ).bind(tenantId, sale.id).first<{ count: number }>()
  ]);
  if (!header) throw new HttpError(404, 'pos_sale_not_found');
  const receiptLines = lines.results.map(line => ({
    name: String(line.itemName || ''),
    quantityMilli: Number(line.quantityMilli),
    totalMinor: Number(line.totalMinor),
    taxMinor: Number(line.taxMinor),
    taxRateBps: Number(line.taxRateBps)
  }));
  const receiptPayments = payments.results.map(payment => ({
    method: String(payment.method),
    amountMinor: Number(payment.amountMinor),
    changeMinor: Number(payment.changeMinor)
  }));
  const voidedLines = voids.results.map(entry => {
    let before: Record<string, unknown> = {};
    try { before = JSON.parse(String(entry.beforeJson || '{}')) as Record<string, unknown>; } catch { /* no evidence */ }
    return {
      itemName: String(before.itemName || ''),
      reason: String(entry.reason || ''),
      by: '',
      at: String(entry.at || '')
    };
  });
  return {
    ...header,
    lines: lines.results.map(line => ({ ...line, taxInclusive: Number(line.taxInclusive) === 1 })),
    payments: payments.results,
    refundedMinor: Number(refund?.refundedMinor || 0),
    refundedTaxMinor: Number(refund?.refundedTaxMinor || 0),
    voidedLines,
    reprintCount: Number(header.reprintCount || 0) + Number(reprints?.count || 0),
    receipt: {
      saleId: String(header.receiptNo || ''),
      createdAt: String(header.createdAt || ''),
      currency: String(header.currency || 'USD'),
      lines: receiptLines,
      subtotalMinor: Number(header.subtotalMinor || 0),
      taxMinor: Number(header.taxMinor || 0),
      discountMinor: Number(header.discountMinor || 0),
      totalMinor: Number(header.totalMinor || 0),
      discount: null,
      payments: receiptPayments,
      changeMinor: receiptPayments.reduce((sum, payment) => sum + payment.changeMinor, 0),
      voidedLines
    }
  };
}

async function readSalesHistory(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<Response> {
  const context = await salesHistoryContext(request, env, db, url);
  const query = salesHistoryQuery(url, context.actor, context.tenantId, context.branchId);
  const result = await loadSalesHistoryRows(
    db, query, query.pageSize, (query.page - 1) * query.pageSize
  );
  return json({ success: true, history: {
    rows: result.rows,
    total: result.total,
    totalMinor: result.totalMinor,
    page: query.page,
    pageSize: query.pageSize,
    pages: Math.max(1, Math.ceil(result.total / query.pageSize))
  } });
}

async function readSalesHistoryOptions(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<Response> {
  const context = await salesHistoryContext(request, env, db, url);
  const registers = await db.prepare(
    `SELECT id, name FROM pos_registers
      WHERE tenant_id = ? AND branch_id = ? AND active = 1 ORDER BY name, id`
  ).bind(context.tenantId, context.branchId).all<{ id: string; name: string }>();
  const ownOnly = !isSalesHistoryManager(context.actor.role);
  const cashiers = await db.prepare(
    `SELECT DISTINCT u.id, u.name FROM pos_sales s
       JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.cashier_id
      WHERE s.tenant_id = ? AND s.branch_id = ? AND (? = 0 OR s.cashier_id = ?)
      ORDER BY u.name, u.id`
  ).bind(context.tenantId, context.branchId, ownOnly ? 1 : 0, context.actor.id)
    .all<{ id: string; name: string }>();
  return json({ success: true, options: {
    registers: registers.results, cashiers: cashiers.results
  } });
}

async function readSalesHistoryExport(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<Response> {
  const context = await salesHistoryContext(request, env, db, url);
  if (!isSalesHistoryManager(context.actor.role)) {
    throw new HttpError(403, 'pos_sales_history_export_forbidden');
  }
  const query = salesHistoryQuery(url, context.actor, context.tenantId, context.branchId);
  const result = await loadSalesHistoryRows(db, query, 10_000);
  if (result.total > 10_000) throw new HttpError(400, 'pos_sales_history_export_limit');
  await recordHistoryAudit(db, context.actor, context.branchId, 'sales_history.exported',
    context.tenantId, { count: result.rows.length, totalMinor: result.totalMinor, filters: {
      from: query.from, to: query.to, search: query.search || null, cashierId: query.cashierId,
      registerId: query.registerId, paymentMethod: query.paymentMethod,
      refunded: query.refunded, voided: query.voided
    } }, 'Sales history export');
  return json({ success: true, export: {
    rows: result.rows,
    total: result.total,
    totalMinor: result.totalMinor,
    generatedAt: new Date().toISOString()
  } });
}

async function readSalesHistoryDetail(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<Response> {
  const context = await salesHistoryContext(request, env, db, url);
  const saleId = boundedText(url.searchParams.get('saleId'), 36, 36, 'pos_sale_id_invalid');
  const detail = await loadSalesHistoryDetail(db, context.actor, context.tenantId, context.branchId, saleId);
  return json({ success: true, sale: detail });
}

async function postSalesHistoryReprint(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<Response> {
  requireSameOrigin(request);
  const context = await salesHistoryContext(request, env, db, url);
  const body = await readJson<{ saleId?: unknown; reason?: unknown }>(request, 4_096);
  const saleId = boundedText(body.saleId, 36, 36, 'pos_sale_id_invalid');
  const reason = body.reason === undefined
    ? 'Receipt reprint from sales history'
    : boundedText(body.reason, 3, 240, 'pos_sales_history_reprint_reason_invalid');
  const detail = await loadSalesHistoryDetail(db, context.actor, context.tenantId, context.branchId, saleId);
  const reprintCount = Number(detail.reprintCount || 0) + 1;
  await db.prepare(
    'UPDATE pos_sales SET reprint_count = ? WHERE tenant_id = ? AND id = ?'
  ).bind(reprintCount, context.tenantId, detail.id).run();
  await recordHistoryAudit(db, context.actor, context.branchId, 'sale.reprint', String(detail.id),
    { receiptNo: detail.receiptNo, reprintCount }, reason);
  return json({ success: true, sale: { ...detail, reprintCount } });
}

export async function handlePosRequest(request: Request, env: PosEnv, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith('/api/pos/')) return null;
  const publicReceiptMatch = path.match(/^\/api\/pos\/receipt\/([0-9a-f-]{36})$/i);
  if (publicReceiptMatch && request.method === 'GET') return readPublicReceipt(env, publicReceiptMatch[1]);
  if (path === '/api/pos/pin-session' && request.method === 'POST') return createPinSession(request, env);
  if (path === '/api/pos/catalog' && request.method === 'GET') return readCatalog(request, env, url);
  if (path === '/api/pos/settings' && request.method === 'GET') return readSettings(request, env, url);
  if (path === '/api/pos/settings' && request.method === 'PUT') return updateSettings(request, env);
  if (path === '/api/pos/dashboard' && request.method === 'GET') return readDashboard(request, env, url);
  if (path === '/api/pos/registers' && request.method === 'GET') return listRegisters(request, env, url);
  if (path === '/api/pos/manager-override' && request.method === 'POST') return createManagerOverride(request, env);
  if (path === '/api/pos/registers' && request.method === 'POST') return createRegister(request, env);
  if (path === '/api/pos/sales' && request.method === 'POST') return postSale(request, env);
  const db = requireDatabase(env);
  if (path === '/api/pos/sales/history' && request.method === 'GET') return readSalesHistory(request, env, db, url);
  if (path === '/api/pos/sales/history/options' && request.method === 'GET') return readSalesHistoryOptions(request, env, db, url);
  if (path === '/api/pos/sales/history/export' && request.method === 'GET') return readSalesHistoryExport(request, env, db, url);
  if (path === '/api/pos/sales/history/detail' && request.method === 'GET') return readSalesHistoryDetail(request, env, db, url);
  if (path === '/api/pos/sales/history/reprint' && request.method === 'POST') return postSalesHistoryReprint(request, env, db, url);
  const saleMatch = path.match(/^\/api\/pos\/sales\/([0-9a-f-]{36})$/i);
  if (saleMatch && request.method === 'GET') return readSale(request, env, saleMatch[1]);
  if (path === '/api/pos/refunds' && request.method === 'POST') return postRefund(request, env);
  if (path === '/api/pos/cash-movements' && request.method === 'POST') return postCashMovement(request, env);
  const openMatch = path.match(/^\/api\/pos\/registers\/([^/]+)\/open$/);
  if (openMatch && request.method === 'POST') return openRegister(request, env, decodeURIComponent(openMatch[1]));
  const summaryMatch = path.match(/^\/api\/pos\/register-sessions\/([^/]+)\/summary$/);
  if (summaryMatch && request.method === 'GET') {
    return readRegisterSummary(request, env, url, decodeURIComponent(summaryMatch[1]));
  }
  const closeMatch = path.match(/^\/api\/pos\/register-sessions\/([^/]+)\/close$/);
  if (closeMatch && request.method === 'POST') return closeRegister(request, env, decodeURIComponent(closeMatch[1]));
  throw new HttpError(404, 'pos_route_not_found');
}
interface DashboardActor {
  id: string;
  employeeId: string | null;
  role: string;
  tenantId: string;
  branchId: string;
  employeeBranchId: string | null;
}

interface DashboardTenantRow {
  businessType: string;
  timeZone: string;
}

interface DashboardSalesRow {
  saleCount: number;
  revenueMinor: number;
  taxMinor: number;
  voidCount: number;
  voidTotalMinor: number;
}

interface DashboardRefundRow {
  refundCount: number;
  refundTotalMinor: number;
  refundedTaxMinor: number;
  pendingReviewCount: number;
}

interface DashboardCashMovementRow {
  cashInTodayMinor: number;
  cashOutTodayMinor: number;
}

interface DashboardInventoryRow {
  itemId: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  stock: number;
  minLevel: number | null;
  expiryDate: string | null;
}

interface DashboardStockRow {
  lowStockItems: number;
  expiringSoonItems: number;
}

interface DashboardSellerRow {
  itemId: string;
  name: string;
  quantityMilli: number;
  totalMinor: number;
}

interface DashboardHourRow {
  hour: number;
  saleCount: number;
  totalMinor: number;
}

interface DashboardHourSourceRow {
  hour: number;
  saleCount: number;
  totalMinor: number;
}

interface DashboardRegisterRow {
  registerId: string;
  registerName: string;
  openedBy: string;
  openedAt: string;
}

interface DashboardCashierRow {
  cashierId: string;
  cashierName: string;
  saleCount: number;
  totalMinor: number;
}

interface DashboardCashierOwnRow {
  mySaleCount: number;
  mySaleTotalMinor: number;
}

const DASHBOARD_TENANT_ROLES = ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'];

function zonedCalendarDate(value: Date | number, timeZone: string): string {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format();
  } catch {
    zone = 'UTC';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function parseDashboardDate(value: string | null, timeZone = 'UTC'): string {
  if (value === null) return zonedCalendarDate(new Date(), timeZone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, 'pos_dashboard_date_invalid');
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw new HttpError(400, 'pos_dashboard_date_invalid');
  }
  return value;
}

function offsetDashboardDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function previousDashboardDate(date: string): string {
  return offsetDashboardDate(date, -1);
}

function nextDashboardDate(date: string): string {
  return offsetDashboardDate(date, 1);
}

function zonedOffsetSeconds(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(instantMs));
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    part('year'), part('month') - 1, part('day'),
    part('hour'), part('minute'), part('second')
  );
  return Math.round((asUtc - instantMs) / 1000);
}

function zonedDayStartMs(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00.000Z`);
  let candidate = utcMidnight;
  // Iterate because zones that transition at midnight need more than one pass.
  for (let pass = 0; pass < 4; pass += 1) {
    candidate = utcMidnight - zonedOffsetSeconds(candidate, timeZone) * 1000;
  }
  return candidate;
}

function safeTimeZone(timeZone: string | null | undefined): string {
  const zone = timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format();
    return zone;
  } catch {
    return 'UTC';
  }
}

/** Tenant-local calendar day and hour used by the bounded dashboard summaries. */
function zonedSaleDay(iso: string, timeZone: string | null | undefined): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    hour: Number(part('hour')) % 24
  };
}

function dashboardDayRange(date: string, timeZone: string): { start: string; end: string; timeZone: string } {
  const zone = safeTimeZone(timeZone);
  const startMs = zonedDayStartMs(date, zone);
  const endMs = zonedDayStartMs(nextDashboardDate(date), zone);
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    timeZone: zone
  };
}

async function dashboardActor(request: Request, env: PosEnv, db: D1Database, url: URL): Promise<DashboardActor> {
  const authorization = request.headers.get('authorization') || '';
  if (authorization.startsWith('Bearer ')) {
    const user = await requirePosUser(request, env);
    if (!can(user.role, 'pos.sale') || !user.tenantId) {
      throw new HttpError(403, 'pos_action_not_allowed');
    }
    return {
      id: user.id,
      employeeId: user.employeeId,
      role: user.role,
      tenantId: user.tenantId,
      branchId: user.branchId,
      employeeBranchId: user.employeeBranchId
    };
  }

  // Back-office dashboards use the normal signed session; POS terminals use the
  // short-lived PIN token above. Super Admin keeps its existing cross-tenant rule.
  const user = await requireSession(request, env);
  const tenantId = boundedText(url.searchParams.get('tenantId'), 8, 64, 'pos_tenant_required');
  const branchId = boundedText(url.searchParams.get('branchId'), 8, 64, 'pos_branch_required');
  if (user.role !== 'platform_admin' && user.tenantId !== tenantId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (user.role !== 'platform_admin' && !DASHBOARD_TENANT_ROLES.includes(user.role)) {
    throw new HttpError(403, 'pos_action_not_allowed');
  }
  let employeeId: string | null = null;
  let employeeBranchId: string | null = null;
  const employee = await db.prepare(
    'SELECT id AS employeeId, branch_id AS branchId FROM employees WHERE tenant_id = ? AND user_id = ? AND active = 1'
  ).bind(tenantId, user.id).first<{ employeeId: string; branchId: string }>();
  if (['manager', 'teamlead', 'cashier', 'staff'].includes(user.role)) {
    if (!employee || employee.branchId !== branchId) throw new HttpError(403, 'pos_branch_forbidden');
    employeeBranchId = employee.branchId;
  }
  employeeId = employee?.employeeId ?? null;
  return { id: user.id, employeeId, role: user.role, tenantId, branchId, employeeBranchId };
}

async function dashboardScope(
  db: D1Database,
  actor: DashboardActor,
  tenantId: string,
  branchId: string,
  usedPosToken: boolean
): Promise<DashboardTenantRow> {
  if (!tenantId || !branchId || actor.tenantId !== tenantId) throw new HttpError(403, 'pos_branch_forbidden');
  if (usedPosToken && (actor.branchId !== branchId || (actor.employeeBranchId && actor.employeeBranchId !== branchId && !['owner', 'admin'].includes(actor.role)))) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (!usedPosToken && actor.employeeBranchId && actor.employeeBranchId !== branchId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  const row = await db.prepare(
    `SELECT b.active, t.business_type AS businessType, t.timezone AS timeZone, t.status
       FROM pos_branches b JOIN tenants t ON t.id = b.tenant_id
      WHERE b.tenant_id = ? AND b.id = ?`
  ).bind(tenantId, branchId).first<DashboardTenantRow & { active: number; status: string }>();
  if (!row || Number(row.active) !== 1 || row.status === 'SUSPENDED') {
    throw new HttpError(404, 'pos_branch_not_found');
  }
  if (row.businessType !== 'supermarket') throw new HttpError(403, 'pos_dashboard_not_supported');
  return { businessType: row.businessType, timeZone: row.timeZone || 'UTC' };
}

function integerOrZero(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

async function readDashboard(request: Request, env: PosEnv, url: URL): Promise<Response> {
  const db = requireDatabase(env);
  const usedPosToken = (request.headers.get('authorization') || '').startsWith('Bearer ');
  const actor = await dashboardActor(request, env, db, url);
  const tenantId = usedPosToken
    ? (url.searchParams.get('tenantId') || actor.tenantId)
    : boundedText(url.searchParams.get('tenantId'), 8, 64, 'pos_tenant_required');
  const branchId = usedPosToken
    ? (url.searchParams.get('branchId') || actor.branchId)
    : boundedText(url.searchParams.get('branchId'), 8, 64, 'pos_branch_required');
  const tenant = await dashboardScope(db, actor, tenantId, branchId, usedPosToken);
  const date = parseDashboardDate(url.searchParams.get('date'), tenant.timeZone);
  const today = dashboardDayRange(date, tenant.timeZone);
  const yesterday = dashboardDayRange(previousDashboardDate(date), tenant.timeZone);
  const generatedAt = new Date().toISOString();
  const dashboardCache = defaultCache();
  const dashboardCacheKey = isTillDashboardRole(actor.role) || !dashboardCache
    ? null
    : new Request(
      `https://dashboard-cache.nilelink.internal/${encodeURIComponent(tenantId)}/${encodeURIComponent(branchId)}/${encodeURIComponent(date)}/${encodeURIComponent(actor.role)}`,
      { method: 'GET' }
    );
  if (dashboardCacheKey && dashboardCache) {
    const hit = await dashboardCache.match(dashboardCacheKey);
    if (hit) return hit;
  }
  const cacheDashboard = (response: Response): Response => {
    if (dashboardCacheKey && dashboardCache) {
      void dashboardCache.put(dashboardCacheKey, response.clone());
    }
    return response;
  };

  if (isTillDashboardRole(actor.role)) {
    // Cashiers only see their own sales recorded in the current staff shift.
    // An open till is never a substitute for a clocked-in shift, and no revenue,
    // cost, profit or other staff data leaves the server.
    const own = await db.prepare(
      `WITH current_shift AS (
         SELECT id FROM time_entries
          WHERE tenant_id = ? AND employee_id = ? AND clock_out IS NULL
            AND (branch_id IS NULL OR branch_id = ?)
          ORDER BY clock_in DESC LIMIT 1
       )
       SELECT COALESCE(SUM(cs.sale_count), 0) AS mySaleCount,
              COALESCE(SUM(cs.total_minor), 0) AS mySaleTotalMinor
         FROM pos_sales_cashier_summary cs
        WHERE cs.tenant_id = ? AND cs.branch_id = ? AND cs.day = ? AND cs.cashier_id = ?
          AND EXISTS (SELECT 1 FROM current_shift ch WHERE ch.id = cs.shift_id)`
    ).bind(tenantId, actor.employeeId, branchId, tenantId, branchId, date, actor.id)
      .first<DashboardCashierOwnRow>();
    return json({ success: true, dashboard: {
      kind: 'cashier',
      date,
      timeZone: today.timeZone,
      generatedAt,
      mySaleCount: integerOrZero(own?.mySaleCount),
      mySaleTotalMinor: integerOrZero(own?.mySaleTotalMinor)
    } });
  }

  const salesQuery = db.prepare(
    `SELECT COALESCE(sale_count, 0) AS saleCount,
            COALESCE(revenue_minor, 0) AS revenueMinor,
            COALESCE(tax_minor, 0) AS taxMinor,
            COALESCE(void_count, 0) AS voidCount,
            COALESCE(void_total_minor, 0) AS voidTotalMinor
       FROM pos_sales_day_summary
      WHERE tenant_id = ? AND branch_id = ? AND day = ?`
  );
  const refundQuery = db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'posted' THEN 1 ELSE 0 END), 0) AS refundCount,
       COALESCE(SUM(CASE WHEN status = 'posted' THEN amount_minor ELSE 0 END), 0) AS refundTotalMinor,
       COALESCE(SUM(CASE WHEN status = 'posted' THEN tax_minor ELSE 0 END), 0) AS refundedTaxMinor,
       COALESCE(SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END), 0) AS pendingReviewCount
     FROM pos_refunds
    WHERE tenant_id = ? AND branch_id = ? AND created_at >= ? AND created_at < ?`
  );
  const sellerWindowDay = offsetDashboardDate(date, -6);
  const previousDay = previousDashboardDate(date);
  const expiryLimit = offsetDashboardDate(date, 7);
  const [sales, previousSales, refunds, previousRefunds, stock, lowStockAlerts, expiringSoonAlerts, cash, hours, topSellers, slowSellers, openRegisters] = await Promise.all([
    salesQuery.bind(tenantId, branchId, date).first<DashboardSalesRow>(),
    salesQuery.bind(tenantId, branchId, previousDay).first<DashboardSalesRow>(),
    refundQuery.bind(tenantId, branchId, today.start, today.end).first<DashboardRefundRow>(),
    refundQuery.bind(tenantId, branchId, yesterday.start, yesterday.end).first<DashboardRefundRow>(),
    db.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN current_stock <= COALESCE(CAST(json_extract(data_json, '$.minLevel') AS REAL), 0) THEN 1 ELSE 0 END), 0) AS lowStockItems,
         COALESCE(SUM(CASE WHEN json_extract(data_json, '$.expiryDate') IS NOT NULL
           AND date(json_extract(data_json, '$.expiryDate')) BETWEEN date(?) AND date(?) THEN 1 ELSE 0 END), 0) AS expiringSoonItems
       FROM inventory_items
      WHERE tenant_id = ? AND COALESCE(CAST(json_extract(data_json, '$.archived') AS INTEGER), 0) = 0`
    ).bind(date, expiryLimit, tenantId).first<DashboardStockRow>(),
    db.prepare(
      `SELECT ii.id AS itemId, ii.name,
              json_extract(ii.data_json, '$.sku') AS sku,
              json_extract(ii.data_json, '$.barcode') AS barcode,
              ii.current_stock AS stock,
              CAST(json_extract(ii.data_json, '$.minLevel') AS REAL) AS minLevel,
              NULL AS expiryDate
         FROM inventory_items ii
        WHERE ii.tenant_id = ? AND COALESCE(CAST(json_extract(ii.data_json, '$.archived') AS INTEGER), 0) = 0
          AND ii.current_stock <= COALESCE(CAST(json_extract(ii.data_json, '$.minLevel') AS REAL), 0)
        ORDER BY ii.current_stock ASC, ii.name ASC
        LIMIT 20`
    ).bind(tenantId).all<DashboardInventoryRow>(),
    db.prepare(
      `SELECT ii.id AS itemId, ii.name,
              json_extract(ii.data_json, '$.sku') AS sku,
              json_extract(ii.data_json, '$.barcode') AS barcode,
              ii.current_stock AS stock,
              CAST(json_extract(ii.data_json, '$.minLevel') AS REAL) AS minLevel,
              date(json_extract(ii.data_json, '$.expiryDate')) AS expiryDate
         FROM inventory_items ii
        WHERE ii.tenant_id = ? AND COALESCE(CAST(json_extract(ii.data_json, '$.archived') AS INTEGER), 0) = 0
          AND json_extract(ii.data_json, '$.expiryDate') IS NOT NULL
          AND date(json_extract(ii.data_json, '$.expiryDate')) BETWEEN date(?) AND date(?)
        ORDER BY expiryDate ASC, ii.name ASC
        LIMIT 20`
    ).bind(tenantId, date, expiryLimit).all<DashboardInventoryRow>(),
    db.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN movement_type = 'pay_in' THEN amount_minor ELSE 0 END), 0) AS cashInTodayMinor,
         COALESCE(SUM(CASE WHEN movement_type = 'pay_out' THEN amount_minor ELSE 0 END), 0) AS cashOutTodayMinor
       FROM pos_cash_movements
      WHERE tenant_id = ? AND branch_id = ? AND created_at >= ? AND created_at < ?`
    ).bind(tenantId, branchId, today.start, today.end).first<DashboardCashMovementRow>(),
    db.prepare(
      `SELECT hour, sale_count AS saleCount, total_minor AS totalMinor
         FROM pos_sales_hour_summary
        WHERE tenant_id = ? AND branch_id = ? AND day = ?`
    ).bind(tenantId, branchId, date).all<DashboardHourSourceRow>(),
    db.prepare(
      `SELECT item_id AS itemId, MAX(item_name) AS name,
              SUM(quantity_milli) AS quantityMilli,
              COALESCE(SUM(total_minor), 0) AS totalMinor
         FROM pos_sales_item_summary
        WHERE tenant_id = ? AND branch_id = ? AND day >= ? AND day <= ?
        GROUP BY item_id
        ORDER BY quantityMilli DESC, name ASC
        LIMIT 5`
    ).bind(tenantId, branchId, sellerWindowDay, date).all<DashboardSellerRow>(),
    db.prepare(
      `SELECT ii.id AS itemId, ii.name AS name,
              COALESCE(SUM(si.quantity_milli), 0) AS quantityMilli,
              COALESCE(SUM(si.total_minor), 0) AS totalMinor
         FROM inventory_items ii
         LEFT JOIN pos_sales_item_summary si ON si.tenant_id = ii.tenant_id AND si.item_id = ii.id
          AND si.branch_id = ? AND si.day >= ? AND si.day <= ?
        WHERE ii.tenant_id = ? AND COALESCE(CAST(json_extract(ii.data_json, '$.archived') AS INTEGER), 0) = 0
        GROUP BY ii.id, ii.name
        ORDER BY quantityMilli ASC, name ASC
        LIMIT 5`
    ).bind(branchId, sellerWindowDay, date, tenantId).all<DashboardSellerRow>(),
    db.prepare(
      `SELECT r.id AS registerId, r.name AS registerName, u.name AS openedBy, s.opened_at AS openedAt
         FROM pos_register_sessions s
         JOIN pos_registers r ON r.tenant_id = s.tenant_id AND r.id = s.register_id
         JOIN users u ON u.id = s.opened_by
        WHERE s.tenant_id = ? AND s.branch_id = ? AND s.closed_at IS NULL
        ORDER BY s.opened_at DESC
        LIMIT 20`
    ).bind(tenantId, branchId).all<DashboardRegisterRow>()
  ]);

  const saleCount = integerOrZero(sales?.saleCount);
  const revenueTodayMinor = integerOrZero(sales?.revenueMinor);
  const refundTotalTodayMinor = integerOrZero(refunds?.refundTotalMinor);
  const netRevenueTodayMinor = revenueTodayMinor - refundTotalTodayMinor;
  const netRevenueYesterdayMinor = integerOrZero(previousSales?.revenueMinor) - integerOrZero(previousRefunds?.refundTotalMinor);
  const refundedTaxTodayMinor = integerOrZero(refunds?.refundedTaxMinor);
  const netTaxTodayMinor = integerOrZero(sales?.taxMinor) - refundedTaxTodayMinor;
  const cashInTodayMinor = integerOrZero(cash?.cashInTodayMinor);
  const cashOutTodayMinor = integerOrZero(cash?.cashOutTodayMinor);
  const byHour = new Map<number, DashboardHourRow>();
  for (const row of hours.results ?? []) {
    const hour = Number(row.hour) % 24;
    const bucket = byHour.get(hour) ?? { hour, saleCount: 0, totalMinor: 0 };
    bucket.saleCount += integerOrZero(row.saleCount);
    bucket.totalMinor += integerOrZero(row.totalMinor);
    byHour.set(hour, bucket);
  }
  const salesByHour = Array.from({ length: 24 }, (_, hour) => {
    const row = byHour.get(hour);
    return { hour, saleCount: integerOrZero(row?.saleCount), totalMinor: integerOrZero(row?.totalMinor) };
  });

  const operational: PosDashboardOperational = {
    kind: can(actor.role, 'pos.cash.manage') ? 'manager' : 'operational',
    date,
    timeZone: today.timeZone,
    generatedAt,
    revenueTodayMinor: netRevenueTodayMinor,
    revenueYesterdayMinor: netRevenueYesterdayMinor,
    transactionCountToday: saleCount,
    averageBasketMinor: saleCount > 0 ? Math.round(netRevenueTodayMinor / saleCount) : 0,
    taxCollectedTodayMinor: netTaxTodayMinor,
    refundCountToday: integerOrZero(refunds?.refundCount),
    refundTotalTodayMinor,
    voidCountToday: integerOrZero(sales?.voidCount),
    voidTotalTodayMinor: integerOrZero(sales?.voidTotalMinor),
    cashInTodayMinor,
    cashOutTodayMinor,
    lowStockItems: integerOrZero(stock?.lowStockItems),
    lowStockAlerts: lowStockAlerts.results ?? [],
    expiringSoonAlerts: expiringSoonAlerts.results ?? [],
    sellerWindowDays: 7,
    openRegisters: openRegisters.results ?? [],
    topSellers: topSellers.results ?? [],
    slowSellers: slowSellers.results ?? [],
    salesByHour
  };
  const expiringSoonItems = integerOrZero(stock?.expiringSoonItems);
  if (expiringSoonItems > 0) operational.expiringSoonItems = expiringSoonItems;
  const pendingReviewCount = integerOrZero(refunds?.pendingReviewCount);
  if (pendingReviewCount > 0) operational.pendingReviewCount = pendingReviewCount;

  if (operational.kind !== 'manager') return cacheDashboard(json({ success: true, dashboard: operational }));

  // Manager cashier performance follows the same clocked-in shift boundary as
  // the cashier payload; a sale from a closed shift is not current performance.
  const cashiers = await db.prepare(
    `SELECT cs.cashier_id AS cashierId, MAX(u.name) AS cashierName,
            SUM(cs.sale_count) AS saleCount, COALESCE(SUM(cs.total_minor), 0) AS totalMinor
       FROM pos_sales_cashier_summary cs
       JOIN time_entries te ON te.tenant_id = cs.tenant_id AND te.id = cs.shift_id
        AND te.clock_out IS NULL AND (te.branch_id IS NULL OR te.branch_id = ?)
       JOIN employees e ON e.tenant_id = te.tenant_id AND e.id = te.employee_id
       JOIN users u ON u.id = cs.cashier_id AND u.tenant_id = cs.tenant_id AND u.id = e.user_id
      WHERE cs.tenant_id = ? AND cs.branch_id = ? AND cs.day = ?
      GROUP BY cs.cashier_id
      ORDER BY totalMinor DESC, cashierName ASC
      LIMIT 5`
  ).bind(branchId, tenantId, branchId, date).all<DashboardCashierRow>();
  return cacheDashboard(json({ success: true, dashboard: {
    ...operational,
    cashierPerformance: cashiers.results ?? []
  } }));
}
