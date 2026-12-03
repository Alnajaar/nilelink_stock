/**
 * Supermarket-only working-hours API extensions.
 *
 * These routes extend the shared workforce screen without changing cafe or
 * restaurant behaviour. Every handler checks the tenant business type and
 * tenant/branch/employee scope before touching data.
 */

import { AuthEnv, AuthenticatedUser, D1Database, HttpError, id, json, readJson, requireSameOrigin } from './security';
import { assertWritable, loadTenantAccess, requireTenantAccess } from './entitlements';

interface HoursEnv extends AuthEnv {}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface HoursTenant {
  businessType: string | null;
  timeZone: string;
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function bounded(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return value.trim();
}

function optionalId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw new HttpError(400, 'invalid_field', { field: 'branchId' });
  }
  return value;
}

function changedRows(result: unknown): number {
  if (!result || typeof result !== 'object' || !('meta' in result)) return 0;
  const meta = result.meta;
  if (!meta || typeof meta !== 'object' || !('changes' in meta) || typeof meta.changes !== 'number') return 0;
  return meta.changes;
}

function safeJson(value: string | null | undefined): unknown {
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

async function hoursTenant(db: D1Database, tenantId: string): Promise<HoursTenant> {
  const row = await db.prepare(
    'SELECT business_type AS businessType, timezone AS timeZone FROM tenants WHERE id = ?'
  ).bind(tenantId).first<{ businessType: string | null; timeZone: string | null }>();
  if (!row) throw new HttpError(404, 'tenant_not_found');
  if (row.businessType !== 'supermarket') throw new HttpError(404, 'workforce_hours_not_supported');
  return { businessType: row.businessType, timeZone: row.timeZone || 'UTC' };
}

async function actorBranch(db: D1Database, user: AuthenticatedUser): Promise<string | null> {
  if (!user.employeeId && !user.id) return null;
  const row = await db.prepare(
    'SELECT branch_id AS branchId FROM employees WHERE tenant_id = ? AND id = ? LIMIT 1'
  ).bind(user.tenantId || '', user.employeeId || user.id).first<{ branchId: string | null }>();
  return row?.branchId ?? null;
}

function isOwnerLevel(user: AuthenticatedUser): boolean {
  return user.role === 'owner' || user.role === 'admin';
}

export async function assertBranchAllowed(
  db: D1Database,
  user: AuthenticatedUser,
  tenantId: string,
  targetBranchId: string | null
): Promise<void> {
  if (isOwnerLevel(user) || user.role === 'platform_admin') return;
  const own = await actorBranch(db, user);
  if (targetBranchId !== own) throw new HttpError(403, 'workforce_hours_forbidden');
}

async function assertHoursWritable(db: D1Database, tenantId: string): Promise<void> {
  assertWritable(await loadTenantAccess(db, tenantId));
}

function audit(db: D1Database, user: AuthenticatedUser, tenantId: string, action: string, entityId: string, details: unknown): Promise<unknown> {
  return db.prepare(
    `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, 'workforce', ?, ?, ?)`
  ).bind(id(), tenantId, user.id, action, entityId, JSON.stringify(details ?? {}), new Date().toISOString()).run();
}

function serializeSchedule(row: Record<string, unknown>): Record<string, unknown> {
  let days: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.daysJson ?? '[]'));
    if (Array.isArray(parsed)) days = parsed.filter((day): day is string => typeof day === 'string');
  } catch {
    days = [];
  }
  return {
    id: row.id,
    tenantId: row.tenantId,
    branchId: row.branchId ?? null,
    employeeId: row.employeeId ?? null,
    name: row.name,
    days,
    startTime: row.startTime,
    endTime: row.endTime,
    color: row.color ?? null,
    active: Number(row.active) === 1,
    effectiveDate: row.effectiveDate ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

const SCHEDULE_SELECT = `SELECT id, tenant_id AS tenantId, branch_id AS branchId, employee_id AS employeeId,
  name, days_json AS daysJson, start_time AS startTime, end_time AS endTime, color, active,
  effective_date AS effectiveDate, created_at AS createdAt, updated_at AS updatedAt
  FROM workforce_schedules`;

function serializeReview(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenantId,
    branchId: row.branchId ?? null,
    employeeId: row.employeeId,
    employeeName: row.employeeName ?? null,
    entryId: row.entryId ?? null,
    kind: row.kind,
    clockIn: row.clockIn,
    clockOut: row.clockOut,
    breakMinutes: Number(row.breakMinutes) || 0,
    reason: row.reason,
    status: row.status,
    requestedBy: row.requestedBy,
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: row.reviewedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

const REVIEW_SELECT = `SELECT r.id, r.tenant_id AS tenantId, r.branch_id AS branchId,
  r.employee_id AS employeeId, e.name AS employeeName, r.entry_id AS entryId, r.kind,
  r.clock_in AS clockIn, r.clock_out AS clockOut, r.break_minutes AS breakMinutes,
  r.reason, r.status, r.requested_by AS requestedBy, r.reviewed_by AS reviewedBy,
  r.reviewed_at AS reviewedAt, r.created_at AS createdAt, r.updated_at AS updatedAt
  FROM workforce_time_reviews r
  LEFT JOIN employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id`;

function serializeSwap(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenantId,
    branchId: row.branchId ?? null,
    scheduleId: row.scheduleId,
    fromEmployeeId: row.fromEmployeeId,
    toEmployeeId: row.toEmployeeId,
    effectiveDate: row.effectiveDate,
    reason: row.reason,
    status: row.status,
    requestedBy: row.requestedBy,
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: row.reviewedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

const SWAP_SELECT = `SELECT id, tenant_id AS tenantId, branch_id AS branchId, schedule_id AS scheduleId,
  from_employee_id AS fromEmployeeId, to_employee_id AS toEmployeeId,
  effective_date AS effectiveDate, reason, status, requested_by AS requestedBy,
  reviewed_by AS reviewedBy, reviewed_at AS reviewedAt, created_at AS createdAt, updated_at AS updatedAt
  FROM workforce_shift_swaps`;

async function requireOwnEmployee(user: AuthenticatedUser, tenantId: string): Promise<string> {
  if (user.role === 'platform_admin' || !tenantId || !user.employeeId || user.tenantId !== tenantId) {
    throw new HttpError(403, 'employee_account_required');
  }
  return user.employeeId;
}

export async function handleWorkforceHoursRequest(
  request: Request,
  env: HoursEnv,
  url: URL,
  user: AuthenticatedUser,
  db: D1Database
): Promise<Response | null> {
  const path = url.pathname;

  if (path === '/api/workforce/my-time/history' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
    const employeeId = await requireOwnEmployee(user, tenantId);
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true });
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!isDate(from) || !isDate(to) || from > to || daysBetween(from, to) > 366) {
      throw new HttpError(400, 'invalid_date_range');
    }
    const { results } = await db.prepare(
      `SELECT te.id, te.branch_id AS branchId, te.clock_in AS clockIn, te.clock_out AS clockOut,
         te.break_minutes AS breakMinutes, te.status, te.clock_source AS clockSource,
         te.schedule_id AS scheduleId, te.scheduled_start AS scheduledStart,
         te.scheduled_end AS scheduledEnd, te.late_minutes AS lateMinutes,
         te.early_minutes AS earlyMinutes,
         te.overtime_minutes AS overtimeMinutes, te.overtime_status AS overtimeStatus,
         (SELECT r.status FROM workforce_time_reviews r
           WHERE r.tenant_id = te.tenant_id AND r.entry_id = te.id
           ORDER BY r.created_at DESC LIMIT 1) AS reviewStatus
       FROM time_entries te
       WHERE te.tenant_id = ? AND te.employee_id = ? AND te.clock_out IS NOT NULL
         AND te.clock_in >= ? AND te.clock_in < ?
       ORDER BY te.clock_in DESC LIMIT 250`
    ).bind(tenantId, employeeId, `${from}T00:00:00.000Z`, `${nextDate(to)}T00:00:00.000Z`)
      .all<Record<string, unknown>>();
    return json({
      success: true,
      entries: results.map(entry => ({
        ...entry,
        lateMinutes: Number(entry.lateMinutes) || 0,
        earlyMinutes: Number(entry.earlyMinutes) || 0,
        hours: entry.clockOut
          ? Math.round(Math.max(0, Date.parse(String(entry.clockOut)) - Date.parse(String(entry.clockIn)) - Number(entry.breakMinutes) * 60_000) / 36_000) / 100
          : null
      }))
    });
  }

  if (path === '/api/workforce/schedules' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true });
    const date = url.searchParams.get('date');
    if (date && !isDate(date)) throw new HttpError(400, 'invalid_date_range');
    const clauses = ['tenant_id = ?', 'active = 1'];
    const params: string[] = [tenantId];
    if (!isOwnerLevel(user)) {
      clauses.push('(employee_id IS NULL OR employee_id = ?)');
      params.push(user.employeeId || user.id);
    }
    const requestedBranch = url.searchParams.get('branchId');
    if (requestedBranch) {
      const branch = optionalId(requestedBranch) || '';
      await assertBranchAllowed(db, user, tenantId, branch);
      clauses.push('(branch_id IS NULL OR branch_id = ?)');
      params.push(branch);
    } else if (!isOwnerLevel(user)) {
      const branch = await actorBranch(db, user);
      if (branch) {
        clauses.push('(branch_id IS NULL OR branch_id = ?)');
        params.push(branch);
      } else {
        clauses.push('branch_id IS NULL');
      }
    }
    if (date) {
      clauses.push('(effective_date IS NULL OR effective_date = ?)');
      params.push(date);
    }
    const { results } = await db.prepare(
      `${SCHEDULE_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY effective_date DESC, id LIMIT 500`
    ).bind(...params).all<Record<string, unknown>>();
    return json({ success: true, schedules: results.map(serializeSchedule) });
  }

  if (path === '/api/workforce/schedules' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    const tenantId = String(body.tenantId || '');
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    const { user: actor } = await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager']);
    await assertHoursWritable(db, tenantId);
    const name = bounded(body.name, 'name', 1, 80);
    const days = Array.isArray(body.days) ? body.days.filter((day): day is string => typeof day === 'string' && WEEKDAYS.includes(day)) : [];
    if (body.days !== undefined && !Array.isArray(body.days)) throw new HttpError(400, 'invalid_field', { field: 'days' });
    const startTime = bounded(body.startTime, 'startTime', 5, 5);
    const endTime = bounded(body.endTime, 'endTime', 5, 5);
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) throw new HttpError(400, 'invalid_field', { field: 'time' });
    const effectiveDate = body.effectiveDate === undefined || body.effectiveDate === null || body.effectiveDate === ''
      ? null
      : isDate(body.effectiveDate) ? body.effectiveDate : null;
    if (effectiveDate === null && body.effectiveDate !== undefined && body.effectiveDate !== null && body.effectiveDate !== '') {
      throw new HttpError(400, 'invalid_field', { field: 'effectiveDate' });
    }
    const branchId = optionalId(body.branchId);
    await assertBranchAllowed(db, user, tenantId, branchId);
    const employeeId = optionalId(body.employeeId);
    if (employeeId) {
      const employee = await db.prepare(
        'SELECT id, branch_id AS branchId FROM employees WHERE tenant_id = ? AND id = ? AND active = 1'
      ).bind(tenantId, employeeId).first<{ id: string; branchId: string | null }>();
      if (!employee) throw new HttpError(404, 'employee_not_found');
      await assertBranchAllowed(db, user, tenantId, employee.branchId ?? null);
    }
    const now = new Date().toISOString();
    const scheduleId = id();
    await db.prepare(
      `INSERT INTO workforce_schedules
       (id, tenant_id, branch_id, employee_id, name, days_json, start_time, end_time, color, active,
        effective_date, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    ).bind(
      scheduleId, tenantId, branchId, employeeId, name, JSON.stringify(days), startTime, endTime,
      typeof body.color === 'string' ? body.color.slice(0, 24) : null, effectiveDate, actor.id, now, now
    ).run();
    await audit(db, user, tenantId, 'workforce.schedule_created', scheduleId, { name, effectiveDate });
    const row = await db.prepare(`${SCHEDULE_SELECT} WHERE id = ? AND tenant_id = ?`).bind(scheduleId, tenantId).first<Record<string, unknown>>();
    return json({ success: true, schedule: row ? serializeSchedule(row) : null }, 201);
  }

  const scheduleMatch = path.match(/^\/api\/workforce\/schedules\/([^/]+)$/);
  if (scheduleMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
    requireSameOrigin(request);
    const body = request.method === 'PATCH' ? await readJson<Record<string, unknown>>(request) : {};
    const tenantId = String(body.tenantId || url.searchParams.get('tenantId') || user.tenantId || '');
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager']);
    await assertHoursWritable(db, tenantId);
    const existing = await db.prepare(`${SCHEDULE_SELECT} WHERE id = ? AND tenant_id = ?`)
      .bind(scheduleMatch[1], tenantId).first<Record<string, unknown>>();
    if (!existing) throw new HttpError(404, 'schedule_not_found');
    await assertBranchAllowed(db, user, tenantId, existing.branchId as string | null);
    if (request.method === 'DELETE') {
      await db.prepare('UPDATE workforce_schedules SET active = 0, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .bind(new Date().toISOString(), scheduleMatch[1], tenantId).run();
      await audit(db, user, tenantId, 'workforce.schedule_disabled', scheduleMatch[1], {});
      return json({ success: true });
    }
    const name = body.name === undefined ? String(existing.name) : bounded(body.name, 'name', 1, 80);
    const startTime = body.startTime === undefined ? String(existing.startTime) : bounded(body.startTime, 'startTime', 5, 5);
    const endTime = body.endTime === undefined ? String(existing.endTime) : bounded(body.endTime, 'endTime', 5, 5);
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) throw new HttpError(400, 'invalid_field', { field: 'time' });
    const days = body.days === undefined
      ? JSON.parse(String(existing.daysJson ?? '[]'))
      : Array.isArray(body.days) ? body.days.filter((day): day is string => typeof day === 'string' && WEEKDAYS.includes(day)) : [];
    const active = body.active === undefined ? Number(existing.active) : body.active === true || body.active === 1 ? 1 : 0;
    const now = new Date().toISOString();
    await db.prepare(
      `UPDATE workforce_schedules SET name = ?, days_json = ?, start_time = ?, end_time = ?, active = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    ).bind(name, JSON.stringify(days), startTime, endTime, active, now, scheduleMatch[1], tenantId).run();
    await audit(db, user, tenantId, 'workforce.schedule_updated', scheduleMatch[1], { name, active });
    const row = await db.prepare(`${SCHEDULE_SELECT} WHERE id = ? AND tenant_id = ?`).bind(scheduleMatch[1], tenantId).first<Record<string, unknown>>();
    return json({ success: true, schedule: row ? serializeSchedule(row) : null });
  }

  if (path === '/api/workforce/shift-swaps' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true });
    const clauses = ['tenant_id = ?'];
    const params: string[] = [tenantId];
    if (!isOwnerLevel(user) && user.role !== 'manager') {
      clauses.push('(from_employee_id = ? OR to_employee_id = ?)');
      params.push(user.employeeId || user.id, user.employeeId || user.id);
    } else {
      const branch = url.searchParams.get('branchId');
      if (branch) {
        await assertBranchAllowed(db, user, tenantId, branch);
        clauses.push('branch_id = ?');
        params.push(branch);
      }
    }
    const status = url.searchParams.get('status');
    if (status && ['requested', 'approved', 'rejected'].includes(status)) {
      clauses.push('status = ?');
      params.push(status);
    }
    const { results } = await db.prepare(
      `${SWAP_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 250`
    ).bind(...params).all<Record<string, unknown>>();
    return json({ success: true, swaps: results.map(serializeSwap) });
  }

  if (path === '/api/workforce/shift-swaps' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    const tenantId = String(body.tenantId || '');
    const employeeId = await requireOwnEmployee(user, tenantId);
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
    await assertHoursWritable(db, tenantId);
    const scheduleId = bounded(body.scheduleId, 'scheduleId', 1, 64);
    const schedule = await db.prepare(
      `${SCHEDULE_SELECT} WHERE id = ? AND tenant_id = ? AND active = 1`
    ).bind(scheduleId, tenantId).first<Record<string, unknown>>();
    if (!schedule) throw new HttpError(404, 'schedule_not_found');
    const effectiveDate = isDate(body.effectiveDate) ? body.effectiveDate : null;
    if (!effectiveDate) throw new HttpError(400, 'invalid_date_range');
    const toEmployeeId = bounded(body.toEmployeeId, 'toEmployeeId', 1, 64);
    if (toEmployeeId === employeeId) throw new HttpError(400, 'invalid_swap_employee');
    const target = await db.prepare(
      'SELECT id, active FROM employees WHERE tenant_id = ? AND id = ? AND active = 1'
    ).bind(tenantId, toEmployeeId).first<{ id: string }>();
    if (!target) throw new HttpError(404, 'employee_not_found');
    const reason = body.reason === undefined ? '' : bounded(body.reason, 'reason', 3, 500);
    const now = new Date().toISOString();
    const swapId = id();
    await db.prepare(
      `INSERT INTO workforce_shift_swaps
       (id, tenant_id, branch_id, schedule_id, from_employee_id, to_employee_id, effective_date,
        reason, status, requested_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?)`
    ).bind(swapId, tenantId, schedule.branchId ?? null, scheduleId, employeeId, toEmployeeId, effectiveDate, reason, employeeId, now, now).run();
    await audit(db, user, tenantId, 'workforce.swap_requested', swapId, { effectiveDate, toEmployeeId });
    return json({ success: true, swapId }, 201);
  }

  const swapReview = path.match(/^\/api\/workforce\/shift-swaps\/([^/]+)\/review$/);
  if (swapReview && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    const tenantId = String(body.tenantId || '');
    if (!tenantId || user.tenantId !== tenantId) throw new HttpError(403, 'tenant_scope_mismatch');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager']);
    await assertHoursWritable(db, tenantId);
    if (!['approved', 'rejected'].includes(String(body.decision))) throw new HttpError(400, 'invalid_swap_decision');
    const swap = await db.prepare(`${SWAP_SELECT} WHERE id = ? AND tenant_id = ?`)
      .bind(swapReview[1], tenantId).first<Record<string, unknown>>();
    if (!swap || swap.status !== 'requested') throw new HttpError(404, 'swap_not_found');
    await assertBranchAllowed(db, user, tenantId, swap.branchId as string | null);
    const now = new Date().toISOString();
    if (body.decision === 'approved') {
      const schedule = await db.prepare(`${SCHEDULE_SELECT} WHERE id = ? AND tenant_id = ?`)
        .bind(swap.scheduleId, tenantId).first<Record<string, unknown>>();
      if (!schedule) throw new HttpError(404, 'schedule_not_found');
      await db.prepare(
        `INSERT INTO workforce_schedules
         (id, tenant_id, branch_id, employee_id, name, days_json, start_time, end_time, color, active,
          effective_date, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
      ).bind(
        id(), tenantId, schedule.branchId ?? null, swap.toEmployeeId, String(schedule.name),
        String(schedule.daysJson ?? '[]'), String(schedule.startTime), String(schedule.endTime),
        schedule.color ?? null, swap.effectiveDate, user.id, now, now
      ).run();
    }
    await db.prepare(
      `UPDATE workforce_shift_swaps SET status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND status = 'requested'`
    ).bind(body.decision, user.id, now, now, swapReview[1], tenantId).run();
    await audit(db, user, tenantId, `workforce.swap_${body.decision}`, swapReview[1], { effectiveDate: swap.effectiveDate });
    return json({ success: true });
  }

  if (path === '/api/workforce/my-time-reviews' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
    const employeeId = await requireOwnEmployee(user, tenantId);
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true });
    const { results } = await db.prepare(
      `${REVIEW_SELECT} WHERE r.tenant_id = ? AND r.employee_id = ? ORDER BY r.created_at DESC LIMIT 100`
    ).bind(tenantId, employeeId).all<Record<string, unknown>>();
    return json({ success: true, reviews: results.map(serializeReview) });
  }

  if (path === '/api/workforce/time-reviews' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    const clauses = ['r.tenant_id = ?'];
    const params: string[] = [tenantId];
    const status = url.searchParams.get('status');
    if (status && ['requested', 'approved', 'rejected'].includes(status)) {
      clauses.push('r.status = ?');
      params.push(status);
    }
    const requestedBranch = url.searchParams.get('branchId');
    if (requestedBranch) {
      const branch = optionalId(requestedBranch) || '';
      await assertBranchAllowed(db, user, tenantId, branch);
      clauses.push('(r.branch_id IS NULL OR r.branch_id = ?)');
      params.push(branch);
    } else if (!isOwnerLevel(user)) {
      const branch = await actorBranch(db, user);
      if (branch) {
        clauses.push('(r.branch_id IS NULL OR r.branch_id = ?)');
        params.push(branch);
      } else {
        clauses.push('r.branch_id IS NULL');
      }
    }
    const { results } = await db.prepare(
      `${REVIEW_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY r.created_at DESC LIMIT 250`
    ).bind(...params).all<Record<string, unknown>>();
    return json({ success: true, reviews: results.map(serializeReview) });
  }

  if (path === '/api/workforce/time-reviews' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    const tenantId = String(body.tenantId || '');
    const employeeId = await requireOwnEmployee(user, tenantId);
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
    await assertHoursWritable(db, tenantId);
    const kind = String(body.kind || '');
    if (!['missed_clock_in', 'missed_clock_out', 'correction'].includes(kind)) {
      throw new HttpError(400, 'invalid_time_review_kind');
    }
    const clockIn = new Date(String(body.clockIn || ''));
    const clockOut = new Date(String(body.clockOut || ''));
    if (Number.isNaN(clockIn.getTime()) || Number.isNaN(clockOut.getTime()) || clockOut <= clockIn) {
      throw new HttpError(400, 'invalid_time_interval');
    }
    const breakMinutes = body.breakMinutes === undefined ? 0 : Number(body.breakMinutes);
    if (!Number.isSafeInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 1440 ||
        breakMinutes > Math.floor((clockOut.getTime() - clockIn.getTime()) / 60_000)) {
      throw new HttpError(400, 'break_exceeds_shift');
    }
    const reason = bounded(body.reason, 'reason', 5, 500);
    const employee = await db.prepare(
      'SELECT branch_id AS branchId FROM employees WHERE tenant_id = ? AND id = ? AND active = 1'
    ).bind(tenantId, employeeId).first<{ branchId: string | null }>();
    if (!employee) throw new HttpError(403, 'employee_account_required');
    const now = new Date().toISOString();
    const reviewId = id();
    await db.prepare(
      `INSERT INTO workforce_time_reviews
       (id, tenant_id, branch_id, employee_id, entry_id, kind, clock_in, clock_out, break_minutes,
        reason, status, requested_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'requested', ?, ?, ?)`
    ).bind(reviewId, tenantId, employee.branchId ?? null, employeeId, kind, clockIn.toISOString(),
      clockOut.toISOString(), breakMinutes, reason, employeeId, now, now).run();
    await audit(db, user, tenantId, 'workforce.time_review_requested', reviewId, { kind, clockIn: clockIn.toISOString() });
    return json({ success: true, reviewId }, 201);
  }

  const reviewDecision = path.match(/^\/api\/workforce\/time-reviews\/([^/]+)\/review$/);
  if (reviewDecision && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    const tenantId = String(body.tenantId || '');
    if (!tenantId || user.tenantId !== tenantId) throw new HttpError(403, 'tenant_scope_mismatch');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager']);
    await assertHoursWritable(db, tenantId);
    const decision = String(body.decision || '');
    if (!['approved', 'rejected'].includes(decision)) throw new HttpError(400, 'invalid_time_review_decision');
    const review = await db.prepare(`${REVIEW_SELECT} WHERE r.id = ? AND r.tenant_id = ?`)
      .bind(reviewDecision[1], tenantId).first<Record<string, unknown>>();
    if (!review || review.status !== 'requested') throw new HttpError(404, 'time_review_not_found');
    await assertBranchAllowed(db, user, tenantId, review.branchId as string | null);
    const now = new Date().toISOString();
    let entryId: string | null = null;
    if (decision === 'approved') {
      entryId = id();
      await db.prepare(
        `INSERT INTO time_entries
         (id, tenant_id, employee_id, branch_id, clock_in, clock_out, break_minutes, notes, status,
          created_at, updated_at, pay_type, pay_rate_minor, pay_period, currency, clock_source)
         SELECT ?, e.tenant_id, e.id, ?, ?, ?, ?, ?, 'submitted', ?, ?,
                e.pay_type, e.pay_rate_minor, e.pay_period, e.currency, 'missed_punch'
         FROM employees e WHERE e.tenant_id = ? AND e.id = ? AND e.active = 1`
      ).bind(entryId, review.branchId ?? null, review.clockIn, review.clockOut,
        Number(review.breakMinutes) || 0, String(review.reason || '').slice(0, 500), now, now,
        tenantId, review.employeeId).run();
      const created = await db.prepare('SELECT id FROM time_entries WHERE id = ? AND tenant_id = ?')
        .bind(entryId, tenantId).first<{ id: string }>();
      if (!created) throw new HttpError(403, 'employee_account_required');
    }
    await db.prepare(
      `UPDATE workforce_time_reviews SET status = ?, entry_id = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND status = 'requested'`
    ).bind(decision, entryId, user.id, now, now, reviewDecision[1], tenantId).run();
    await audit(db, user, tenantId, `workforce.time_review_${decision}`, reviewDecision[1], { entryId, kind: review.kind });
    return json({ success: true, entryId });
  }

  const auditMatch = path.match(/^\/api\/workforce\/time-entries\/([^/]+)\/audit$/);
  if (auditMatch && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
    if (!tenantId) throw new HttpError(400, 'tenant_id_required');
    await hoursTenant(db, tenantId);
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    const entry = await db.prepare(
      'SELECT id, employee_id AS employeeId, branch_id AS branchId FROM time_entries WHERE id = ? AND tenant_id = ?'
    ).bind(auditMatch[1], tenantId).first<{ id: string; employeeId: string; branchId: string | null }>();
    if (!entry) throw new HttpError(404, 'time_entry_not_found');
    await assertBranchAllowed(db, user, tenantId, entry.branchId);
    const correctionRows = await db.prepare(
      `SELECT created_at AS at, actor_id AS actorId, action, reason, previous_json AS previousJson, current_json AS currentJson
       FROM employee_time_audit WHERE tenant_id = ? AND entry_id = ? ORDER BY created_at DESC LIMIT 100`
    ).bind(tenantId, auditMatch[1]).all<Record<string, unknown>>();
    const eventRows = await db.prepare(
      `SELECT created_at AS at, actor_id AS actorId, action, details_json AS detailsJson
       FROM audit_events WHERE tenant_id = ? AND entity_type = 'time_entry' AND entity_id = ?
       ORDER BY created_at DESC LIMIT 100`
    ).bind(tenantId, auditMatch[1]).all<Record<string, unknown>>();
    const auditRows = [
      ...correctionRows.results.map(row => ({
        at: row.at, actorId: row.actorId, action: row.action, reason: row.reason || '',
        previous: safeJson(String(row.previousJson ?? '')), current: safeJson(String(row.currentJson ?? ''))
      })),
      ...eventRows.results.map(row => ({
        at: row.at, actorId: row.actorId, action: row.action, reason: '',
        previous: {}, current: safeJson(String(row.detailsJson ?? ''))
      }))
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return json({ success: true, audit: auditRows });
  }

  return null;
}

function nextDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
