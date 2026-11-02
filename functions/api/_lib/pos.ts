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
  sha256
} from './security';
import { can, Permission } from '../../../shared/permissions';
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
  const row = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
       e.id AS employeeId, e.branch_id AS employeeBranchId
     FROM pos_pin_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN employees e ON e.id = s.employee_id AND e.user_id = u.id AND e.tenant_id = s.tenant_id
     WHERE s.token_hash = ? AND s.tenant_id = ? AND s.branch_id = ?
       AND s.expires_at > ? AND s.revoked_at IS NULL AND e.active = 1 AND u.active = 1`
  ).bind(await sha256(token), claims.tenantId, claims.branchId, new Date().toISOString())
    .first<Omit<PosUser, 'branchId'>>();
  if (!row || row.id !== claims.sub || row.tenantId !== claims.tenantId) {
    throw new HttpError(401, 'pos_session_invalid');
  }
  return { ...row, branchId: claims.branchId };
}

function assertPermission(user: PosUser, permission: Permission): void {
  if (!can(user.role, permission)) throw new HttpError(403, 'pos_action_not_allowed');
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
  if ((user.role === 'staff' || user.role === 'teamlead') &&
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
  db: D1Database,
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
  await db.prepare(
    `INSERT INTO pos_audit_log
       (id, tenant_id, branch_id, actor_id, approver_id, action, entity_type, entity_id,
        reason, before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id(), user.tenantId, branchId, user.id, approverId, action, entityType, entityId,
    reason, before === null ? null : JSON.stringify(before), JSON.stringify(after), new Date().toISOString()
  ).run();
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
       e.pin_hash AS pinHash, e.pin_salt AS pinSalt
     FROM employees e JOIN users u ON u.id = e.user_id
     WHERE e.tenant_id = ? AND e.pin_lookup_hash = ? AND e.active = 1 AND u.active = 1`
  ).bind(tenantId, lookup).first<{
    id: string; email: string; name: string; role: AuthenticatedUser['role']; tenantId: string;
    employeeId: string; employeeBranchId: string | null; pinHash: string; pinSalt: string;
  }>();
  const candidate = await hashPassword(pin, row?.pinSalt || 'pos-invalid-pin-salt');
  if (!row || candidate.hash !== row.pinHash || !allowedRoles.includes(row.role)) {
    throw new HttpError(401, 'pos_pin_invalid');
  }
  if ((row.role === 'staff' || row.role === 'teamlead') &&
      (row.employeeBranchId || tenantId) !== branchId) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
  if (row.employeeBranchId && row.employeeBranchId !== branchId && !['owner', 'admin'].includes(row.role)) {
    throw new HttpError(403, 'pos_branch_forbidden');
  }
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
  const employee = await pinEmployee(db, env, tenantId, branchId, body.pin, ['owner', 'admin', 'manager', 'teamlead', 'staff']);
  await clearLoginRateLimit(db, rateSubject);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
  const token = await signedPosToken(env, {
    sub: employee.id,
    tenantId,
    branchId,
    exp: Math.floor(expiresAt.getTime() / 1000)
  });
  await db.prepare(
    `INSERT INTO pos_pin_sessions (token_hash, tenant_id, branch_id, user_id, employee_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(await sha256(token), tenantId, branchId, employee.id, employee.employeeId, now.toISOString(), expiresAt.toISOString()).run();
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
  const registerId = id();
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO pos_registers (id, tenant_id, branch_id, name, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(registerId, tenantId, branchId, name, user.id, now).run();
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
    `SELECT COALESCE(SUM(p.amount_minor), 0) AS total FROM pos_payments p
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
     FROM pos_payments p
     JOIN pos_sales s ON s.id = p.sale_id AND s.tenant_id = p.tenant_id
     WHERE s.tenant_id = ? AND s.register_session_id = ?
     GROUP BY p.method`
  ).bind(tenantId, sessionId).all<{ method: string; amountMinor: number }>();
  const taxByRate = await db.prepare(
    `SELECT i.tax_rate_bps AS rateBps, COALESCE(SUM(i.line_subtotal_minor), 0) AS netMinor,
       COALESCE(SUM(i.line_tax_minor), 0) AS taxMinor
     FROM pos_sale_items i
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
  }>(request, 64_000);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const registerSessionId = boundedText(body.registerSessionId, 8, 64, 'pos_register_session_required');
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
       tax_minor AS taxMinor, total_minor AS totalMinor, currency, created_at AS createdAt
     FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?`
  ).bind(tenantId, saleId).first<SaleReplay>();
  if (duplicate) {
    if (duplicate.payloadHash !== canonicalHash) throw new HttpError(409, 'pos_sale_replay_mismatch');
    const itemCount = await db.prepare(
      'SELECT COUNT(*) AS count FROM pos_sale_items WHERE tenant_id = ? AND sale_id = ?'
    ).bind(tenantId, duplicate.id).first<{ count: number }>();
    return json({ success: true, replayed: true, sale: {
      id: duplicate.id, subtotalMinor: duplicate.subtotalMinor, taxMinor: duplicate.taxMinor,
      totalMinor: duplicate.totalMinor, currency: duplicate.currency, createdAt: duplicate.createdAt,
      itemCount: Number(itemCount?.count || 0)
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
    id: string; itemId: string; name: string; sku: string | null; quantityMilli: number;
    priceMinor: number; taxRateBps: number; taxInclusive: boolean;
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
    parsedLines.push({
      id: id(), itemId, name: item.name, sku: typeof data.sku === 'string' ? data.sku : null,
      quantityMilli, priceMinor, taxRateBps, taxInclusive,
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
  const tenant = await db.prepare('SELECT currency FROM tenants WHERE id = ?').bind(tenantId)
    .first<{ currency: string }>();
  if (!tenant) throw new HttpError(404, 'pos_tenant_not_found');
  const now = new Date().toISOString();
  // `totalMinor` below is the amount actually charged (after the cart discount).
  const statements = [db.prepare(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, shift_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
        total_minor, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    saleId, tenantId, branchId, registerSessionId, user.id, shiftId, deviceId, deviceSequence,
    saleId, canonicalHash, tenant.currency, subtotalMinor, taxMinor, discountMinor, totalMinor, now
  )];
  for (const line of parsedLines) {
    statements.push(db.prepare(
      `INSERT INTO pos_sale_items
         (id, tenant_id, sale_id, item_id, item_name, sku, quantity_milli, unit_price_minor,
          tax_rate_bps, tax_inclusive, line_subtotal_minor, line_tax_minor, line_total_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      line.id, tenantId, saleId, line.itemId, line.name, line.sku, line.quantityMilli, line.priceMinor,
      line.taxRateBps, line.taxInclusive ? 1 : 0, line.subtotalMinor, line.taxMinor, line.totalMinor
    ));
  }
  for (const payment of payments) {
    statements.push(db.prepare(
      `INSERT INTO pos_payments
        (id, tenant_id, sale_id, method, amount_minor, change_minor, reference, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
     ).bind(payment.id, tenantId, saleId, payment.method, payment.amountMinor,
      payment.changeMinor, payment.reference, now));
  }
  for (const [itemId, quantityMilli] of aggregateQuantities) {
    const quantity = quantityMilli / 1_000;
    statements.push(db.prepare(
      `UPDATE inventory_items SET current_stock = current_stock - ?,
        data_json = json_set(data_json, '$.currentStock', current_stock - ?), updated_at = ?
       WHERE tenant_id = ? AND id = ?`
    ).bind(quantity, quantity, now, tenantId, itemId));
  }
  for (const line of parsedLines) {
    statements.push(db.prepare(
      `INSERT INTO pos_stock_movements
         (id, tenant_id, branch_id, sale_id, sale_item_id, item_id, quantity_milli, movement_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'sale', ?)`
    ).bind(id(), tenantId, branchId, saleId, line.id, line.itemId, -line.quantityMilli, now));
  }
  statements.push(db.prepare(
    `INSERT INTO pos_audit_log
       (id, tenant_id, branch_id, actor_id, action, entity_type, entity_id, after_json, created_at)
     VALUES (?, ?, ?, ?, 'sale.posted', 'sale', ?, ?, ?)`
  ).bind(id(), tenantId, branchId, user.id, saleId,
    JSON.stringify({ totalMinor, subtotalMinor, taxMinor, discountMinor, currency: tenant.currency }), now));
  if (parsedDiscount) {
    statements.push(db.prepare(
      `INSERT INTO pos_audit_log
         (id, tenant_id, branch_id, actor_id, approver_id, action, entity_type, entity_id, reason,
          after_json, created_at)
       VALUES (?, ?, ?, ?, ?, 'sale.discount', 'sale', ?, ?, ?, ?)`
    ).bind(id(), tenantId, branchId, user.id, discountApprovedBy, saleId, discountReason,
      JSON.stringify({
        discountMinor,
        grossTotalMinor,
        rateBps: parsedDiscount.rateBps ?? null,
        amountMinor: parsedDiscount.amountMinor ?? null
      }), now));
  }
  for (const voided of voidedLines) {
    statements.push(db.prepare(
      `INSERT INTO pos_audit_log
         (id, tenant_id, branch_id, actor_id, action, entity_type, entity_id, reason,
          before_json, created_at)
       VALUES (?, ?, ?, ?, 'sale.line_voided', 'sale', ?, ?, ?, ?)`
    ).bind(id(), tenantId, branchId, user.id, saleId, voided.reason,
      JSON.stringify({
        itemId: voided.itemId,
        itemName: voided.itemName,
        quantityMilli: voided.quantityMilli
      }), now));
  }
  try {
    await db.batch(statements);
  } catch (error) {
    const replay = await db.prepare(
      `SELECT id, client_payload_hash AS payloadHash, subtotal_minor AS subtotalMinor,
         tax_minor AS taxMinor, total_minor AS totalMinor, currency, created_at AS createdAt
       FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?`
    ).bind(tenantId, saleId).first<SaleReplay>();
    if (replay) {
      const itemCount = await db.prepare(
        'SELECT COUNT(*) AS count FROM pos_sale_items WHERE tenant_id = ? AND sale_id = ?'
      ).bind(tenantId, replay.id).first<{ count: number }>();
      if (replay.payloadHash === canonicalHash) return json({ success: true, replayed: true, sale: {
        id: replay.id, subtotalMinor: replay.subtotalMinor, taxMinor: replay.taxMinor,
        totalMinor: replay.totalMinor, currency: replay.currency, createdAt: replay.createdAt,
        itemCount: Number(itemCount?.count || 0)
      } });
      throw new HttpError(409, 'pos_sale_replay_mismatch');
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('pos_device_sequence_replayed')) throw new HttpError(409, 'pos_device_sequence_replayed');
    if (message.includes('current_stock')) throw new HttpError(409, 'pos_insufficient_stock');
    throw error;
  }
  return json({ success: true, replayed: false, sale: {
    id: saleId, totalMinor, subtotalMinor, taxMinor, discountMinor, currency: tenant.currency,
    createdAt: now, itemCount: parsedLines.length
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
  const sale = await db.prepare(
    `SELECT id, cashier_id AS cashierId, currency, subtotal_minor AS subtotalMinor,
       tax_minor AS taxMinor, discount_minor AS discountMinor, total_minor AS totalMinor,
       created_at AS createdAt
     FROM pos_sales WHERE tenant_id = ? AND branch_id = ? AND client_sale_id = ?`
  ).bind(tenantId, branchId, saleId).first<{
    id: string; cashierId: string; currency: string; subtotalMinor: number; taxMinor: number;
    discountMinor: number; totalMinor: number; createdAt: string;
  }>();
  if (!sale) throw new HttpError(404, 'pos_sale_not_found');
  const [lines, payments, refunds] = await Promise.all([
    db.prepare(
      `SELECT id, item_id AS itemId, item_name AS itemName, sku, quantity_milli AS quantityMilli,
         unit_price_minor AS unitPriceMinor, tax_rate_bps AS taxRateBps, tax_inclusive AS taxInclusive,
         line_subtotal_minor AS subtotalMinor, line_tax_minor AS taxMinor, line_total_minor AS totalMinor
       FROM pos_sale_items WHERE tenant_id = ? AND sale_id = ? ORDER BY rowid`
    ).bind(tenantId, sale.id).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT method, amount_minor AS amountMinor, change_minor AS changeMinor, reference
       FROM pos_payments WHERE tenant_id = ? AND sale_id = ? ORDER BY created_at, id`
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
  const sale = await db.prepare(
    `SELECT id, branch_id AS branchId, total_minor AS totalMinor
     FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?`
  ).bind(tenantId, saleId).first<{ id: string; branchId: string; totalMinor: number }>();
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
       FROM pos_sale_items WHERE tenant_id = ? AND sale_id = ? AND id = ?`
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
  const statements = [db.prepare(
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
  statements.push(db.prepare(
    `INSERT INTO pos_audit_log
       (id, tenant_id, branch_id, actor_id, approver_id, action, entity_type, entity_id, reason,
        before_json, after_json, created_at)
     VALUES (?, ?, ?, ?, ?, 'sale.refunded', 'refund', ?, ?, ?, ?, ?)`
  ).bind(id(), tenantId, branchId, user.id, approvedBy, refundId, reason,
    JSON.stringify({ saleId, saleTotalMinor: sale.totalMinor }),
    JSON.stringify({ saleId, refundId, amountMinor, taxMinor: refundTaxMinor }), now));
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
      reason: boundedText(line.reason, 3, 240, 'pos_void_reason_required')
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
       receipt_footer AS receiptFooter,
       tax_number AS taxNumber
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
  const row = await db.prepare(
    `SELECT a.created_at AS at, a.actor_id AS byId, COALESCE(u.name, a.actor_id) AS by
     FROM pos_audit_log a LEFT JOIN users u ON u.id = a.actor_id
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
  receiptFooter: string | null;
  taxNumber: string | null;
}

function settingsView(row: SettingsRow | null) {
  return {
    maxDiscountBps: Number(row?.maxDiscountBps ?? DEFAULT_MAX_DISCOUNT_BPS),
    refundManagerLimitMinor: Number(row?.refundManagerLimitMinor ?? 0),
    taxOnDiscountedBase: Number(row?.taxOnDiscountedBase ?? 1) === 1,
    allowNegativeStock: Number(row?.allowNegativeStock ?? 0) === 1,
    receiptPaper: row?.receiptPaper === '58mm' || row?.receiptPaper === 'a4' ? row.receiptPaper : '80mm',
    receiptFooter: row?.receiptFooter ?? '',
    taxNumber: row?.taxNumber ?? ''
  };
}

/**
 * Owner/admin settings write over a POS PIN session. Validated field by field
 * and audited with the before/after document.
 */
async function updateSettings(request: Request, env: PosEnv): Promise<Response> {
  requireSameOrigin(request);
  const user = await requirePosUser(request, env);
  if (!['owner', 'admin'].includes(user.role)) throw new HttpError(403, 'pos_settings_forbidden');
  const body = await readJson<Record<string, unknown>>(request, 8_192);
  const tenantId = boundedText(body.tenantId, 8, 64, 'pos_tenant_required');
  const branchId = boundedText(body.branchId, 8, 64, 'pos_branch_required');
  const db = requireDatabase(env);
  await requireBranch(db, user, tenantId, branchId);

  const before = await db.prepare(
    `SELECT max_discount_bps AS maxDiscountBps,
       refund_manager_limit_minor AS refundManagerLimitMinor,
       tax_on_discounted_base AS taxOnDiscountedBase,
       allow_negative_stock AS allowNegativeStock,
       receipt_paper AS receiptPaper,
       receipt_footer AS receiptFooter,
       tax_number AS taxNumber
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
  const receiptFooter = body.receiptFooter === undefined
    ? current.receiptFooter
    : String(body.receiptFooter).trim().slice(0, 240);
  const taxNumber = body.taxNumber === undefined
    ? current.taxNumber
    : String(body.taxNumber).trim().slice(0, 40);
  if (taxNumber && !/^[0-9A-Za-z-]{3,40}$/.test(taxNumber)) {
    throw new HttpError(400, 'pos_settings_tax_number_invalid');
  }

  const after = {
    maxDiscountBps, refundManagerLimitMinor, taxOnDiscountedBase,
    allowNegativeStock, receiptPaper, receiptFooter, taxNumber
  };
  await db.prepare(
    `UPDATE pos_settings SET
       max_discount_bps = ?, refund_manager_limit_minor = ?, tax_on_discounted_base = ?,
       allow_negative_stock = ?, receipt_paper = ?, receipt_footer = ?, tax_number = ?
     WHERE tenant_id = ?`
  ).bind(
    after.maxDiscountBps, after.refundManagerLimitMinor, after.taxOnDiscountedBase ? 1 : 0,
    after.allowNegativeStock ? 1 : 0, after.receiptPaper, after.receiptFooter, after.taxNumber, tenantId
  ).run();
  await recordAudit(db, user, branchId, 'settings.updated', 'pos_settings', tenantId,
    after, 'Owner changed POS settings', null, current);
  return json({
    success: true,
    // Same shape as GET so the screen can show the audit line without a reload.
    settings: {
      ...after,
      lastChange: { at: new Date().toISOString(), byId: user.id, by: user.name }
    }
  });
}

async function readCatalog(request: Request, env: PosEnv, url: URL): Promise<Response> {
  const user = await requirePosUser(request, env);
  assertPermission(user, 'pos.sale');
  const tenantId = url.searchParams.get('tenantId') || '';
  const branchId = url.searchParams.get('branchId') || '';
  const registerSessionId = url.searchParams.get('registerSessionId') || '';
  await requireOpenRegister(requireDatabase(env), user, tenantId, branchId, registerSessionId);
  const { results } = await requireDatabase(env).prepare(
    `SELECT id, name, current_stock AS currentStock, data_json AS dataJson
     FROM inventory_items WHERE tenant_id = ? ORDER BY name COLLATE NOCASE LIMIT 50000`
  ).bind(tenantId).all<InventoryRow>();
  const mayViewCost = can(user.role, 'pos.cost.view');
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
      sku: data.sku,
      barcode: data.barcode,
      barcodes: data.barcodes,
      sellPriceMinor: Number.isSafeInteger(data.sellPriceMinor) ? data.sellPriceMinor : null,
      taxRateBps: Number.isSafeInteger(data.taxRateBps) ? data.taxRateBps : 0,
      taxInclusive: data.taxInclusive === true
    };
    if (mayViewCost) publicItem.costMinor = Number.isSafeInteger(data.costMinor) ? data.costMinor : null;
    return publicItem;
  }).filter((item): item is Record<string, unknown> => item !== null);
  return json({ success: true, items });
}

export async function handlePosRequest(request: Request, env: PosEnv, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith('/api/pos/')) return null;
  if (path === '/api/pos/pin-session' && request.method === 'POST') return createPinSession(request, env);
  if (path === '/api/pos/catalog' && request.method === 'GET') return readCatalog(request, env, url);
  if (path === '/api/pos/settings' && request.method === 'GET') return readSettings(request, env, url);
  if (path === '/api/pos/settings' && request.method === 'PUT') return updateSettings(request, env);
  if (path === '/api/pos/registers' && request.method === 'GET') return listRegisters(request, env, url);
  if (path === '/api/pos/manager-override' && request.method === 'POST') return createManagerOverride(request, env);
  if (path === '/api/pos/registers' && request.method === 'POST') return createRegister(request, env);
  if (path === '/api/pos/sales' && request.method === 'POST') return postSale(request, env);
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