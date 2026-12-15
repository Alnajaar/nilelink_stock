import { handleAuthRequest } from './_lib/auth';
import { handlePosRequest } from './_lib/pos';
import { handleInventoryScaleRequest } from './_lib/inventoryScaleApi';
import { handleSupermarketManagementRequest } from './_lib/supermarketManagementApi';
import { beginD1Metering } from './_lib/d1Metering';
import {
  AuthEnv,
  AuthenticatedUser,
  D1Database,
  HttpError,
  devAuthBypassEnabled,
  hashPassword,
  id,
  json,
  randomToken,
  readJson,
  setRateLimitScope,
  requireDatabase,
  requireRole,
  requireSameOrigin,
  requireSession,
  upgradeEmployeePinHash,
  requireTenantRole,
  hmacSha256,
  createSession,
  sha256,
  enforceLoginRateLimit,
  normalizeErrorCode,
  superAdminPinConfigured
} from './_lib/security';
import {
  AccessContext,
  assertFeature,
  assertWritable,
  checkLimit,
  limitOf,
  loadTenantAccess,
  publicEntitlements,
  requireTenantAccess
} from './_lib/entitlements';
import { can, matchApiRouteRule } from '../../shared/permissions';
import { isSupportedCurrencyCode, normalizeCurrencyCode } from '../../shared/currency';
import { isSafeItemImageUrl } from '../../shared/itemImage';
import { checkPin, pinErrorCode } from '../../shared/pinPolicy';
import {
  createLicenseCode,
  extendPaidUntil,
  hashCode,
  licenseSecret,
  monthlyMinor,
  supportEmail,
  termTotalMinor,
  ticketNumber,
  verifyLicenseCode
} from './_lib/billing';
import { emailDeliveryConfigured, sendLicenseCodeEmail, sendSupportAckEmail } from './_lib/email';
import {
  consumeEmployeeVerificationToken,
  deliverEmployeeVerification,
  employeeVerificationConfirmPage,
  employeeVerificationPage,
  issueEmployeeVerificationToken,
  markEmployeeVerificationError,
  normalizeVerificationEmail,
  peekEmployeeVerificationToken,
  readEmployeeVerification,
  startEmployeeVerification
} from './_lib/employeeVerification';
import { calculateDistanceMeters, isValidCoordinate } from '../../shared/geoMath';
import {
  computeScheduleMarkers,
  parseClockSource,
  resolveSchedule,
  tenantCalendarDate,
  CLOCK_SOURCES,
  ScheduleRow
} from './_lib/workforceHours';
import { assertBranchAllowed, handleWorkforceHoursRequest } from './_lib/workforceHoursApi';

interface Env extends AuthEnv {}

interface PlanRow {
  id: string;
  name: string;
  priceMinor: number;
  currency: string;
  billingPeriod: 'monthly' | 'quarterly' | 'annual' | 'lifetime';
  maxTerminals: number;
  maxItems: number;
  maxBranches: number;
  maxEmployees: number;
  description: string;
  featuresJson: string;
  entitlementsJson: string;
  termDiscountsJson: string;
  popular: number;
  badge: string | null;
  idealFor: string | null;
  published: number;
}

interface TenantRow {
  id: string;
  name: string;
  adminEmail: string;
  adminPhone: string | null;
  city: string | null;
  planId: string;
  plan: string;
  paidUntil: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'TRIAL' | 'SUSPENDED';
  currency: string;
  created: string;
  organizationId: string;
  isMultiBranch: number;
  welcomeJson?: string | null;
  trialStart?: string | null;
  trialEnd?: string | null;
  locationLat?: number | null;
  locationLng?: number | null;
  geofenceRadiusMeters?: number | null;
  requireLocationForShift?: number | null;
  businessType?: string | null;
}

const PLAN_SELECT = `SELECT p.id, p.name, p.price_minor AS priceMinor, p.currency,
  p.billing_period AS billingPeriod, p.max_terminals AS maxTerminals,
  p.max_items AS maxItems, p.max_branches AS maxBranches, p.max_employees AS maxEmployees,
  p.description, p.features_json AS featuresJson, p.entitlements_json AS entitlementsJson,
  p.popular AS popular, p.badge AS badge,
  p.ideal_for AS idealFor, p.term_discounts_json AS termDiscountsJson, p.published FROM plans p`;

const TENANT_SELECT = `SELECT t.id, t.name, t.admin_email AS adminEmail,
  t.admin_phone AS adminPhone, t.city, t.plan_id AS planId, p.name AS plan,
  t.paid_until AS paidUntil, t.status, t.currency, t.created_at AS created,
  t.organization_id AS organizationId, t.is_multi_branch AS isMultiBranch,
  t.welcome_json AS welcomeJson, t.trial_start AS trialStart, t.trial_end AS trialEnd,
  t.location_lat AS locationLat, t.location_lng AS locationLng,
  t.geofence_radius_meters AS geofenceRadiusMeters,
  t.require_location_for_shift AS requireLocationForShift,
  t.business_type AS businessType
  FROM tenants t JOIN plans p ON p.id = t.plan_id`;

export async function onRequest(context: {
  request: Request;
  env: Env;
  params: unknown;
}): Promise<Response> {
  const runtimeEnv = context.env as unknown as Record<string, unknown>;
  const runtimeScope = runtimeEnv.CF_PAGES_URL ?? runtimeEnv.CF_PAGES_BRANCH;
  setRateLimitScope(typeof runtimeScope === 'string' ? runtimeScope : null);
  const metering = beginD1Metering(context.env);
  const response = await routeRequest({
    ...context,
    env: metering?.env ?? context.env
  });
  return metering ? metering.finish(response) : response;
}

/** The production route handler; the outer function only adds local metering. */
async function routeRequest(context: {
  request: Request;
  env: Env;
  params: unknown;
}): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);

  try {
    if (request.method === 'OPTIONS') {
      return json({ error: 'cors_not_supported' }, 405);
    }

    const authResponse = await handleAuthRequest(request, env);
    if (authResponse) return authResponse;

    const posResponse = await handlePosRequest(request, env, url);
    if (posResponse) return posResponse;

    const inventoryScaleResponse = await handleInventoryScaleRequest(request, env, url);
    if (inventoryScaleResponse) return inventoryScaleResponse;

    const supermarketManagementResponse = await handleSupermarketManagementRequest(request, env, url);
    if (supermarketManagementResponse) return supermarketManagementResponse;

    // Central role gate. Every route listed in the shared permission matrix is
    // checked here, before the handler runs, so a route can never be reached by
    // the wrong role even if a handler forgets its own check.
    const routeRule = matchApiRouteRule(request.method, url.pathname);
    if (routeRule && !routeRule.public) {
      const actor = await requireSession(request, env);
      if (!can(actor.role, routeRule.permission)) {
        throw new HttpError(403, 'action_not_allowed');
      }
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      let databaseReady = false;
      try {
        const probe = await requireDatabase(env).prepare(
          `SELECT COUNT(*) AS count FROM sqlite_master
           WHERE type IN ('table', 'view') AND name IN (
               'users', 'tenants', 'plans', 'time_entries', 'inventory_items', 'inventory_categories',
             'pos_sales', 'pos_registers', 'pos_register_sessions'
           )`
        ).first<{ count: number }>();
             databaseReady = Number(probe?.count) === 9;
      } catch (error) {
        console.error('Health check could not verify D1 readiness.', {
          error: error instanceof Error ? error.message : 'Unknown error'
        });
      }
      const devBypass = devAuthBypassEnabled(env);
      const mailConfigured = emailDeliveryConfigured(env);
      const captchaConfigured = Boolean(env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY);
      const mfaConfigured = Boolean(env.BOOTSTRAP_ADMIN_TOTP_SECRET);
      const licenseSigningConfigured = Boolean(env.LICENSE_SIGNING_SECRET && env.LICENSE_SIGNING_SECRET.length >= 32);
      const posSessionConfigured = Boolean(env.POS_SESSION_SECRET && env.POS_SESSION_SECRET.length >= 32);
      const authConfigured = Boolean(
        env.BOOTSTRAP_ADMIN_EMAIL && env.BOOTSTRAP_ADMIN_TOKEN && env.BOOTSTRAP_ADMIN_TOKEN.length >= 32 &&
        superAdminPinConfigured(env) &&
        env.EMPLOYEE_PIN_PEPPER && env.EMPLOYEE_PIN_PEPPER.length >= 32 &&
        posSessionConfigured
      );
      // A published worker must prove email, CAPTCHA, MFA and licensing are
      // usable; only a local dev process may claim readiness without them.
      const registrationReady = devBypass || (mailConfigured && captchaConfigured);
      const superAdminMfaReady = devBypass || mfaConfigured;
      const ready = Boolean(env.DB) && databaseReady && authConfigured && registrationReady &&
        superAdminMfaReady && (devBypass || licenseSigningConfigured);
      return json({
        status: ready ? 'ready' : 'degraded',
        databaseConfigured: Boolean(env.DB),
        databaseReady,
        authConfigured,
        posSessionConfigured,
        mailConfigured,
        captchaConfigured,
        registrationReady,
        superAdminMfaReady,
        licenseSigningConfigured,
        devAuthBypass: devBypass,
        timestamp: new Date().toISOString()
      }, ready ? 200 : 503);
    }

    if (url.pathname === '/api/plans' && request.method === 'GET') {
      const db = requireDatabase(env);
      const { results } = await db.prepare(`${PLAN_SELECT} WHERE p.published = 1 ORDER BY p.price_minor`)
        .all<PlanRow>();
      return json({ success: true, plans: results.map(publicPlan) });
    }

    if (url.pathname === '/api/content' && request.method === 'GET') {
      const db = requireDatabase(env);
      const content = await db.prepare(
        'SELECT published_json AS content, version FROM site_content WHERE id = ?'
      ).bind('landing').first<{ content: string; version: number }>();
      if (!content) throw new HttpError(404, 'published_content_not_found');
      return json({ success: true, content: JSON.parse(content.content), version: content.version });
    }

    if (url.pathname === '/api/content/draft' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const content = await requireDatabase(env).prepare(
        'SELECT draft_json AS content, version FROM site_content WHERE id = ?'
      ).bind('landing').first<{ content: string; version: number }>();
      if (!content) throw new HttpError(404, 'site_content_not_found');
      return json({ success: true, content: JSON.parse(content.content), version: content.version });
    }

    if (url.pathname === '/api/tenant/lookup' && request.method === 'GET') {
      const tenantId = url.searchParams.get('tenantId') || '';
      if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new HttpError(404, 'workspace_not_found');
      const tenant = await requireDatabase(env).prepare(
        `SELECT t.id, t.name, t.city, t.status, t.currency,
          t.organization_id AS organizationId, t.is_multi_branch AS isMultiBranch
         FROM tenants t
         WHERE t.id = ? AND t.status IN ('ACTIVE', 'TRIAL')
           AND (t.paid_until IS NULL OR t.paid_until >= ?)`
      ).bind(tenantId, new Date().toISOString().slice(0, 10))
        .first<{
          id: string; name: string; city: string | null; status: string; currency: string;
          organizationId: string; isMultiBranch: number;
        }>();
      if (!tenant) throw new HttpError(404, 'workspace_inactive');
      // This endpoint is reachable without a session (it powers shared workspace
      // links), so it must never expose plan, billing or owner contact details.
      return json({ success: true, tenant: {
        id: tenant.id,
        name: tenant.name,
        city: tenant.city || undefined,
        plan: '',
        planId: '',
        paidUntil: '',
        status: tenant.status,
        currency: tenant.currency,
        created: '',
        organizationId: tenant.organizationId,
        isMultiBranch: Boolean(tenant.isMultiBranch)
      } });
    }

    if (url.pathname === '/api/tenant/entitlements' && request.method === 'GET') {
      const user = await requireSession(request, env);
      const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
      if (!tenantId) throw new HttpError(400, 'workspace_id_required');
      if (user.role !== 'platform_admin' && user.tenantId !== tenantId) {
        throw new HttpError(403, 'workspace_forbidden');
      }
      // Plan, billing and usage details are Owner-only. The shared permission
      // matrix already rejects non-Owner sessions with 403 before this point.
      if (!can(user.role, 'plan.view')) {
        throw new HttpError(403, 'owner_only_billing');
      }
      const access = await loadTenantAccess(requireDatabase(env), tenantId);
      return json({ success: true, entitlements: publicEntitlements(access) });
    }

    if (url.pathname.startsWith('/api/invite/')) {
      return await inviteRequest(request, env, url);
    }

    if (url.pathname === '/api/tenant/billing' && request.method === 'GET') {
      const user = await requireSession(request, env);
      const tenantId = url.searchParams.get('tenantId') || user.tenantId || '';
      if (!tenantId) throw new HttpError(400, 'workspace_id_required');
      if (user.role !== 'platform_admin' && user.tenantId !== tenantId) {
        throw new HttpError(403, 'workspace_forbidden');
      }
      if (!can(user.role, 'plan.view')) throw new HttpError(403, 'owner_only_billing');
      const db = requireDatabase(env);
      const [invoices, codes, renewals] = await Promise.all([
        db.prepare(
          `SELECT id, amount_minor AS amountMinor, currency, plan_id AS planId, term_months AS termMonths,
             status, issued_at AS issuedAt, paid_at AS paidAt, note
           FROM tenant_invoices WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 50`
        ).bind(tenantId).all<Record<string, unknown>>(),
        db.prepare(
          `SELECT id, plan_id AS planId, term_months AS termMonths, amount_minor AS amountMinor,
             currency, code_hint AS codeHint, issued_at AS issuedAt, expires_at AS expiresAt,
             used_at AS usedAt, revoked_at AS revokedAt
           FROM license_codes WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 50`
        ).bind(tenantId).all<Record<string, unknown>>(),
        db.prepare(
          `SELECT id, plan_id AS planId, term_months AS termMonths, status, note,
             created_at AS createdAt, resolved_at AS resolvedAt
           FROM renewal_requests WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20`
        ).bind(tenantId).all<Record<string, unknown>>()
      ]);
      return json({
        success: true,
        billing: {
          invoices: invoices.results,
          codes: codes.results,
          renewalRequests: renewals.results
        }
      });
    }

    if (url.pathname === '/api/tenant/activate-code' && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      const tenantId = user.tenantId || '';
      if (!tenantId) throw new HttpError(400, 'workspace_id_required');
      if (!can(user.role, 'plan.view')) throw new HttpError(403, 'owner_only_billing');
      const body = await readJson<{ code?: unknown }>(request, 8_192);
      if (typeof body.code !== 'string' || body.code.trim().length < 20 || body.code.trim().length > 512) {
        throw new HttpError(400, 'invalid_activation_code');
      }
      let secret: string;
      try {
        secret = licenseSecret(env);
      } catch {
        throw new HttpError(503, 'activation_unavailable');
      }
      const code = body.code.trim();
      const payload = await verifyLicenseCode(secret, code);
      if (!payload || payload.t !== tenantId) throw new HttpError(400, 'invalid_activation_code');
      const db = requireDatabase(env);
      const record = await db.prepare(
        `SELECT id, tenant_id AS tenantId, plan_id AS planId, term_months AS termMonths,
           used_at AS usedAt, revoked_at AS revokedAt, expires_at AS expiresAt,
           amount_minor AS amountMinor, currency
         FROM license_codes WHERE code_hash = ?`
      ).bind(await hashCode(code)).first<{
        id: string; tenantId: string; planId: string; termMonths: number;
        usedAt: string | null; revokedAt: string | null; expiresAt: string;
        amountMinor: number; currency: string;
      }>();
      if (!record) throw new HttpError(400, 'invalid_activation_code');
      if (record.tenantId !== tenantId) throw new HttpError(403, 'activation_code_other_workspace');
      if (record.usedAt) throw new HttpError(409, 'activation_code_used');
      if (record.revokedAt) throw new HttpError(409, 'activation_code_revoked');
      if (new Date(record.expiresAt).getTime() < Date.now()) throw new HttpError(410, 'activation_code_expired');
      const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(record.planId).first<PlanRow>();
      if (!plan) throw new HttpError(409, 'activation_plan_missing');
      const tenant = await db.prepare(
        'SELECT paid_until AS paidUntil, status FROM tenants WHERE id = ?'
      ).bind(tenantId).first<{ paidUntil: string | null; status: string }>();
      if (!tenant) throw new HttpError(404, 'tenant_not_found');
      const now = new Date();
      const paidUntil = record.termMonths >= 1200
        ? '9999-12-31T00:00:00.000Z'
        : extendPaidUntil(tenant.status === 'ACTIVE' ? tenant.paidUntil : null, record.termMonths, now);
      const nowIso = now.toISOString();
      const invoiceId = id();
      await db.batch([
        db.prepare(
          `UPDATE tenants SET plan_id = ?, status = 'ACTIVE', paid_until = ? WHERE id = ?`
        ).bind(record.planId, paidUntil, tenantId),
        db.prepare('UPDATE license_codes SET used_at = ?, used_by = ? WHERE id = ?')
          .bind(nowIso, user.id, record.id),
        db.prepare(
          `INSERT INTO tenant_invoices
             (id, tenant_id, amount_minor, currency, plan_id, term_months, status, issued_at, paid_at, note, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?)`
        ).bind(
          invoiceId, tenantId, record.amountMinor, record.currency, record.planId,
          record.termMonths, nowIso, nowIso, `Activation code ${payload.n}`, user.id
        )
      ]);
      await audit(db, user.id, tenantId, 'billing.code_redeemed', 'license_code', record.id, {
        planId: record.planId,
        termMonths: record.termMonths,
        paidUntil
      });
      await adminAudit(db, user.id, 'billing.code_redeemed', 'tenant', tenantId, {
        planId: record.planId,
        termMonths: record.termMonths,
        paidUntil
      });
      return json({ success: true, planId: record.planId, paidUntil, invoiceId });
    }

    if (url.pathname === '/api/tenant/renewal-request' && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      const tenantId = user.tenantId || '';
      if (!tenantId) throw new HttpError(400, 'workspace_id_required');
      if (!can(user.role, 'plan.view')) throw new HttpError(403, 'owner_only_billing');
      const body = await readJson<{ planId?: unknown; termMonths?: unknown; note?: unknown }>(request, 4_096);
      const planId = typeof body.planId === 'string' ? body.planId : '';
      const termMonths = Number(body.termMonths);
      if (!planId || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 1200) {
        throw new HttpError(400, 'invalid_renewal_request');
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null;
      const db = requireDatabase(env);
      const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(planId).first<PlanRow>();
      if (!plan) throw new HttpError(404, 'plan_not_found');
      const requestId = id();
      await db.prepare(
        `INSERT INTO renewal_requests (id, tenant_id, requested_by, plan_id, term_months, status, note, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
      ).bind(requestId, tenantId, user.id, planId, termMonths, note, new Date().toISOString()).run();
      await audit(db, user.id, tenantId, 'billing.renewal_requested', 'renewal_request', requestId, {
        planId,
        termMonths
      });
      await adminAudit(db, user.id, 'billing.renewal_requested', 'tenant', tenantId, { planId, termMonths });
      return json({ success: true, requestId }, 201);
    }

    if (url.pathname === '/api/support/tickets' && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      const body = await readJson<{
        category?: unknown; subject?: unknown; message?: unknown;
        locale?: unknown; appVersion?: unknown; branch?: unknown;
      }>(request, 16_384);
      const categories = ['technical', 'billing', 'account', 'feature', 'other'];
      const category = typeof body.category === 'string' && categories.includes(body.category)
        ? body.category : 'other';
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (subject.length < 3 || subject.length > 160 || message.length < 10 || message.length > 5_000) {
        throw new HttpError(400, 'invalid_support_ticket');
      }
      const locale = typeof body.locale === 'string' && body.locale.startsWith('ar') ? 'ar' : 'en';
      const number = ticketNumber();
      const ticketId = id();
      const now = new Date().toISOString();
      const db = requireDatabase(env);
      await db.prepare(
        `INSERT INTO support_tickets
           (id, ticket_number, tenant_id, user_id, name, email, category, subject, message,
            status, locale, app_version, role, branch, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`
      ).bind(
        ticketId, number, user.tenantId, user.id, user.name || user.email, user.email, category,
        subject, message, locale,
        typeof body.appVersion === 'string' ? body.appVersion.slice(0, 40) : null,
        user.role,
        typeof body.branch === 'string' ? body.branch.slice(0, 120) : null,
        now, now
      ).run();
      const delivery = await sendSupportAckEmail(env, {
        to: user.email,
        name: user.name || user.email,
        ticketNumber: number,
        subject,
        language: locale
      });
      await audit(db, user.id, user.tenantId, 'support.ticket_created', 'support_ticket', ticketId, {
        ticketNumber: number,
        category
      });
      return json({ success: true, ticket: { id: ticketId, ticketNumber: number }, emailSent: delivery.sent }, 201);
    }

    if (url.pathname === '/api/support/tickets' && request.method === 'GET') {
      const user = await requireSession(request, env);
      const db = requireDatabase(env);
      const { results } = await db.prepare(
        `SELECT id, ticket_number AS ticketNumber, category, subject, message, status,
           created_at AS createdAt, updated_at AS updatedAt
         FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
      ).bind(user.id).all<Record<string, unknown>>();
      const tickets = await Promise.all(results.map(async ticket => {
        const replies = await db.prepare(
          `SELECT id, author_role AS authorRole, body, created_at AS createdAt
           FROM support_ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC`
        ).bind(String(ticket.id)).all<Record<string, unknown>>();
        return { ...ticket, replies: replies.results };
      }));
      return json({ success: true, tickets, supportEmail: supportEmail(env) });
    }

    if (url.pathname.startsWith('/api/support/tickets/') && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      const rest = url.pathname.slice('/api/support/tickets/'.length);
      const [ticketId, action] = rest.split('/');
      if (!ticketId || action !== 'replies') throw new HttpError(404, 'not_found');
      const body = await readJson<{ body?: unknown }>(request, 8_192);
      const replyBody = typeof body.body === 'string' ? body.body.trim() : '';
      if (replyBody.length < 2 || replyBody.length > 4_000) throw new HttpError(400, 'invalid_reply');
      const db = requireDatabase(env);
      const ticket = await db.prepare(
        'SELECT id, user_id AS userId, status FROM support_tickets WHERE id = ?'
      ).bind(ticketId).first<{ id: string; userId: string; status: string }>();
      if (!ticket) throw new HttpError(404, 'support_ticket_not_found');
      const isPlatform = user.role === 'platform_admin';
      if (!isPlatform && ticket.userId !== user.id) throw new HttpError(403, 'support_ticket_forbidden');
      if (ticket.status === 'closed') throw new HttpError(409, 'support_ticket_closed');
      const now = new Date().toISOString();
      await db.batch([
        db.prepare(
          `INSERT INTO support_ticket_replies (id, ticket_id, author_id, author_role, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(id(), ticketId, user.id, isPlatform ? 'platform' : 'user', replyBody, now),
        db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?')
          .bind(isPlatform ? 'replied' : 'open', now, ticketId)
      ]);
      return json({ success: true }, 201);
    }

    if (url.pathname === '/api/tenants' && request.method === 'GET') {
      const user = await requireSession(request, env);
      const db = requireDatabase(env);
      if (user.role === 'platform_admin') {
        const { results } = await db.prepare(`${TENANT_SELECT} ORDER BY t.created_at DESC`).all<TenantRow>();
        return json({ success: true, tenants: results.map(publicTenant) });
      }
      if (!user.tenantId) throw new HttpError(403, 'tenant_not_assigned');
      const tenant = await db.prepare(`${TENANT_SELECT} WHERE t.id = ?`).bind(user.tenantId).first<TenantRow>();
      if (!tenant) return json({ success: true, tenants: [] });
      // Billing, plan and owner contact details are Owner-only.
      const tenantView = can(user.role, 'plan.view') ? publicTenant(tenant) : redactedTenant(tenant);
      return json({ success: true, tenants: [tenantView] });
    }

    if (url.pathname === '/api/tenants/register' && request.method === 'POST') {
      throw new HttpError(410, 'use_register_endpoint');
    }

    if (url.pathname.startsWith('/api/tenants/')) {
      requireSameOrigin(request);
      const tenantId = decodeURIComponent(url.pathname.slice('/api/tenants/'.length));
      if (!tenantId || tenantId.includes('/')) throw new HttpError(404, 'tenant_not_found');
      const actor = await requireTenantRole(request, env, tenantId, ['owner', 'admin']);
      if (request.method !== 'PUT') throw new HttpError(405, 'method_not_allowed');
      return await updateTenant(requireDatabase(env), tenantId, request, actor);
    }

    if (url.pathname === '/api/superadmin/audit' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const { results } = await requireDatabase(env).prepare(
        `SELECT id, actor_id AS actorId, action, entity_type AS entityType, entity_id AS entityId,
          details_json AS detailsJson, created_at AS createdAt
         FROM admin_audit_log ORDER BY created_at DESC LIMIT ?`
      ).bind(limit).all<Record<string, string>>();
      return json({
        success: true,
        entries: results.map(entry => ({
          id: entry.id,
          actorId: entry.actorId,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          details: safeJson(entry.detailsJson),
          createdAt: entry.createdAt
        }))
      });
    }

    if (url.pathname === '/api/superadmin/analytics' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const db = requireDatabase(env);
      const row = await db.prepare(
        `SELECT COUNT(*) AS totalTenants,
          SUM(CASE WHEN status IN ('ACTIVE', 'TRIAL') THEN 1 ELSE 0 END) AS activeTenants
         FROM tenants`
      ).first<{ totalTenants: number; activeTenants: number }>();
      const revenue = await db.prepare(
        `SELECT SUM(p.price_minor) AS monthlyRecurringRevenueMinor
         FROM tenants t JOIN plans p ON p.id = t.plan_id
         WHERE t.status = 'ACTIVE' AND p.billing_period = 'monthly'`
      ).first<{ monthlyRecurringRevenueMinor: number | null }>();
      return json({
        success: true,
        analytics: {
          totalTenants: row?.totalTenants || 0,
          activeTenants: row?.activeTenants || 0,
          monthlyRecurringRevenueMinor: revenue?.monthlyRecurringRevenueMinor || 0
        }
      });
    }

    if (url.pathname === '/api/superadmin/license-codes' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const { results } = await requireDatabase(env).prepare(
        `SELECT c.id, c.tenant_id AS tenantId, t.name AS tenantName, c.plan_id AS planId,
           p.name AS planName, c.term_months AS termMonths, c.amount_minor AS amountMinor,
           c.currency, c.code_hint AS codeHint, c.issued_at AS issuedAt, c.expires_at AS expiresAt,
           c.used_at AS usedAt, c.revoked_at AS revokedAt, c.emailed_to AS emailedTo
         FROM license_codes c
         JOIN tenants t ON t.id = c.tenant_id
         LEFT JOIN plans p ON p.id = c.plan_id
         ORDER BY c.issued_at DESC LIMIT 200`
      ).all<Record<string, unknown>>();
      return json({ success: true, codes: results });
    }

    if (url.pathname === '/api/superadmin/license-codes' && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const body = await readJson<{
        tenantId?: unknown; planId?: unknown; termMonths?: unknown;
        expiresInDays?: unknown; sendEmail?: unknown; note?: unknown;
      }>(request, 4_096);
      const tenantId = typeof body.tenantId === 'string' ? body.tenantId : '';
      const planId = typeof body.planId === 'string' ? body.planId : '';
      const termMonths = Number(body.termMonths);
      const expiresInDays = Number(body.expiresInDays ?? 30);
      if (!tenantId || !planId || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 1200) {
        throw new HttpError(400, 'invalid_license_code_request');
      }
      if (!Number.isFinite(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
        throw new HttpError(400, 'invalid_code_expiry');
      }
      let secret: string;
      try {
        secret = licenseSecret(env);
      } catch {
        throw new HttpError(503, 'activation_unavailable');
      }
      const db = requireDatabase(env);
      const tenant = await db.prepare(
        'SELECT id, name, admin_email AS adminEmail FROM tenants WHERE id = ?'
      ).bind(tenantId).first<{ id: string; name: string; adminEmail: string }>();
      if (!tenant) throw new HttpError(404, 'tenant_not_found');
      const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(planId).first<PlanRow>();
      if (!plan) throw new HttpError(404, 'plan_not_found');
      const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();
      const generated = await createLicenseCode(secret, { tenantId, planId, months: termMonths, expiresAt });
      const discounts = parseTermDiscounts(plan.termDiscountsJson);
      const amountMinor = termTotalMinor(
        { priceMinor: plan.priceMinor, billingPeriod: plan.billingPeriod },
        termMonths,
        discounts[String(termMonths)] || 0
      );
      const codeId = id();
      const now = new Date().toISOString();
      await db.prepare(
        `INSERT INTO license_codes
           (id, tenant_id, plan_id, term_months, amount_minor, currency, code_hash, code_hint,
            issued_by, issued_at, expires_at, emailed_to, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        codeId, tenantId, planId, termMonths, amountMinor, plan.currency,
        generated.hash, generated.hint, user.id, now, expiresAt,
        body.sendEmail === false ? null : tenant.adminEmail,
        typeof body.note === 'string' ? body.note.slice(0, 500) : null
      ).run();
      let emailSent = false;
      if (body.sendEmail !== false) {
        const tenantLanguage = await db.prepare(
          'SELECT default_language AS language FROM tenants WHERE id = ?'
        ).bind(tenantId).first<{ language: string }>();
        const delivery = await sendLicenseCodeEmail(env, {
          to: tenant.adminEmail,
          businessName: tenant.name,
          planName: plan.name,
          months: termMonths,
          code: generated.code,
          expiresAt: expiresAt.slice(0, 10),
          language: tenantLanguage?.language || 'en'
        });
        emailSent = delivery.sent;
      }
      await adminAudit(db, user.id, 'billing.code_issued', 'tenant', tenantId, {
        planId,
        termMonths,
        codeId
      });
      return json({
        success: true,
        code: {
          id: codeId,
          code: generated.code,
          hint: generated.hint,
          expiresAt,
          amountMinor,
          currency: plan.currency,
          emailSent
        }
      }, 201);
    }

    if (url.pathname.startsWith('/api/superadmin/license-codes/') && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const rest = url.pathname.slice('/api/superadmin/license-codes/'.length);
      const [codeId, action] = rest.split('/');
      if (!codeId || action !== 'revoke') throw new HttpError(404, 'not_found');
      const db = requireDatabase(env);
      const row = await db.prepare(
        'SELECT id, used_at AS usedAt FROM license_codes WHERE id = ?'
      ).bind(codeId).first<{ id: string; usedAt: string | null }>();
      if (!row) throw new HttpError(404, 'license_code_not_found');
      if (row.usedAt) throw new HttpError(409, 'license_code_already_used');
      await db.prepare('UPDATE license_codes SET revoked_at = ? WHERE id = ?')
        .bind(new Date().toISOString(), codeId).run();
      await adminAudit(db, user.id, 'billing.code_revoked', 'license_code', codeId, {});
      return json({ success: true });
    }

    if (url.pathname === '/api/superadmin/renewal-requests' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const { results } = await requireDatabase(env).prepare(
        `SELECT r.id, r.tenant_id AS tenantId, t.name AS tenantName, t.admin_email AS adminEmail,
           r.plan_id AS planId, p.name AS planName, r.term_months AS termMonths, r.status,
           r.note, r.created_at AS createdAt, r.resolved_at AS resolvedAt
         FROM renewal_requests r
         JOIN tenants t ON t.id = r.tenant_id
         LEFT JOIN plans p ON p.id = r.plan_id
         ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC
         LIMIT 200`
      ).all<Record<string, unknown>>();
      return json({ success: true, requests: results });
    }

    if (url.pathname.startsWith('/api/superadmin/renewal-requests/') && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const rest = url.pathname.slice('/api/superadmin/renewal-requests/'.length);
      const [requestId, action] = rest.split('/');
      if (!requestId || action !== 'resolve') throw new HttpError(404, 'not_found');
      const body = await readJson<{ status?: unknown }>(request, 2_048);
      const status = body.status;
      if (status !== 'approved' && status !== 'rejected') throw new HttpError(400, 'invalid_resolution');
      const db = requireDatabase(env);
      const requestRow = await db.prepare(
        `SELECT r.id, r.tenant_id AS tenantId, r.plan_id AS planId, r.term_months AS termMonths,
           r.status, t.name AS tenantName, t.admin_email AS adminEmail
         FROM renewal_requests r JOIN tenants t ON t.id = r.tenant_id WHERE r.id = ?`
      ).bind(requestId).first<{
        id: string; tenantId: string; planId: string; termMonths: number;
        status: string; tenantName: string; adminEmail: string;
      }>();
      if (!requestRow) throw new HttpError(404, 'renewal_request_not_found');
      if (requestRow.status !== 'pending') throw new HttpError(409, 'renewal_request_already_resolved');
      const now = new Date().toISOString();
      if (status === 'rejected') {
        await db.prepare(
          `UPDATE renewal_requests SET status = 'rejected', resolved_at = ?, resolved_by = ? WHERE id = ?`
        ).bind(now, user.id, requestId).run();
        await adminAudit(db, user.id, 'billing.renewal_rejected', 'renewal_request', requestId, {});
        return json({ success: true });
      }
      let secret: string;
      try {
        secret = licenseSecret(env);
      } catch {
        throw new HttpError(503, 'activation_unavailable');
      }
      const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(requestRow.planId).first<PlanRow>();
      if (!plan) throw new HttpError(409, 'activation_plan_missing');
      const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const generated = await createLicenseCode(secret, {
        tenantId: requestRow.tenantId,
        planId: requestRow.planId,
        months: requestRow.termMonths,
        expiresAt
      });
      const discounts = parseTermDiscounts(plan.termDiscountsJson);
      const amountMinor = termTotalMinor(
        { priceMinor: plan.priceMinor, billingPeriod: plan.billingPeriod },
        requestRow.termMonths,
        discounts[String(requestRow.termMonths)] || 0
      );
      const codeId = id();
      await db.batch([
        db.prepare(
          `INSERT INTO license_codes
             (id, tenant_id, plan_id, term_months, amount_minor, currency, code_hash, code_hint,
              issued_by, issued_at, expires_at, emailed_to, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          codeId, requestRow.tenantId, requestRow.planId, requestRow.termMonths,
          amountMinor, plan.currency, generated.hash, generated.hint, user.id, now, expiresAt,
          requestRow.adminEmail, 'Issued from renewal request'
        ),
        db.prepare(
          `INSERT INTO tenant_invoices
             (id, tenant_id, amount_minor, currency, plan_id, term_months, status, issued_at, note, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        ).bind(
          id(), requestRow.tenantId, amountMinor, plan.currency, requestRow.planId,
          requestRow.termMonths, now, 'Renewal request approved', user.id
        ),
        db.prepare(
          `UPDATE renewal_requests SET status = 'approved', resolved_at = ?, resolved_by = ? WHERE id = ?`
        ).bind(now, user.id, requestId)
      ]);
      const language = await db.prepare(
        'SELECT default_language AS language FROM tenants WHERE id = ?'
      ).bind(requestRow.tenantId).first<{ language: string }>();
      const delivery = await sendLicenseCodeEmail(env, {
        to: requestRow.adminEmail,
        businessName: requestRow.tenantName,
        planName: plan.name,
        months: requestRow.termMonths,
        code: generated.code,
        expiresAt: expiresAt.slice(0, 10),
        language: language?.language || 'en'
      });
      await adminAudit(db, user.id, 'billing.renewal_approved', 'renewal_request', requestId, {
        planId: requestRow.planId,
        termMonths: requestRow.termMonths,
        codeId
      });
      return json({
        success: true,
        code: generated.code,
        expiresAt,
        amountMinor,
        emailSent: delivery.sent
      });
    }

    if (url.pathname === '/api/superadmin/support-tickets' && request.method === 'GET') {
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const db = requireDatabase(env);
      const { results } = await db.prepare(
        `SELECT s.id, s.ticket_number AS ticketNumber, s.tenant_id AS tenantId, t.name AS tenantName,
           s.name, s.email, s.category, s.subject, s.message, s.status, s.locale,
           s.app_version AS appVersion, s.role, s.branch, s.created_at AS createdAt, s.updated_at AS updatedAt
         FROM support_tickets s LEFT JOIN tenants t ON t.id = s.tenant_id
         ORDER BY CASE s.status WHEN 'open' THEN 0 WHEN 'replied' THEN 1 ELSE 2 END,
           s.created_at DESC LIMIT 200`
      ).all<Record<string, unknown>>();
      const tickets = await Promise.all(results.map(async ticket => {
        const replies = await db.prepare(
          `SELECT id, author_role AS authorRole, body, created_at AS createdAt
           FROM support_ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC`
        ).bind(String(ticket.id)).all<Record<string, unknown>>();
        return { ...ticket, replies: replies.results };
      }));
      return json({ success: true, tickets });
    }

    if (url.pathname.startsWith('/api/superadmin/support-tickets/') && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      const rest = url.pathname.slice('/api/superadmin/support-tickets/'.length);
      const [ticketId, action] = rest.split('/');
      if (!ticketId) throw new HttpError(404, 'not_found');
      const db = requireDatabase(env);
      const ticket = await db.prepare('SELECT id, status FROM support_tickets WHERE id = ?')
        .bind(ticketId).first<{ id: string; status: string }>();
      if (!ticket) throw new HttpError(404, 'support_ticket_not_found');
      if (action === 'reply') {
        const body = await readJson<{ body?: unknown }>(request, 8_192);
        const replyBody = typeof body.body === 'string' ? body.body.trim() : '';
        if (replyBody.length < 2 || replyBody.length > 4_000) throw new HttpError(400, 'invalid_reply');
        const now = new Date().toISOString();
        await db.batch([
          db.prepare(
            `INSERT INTO support_ticket_replies (id, ticket_id, author_id, author_role, body, created_at)
             VALUES (?, ?, ?, 'platform', ?, ?)`
          ).bind(id(), ticketId, user.id, replyBody, now),
          db.prepare(`UPDATE support_tickets SET status = 'replied', updated_at = ? WHERE id = ?`)
            .bind(now, ticketId)
        ]);
        return json({ success: true }, 201);
      }
      if (action === 'status') {
        const body = await readJson<{ status?: unknown }>(request, 1_024);
        if (body.status !== 'open' && body.status !== 'replied' && body.status !== 'closed') {
          throw new HttpError(400, 'invalid_support_status');
        }
        await db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?')
          .bind(body.status, new Date().toISOString(), ticketId).run();
        return json({ success: true });
      }
      throw new HttpError(404, 'not_found');
    }


    if (url.pathname.startsWith('/api/plans/')) {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      if (request.method !== 'PUT') throw new HttpError(405, 'method_not_allowed');
      const planId = decodeURIComponent(url.pathname.slice('/api/plans/'.length));
      return await updatePlan(requireDatabase(env), planId, request, user);
    }

    if (url.pathname === '/api/plans' && request.method === 'POST') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      return await createPlan(requireDatabase(env), request, user);
    }

    if (url.pathname === '/api/content' && request.method === 'PUT') {
      requireSameOrigin(request);
      const user = await requireSession(request, env);
      requireRole(user, ['platform_admin']);
      return await updateContent(requireDatabase(env), request, user);
    }

    if (url.pathname === '/api/inventory' && request.method === 'GET') {
      const tenantId = url.searchParams.get('tenantId') || '';
      const { user } = await requireTenantAccess(
        request, env, tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true }
      );
      const { results } = await requireDatabase(env).prepare(
        'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? ORDER BY name COLLATE NOCASE'
      ).bind(tenantId).all<{ dataJson: string }>();
      const items = results.map(row => {
        const item = JSON.parse(row.dataJson) as Record<string, unknown>;
        if (!can(user.role, 'pos.cost.view')) {
          delete item.unitCost;
          delete item.costMinor;
          delete item.cost;
          delete item.profitMinor;
          delete item.profit;
          delete item.marginBps;
          delete item.margin;
          delete item.grossProfit;
          delete item.grossMargin;
        }
        return item;
      });
      return json({ success: true, items });
    }

    if (url.pathname === '/api/inventory' && request.method === 'PUT') {
      requireSameOrigin(request);
      const body = await readJson<{ tenantId?: unknown; items?: unknown; operationIds?: unknown }>(request, 512_000);
      if (typeof body.tenantId !== 'string' || !Array.isArray(body.items) ||
          body.items.length < 1 || body.items.length > 5_000 ||
          (body.operationIds !== undefined && (!Array.isArray(body.operationIds) || body.operationIds.length > 1_000))) {
        throw new HttpError(400, 'tenant_and_items_required');
      }
      const operationIds = (body.operationIds || []).map(value => {
        if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) {
          throw new HttpError(400, 'invalid_operation_id');
        }
        return value;
      });
      if (new Set(operationIds).size !== operationIds.length) {
        throw new HttpError(400, 'duplicate_operation_id');
      }
      const { user } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin', 'manager']);
      return await saveInventory(requireDatabase(env), user.tenantId || body.tenantId, user, body.items, operationIds);
    }

    if (url.pathname === '/api/sync' && request.method === 'POST') {
      requireSameOrigin(request);
      const body = await readJson<{ cafeId?: unknown; actions?: unknown }>(request, 256_000);
      if (typeof body.cafeId !== 'string' || !Array.isArray(body.actions) ||
          body.actions.length < 1 || body.actions.length > 20) {
        throw new HttpError(400, 'tenant_and_operations_required');
      }
      const { user } = await requireTenantAccess(request, env, body.cafeId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
      return await persistSyncOperations(requireDatabase(env), body.cafeId, user, body.actions);
    }

    // Public work-email confirmation. The single-use token is the only
    // authenticator, so this must run before the session gate in
    // workforceRequest(). GET never consumes the token (mail scanners cannot
    // burn it); the confirmation form POST does.
    if (url.pathname === '/api/workforce/verify-email' &&
        (request.method === 'GET' || request.method === 'POST')) {
      const db = requireDatabase(env);
      if (request.method === 'GET') {
        const token = url.searchParams.get('token') || '';
        const outcome = await peekEmployeeVerificationToken(db, token);
        if (outcome !== 'ok') return employeeVerificationPage(outcome);
        return employeeVerificationConfirmPage(token);
      }
      const contentType = request.headers.get('content-type') || '';
      const token = contentType.includes('application/json')
        ? (await readJson<{ token?: unknown }>(request)).token
        : new URL(request.url).searchParams.get('token') || (await request.formData()).get('token');
      const outcome = await consumeEmployeeVerificationToken(db, token);
      return employeeVerificationPage(outcome);
    }

    if (url.pathname.startsWith('/api/workforce/')) {
      return await workforceRequest(request, env, url);
    }

    throw new HttpError(404, 'route_not_found');
  } catch (error) {
    if (error instanceof HttpError) {
      const code = normalizeErrorCode(error.code);
      return json(
        error.values && Object.keys(error.values).length
          ? { error: code, values: error.values }
          : { error: code },
        error.status
      );
    }
    console.error('API request failed', {
      path: url.pathname,
      method: request.method,
      error: error instanceof Error ? error.message : 'Unknown error'
    });
    if (url.pathname === '/api/auth/reset-password') {
      return json({
        error: 'request_failed',
        resetError: error instanceof Error ? error.message : 'Unknown error'
      }, 500);
    }
    return json({ error: 'request_failed' }, 500);
  }
}

function publicPlan(row: PlanRow) {
  let features: string[];
  try {
    const parsed: unknown = JSON.parse(row.featuresJson);
    features = Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch {
    features = [];
  }
  return {
    id: row.id,
    name: row.name,
    price: row.priceMinor / 100,
    currency: row.currency,
    billingPeriod: row.billingPeriod,
    maxTerminals: row.maxTerminals,
    maxItems: row.maxItems,
    maxBranches: row.maxBranches,
    maxEmployees: row.maxEmployees,
    description: row.description,
    features,
    entitlements: parseEntitlementsField(row.entitlementsJson),
    termDiscounts: parseTermDiscounts(row.termDiscountsJson),
    popular: Boolean(row.popular),
    badge: row.badge || undefined,
    idealFor: row.idealFor || undefined
  };
}

function parseEntitlementsField(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* ignore malformed entitlement payloads */
  }
  return {};
}

function parseTermDiscounts(raw?: string | null): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const discounts: Record<string, number> = {};
    for (const [months, value] of Object.entries(parsed as Record<string, unknown>)) {
      const term = Number(months);
      if (!Number.isInteger(term) || term < 1 || term > 1200) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) continue;
      discounts[String(term)] = value;
    }
    return discounts;
  } catch {
    return {};
  }
}

function parseWelcome(raw: string | null | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* ignore malformed welcome payloads */
  }
  return undefined;
}

function publicTenant(row: TenantRow) {
  return {
    id: row.id,
    name: row.name,
    adminEmail: row.adminEmail,
    adminPhone: row.adminPhone || undefined,
    city: row.city || undefined,
    planId: row.planId,
    plan: row.plan,
    paidUntil: row.paidUntil || '',
    status: row.status,
    currency: row.currency,
    created: row.created.slice(0, 10),
    organizationId: row.organizationId,
    isMultiBranch: Boolean(row.isMultiBranch),
    welcome: parseWelcome(row.welcomeJson),
    trialStart: row.trialStart || undefined,
    trialEnd: row.trialEnd || undefined,
    locationLat: row.locationLat ?? undefined,
    locationLng: row.locationLng ?? undefined,
    geofenceRadiusMeters: row.geofenceRadiusMeters ?? 100,
    requireLocationForShift: Boolean(row.requireLocationForShift),
    businessType: row.businessType || 'coffee_shop'
  };
}

/**
 * Tenant payload for roles that are not the business owner. Plan, billing dates,
 * subscription status and the owner's contact details are removed so a manager
 * or employee session can never read them from the API.
 */
function redactedTenant(row: TenantRow) {
  return {
    id: row.id,
    name: row.name,
    adminEmail: '',
    adminPhone: undefined,
    city: row.city || undefined,
    planId: '',
    plan: '',
    paidUntil: '',
    status: '' as TenantRow['status'] | '',
    currency: row.currency,
    created: '',
    organizationId: row.organizationId,
    isMultiBranch: Boolean(row.isMultiBranch),
    welcome: parseWelcome(row.welcomeJson),
    trialStart: undefined,
    trialEnd: undefined,
    locationLat: undefined,
    locationLng: undefined,
    geofenceRadiusMeters: row.geofenceRadiusMeters ?? 100,
    requireLocationForShift: Boolean(row.requireLocationForShift),
    businessType: row.businessType || 'coffee_shop'
  };
}

async function updateTenant(
  db: D1Database,
  tenantId: string,
  request: Request,
  actor: AuthenticatedUser
): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request, 1_000_000);
  const allowed = actor.role === 'platform_admin'
    ? ['name', 'adminEmail', 'adminPhone', 'city', 'planId', 'paidUntil', 'status', 'currency', 'welcome', 'locationLat', 'locationLng', 'geofenceRadiusMeters', 'requireLocationForShift', 'businessType']
    : ['name', 'adminPhone', 'city', 'currency', 'welcome', 'locationLat', 'locationLng', 'geofenceRadiusMeters', 'requireLocationForShift', 'businessType'];
  const keys = Object.keys(body);
  if (keys.length === 0 || keys.some(key => !allowed.includes(key))) {
    throw new HttpError(400, 'unsupported_tenant_fields');
  }
  if (keys.includes('currency')) {
    if (typeof body.currency !== 'string' || !isSupportedCurrencyCode(body.currency.trim().toUpperCase())) {
      throw new HttpError(400, 'invalid_currency');
    }
    const current = await db.prepare('SELECT currency FROM tenants WHERE id = ?')
      .bind(tenantId).first<{ currency: string }>();
    if (current && normalizeCurrencyCode(current.currency) !== body.currency.trim().toUpperCase()) {
      const usage = await db.prepare(
        `SELECT
          (SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?) AS inventory_count,
          (SELECT COUNT(*) FROM pos_sales WHERE tenant_id = ?) AS sales_count,
          (SELECT COUNT(*) FROM supermarket_expenses WHERE tenant_id = ?) AS expense_count,
          (SELECT COUNT(*) FROM supermarket_purchase_orders WHERE tenant_id = ?) AS purchase_count,
          (SELECT COUNT(*) FROM supermarket_customers WHERE tenant_id = ?) AS customer_count`
      ).bind(tenantId, tenantId, tenantId, tenantId, tenantId)
        .first<{ inventory_count: number; sales_count: number; expense_count: number; purchase_count: number; customer_count: number }>();
      if (usage && Object.values(usage).some(count => count > 0)) {
        throw new HttpError(409, 'currency_change_requires_migration');
      }
    }
  }
  const fields: string[] = [];
  const values: unknown[] = [];
  const columnMap: Record<string, string> = {
    name: 'name', adminEmail: 'admin_email', adminPhone: 'admin_phone',
    city: 'city', planId: 'plan_id', paidUntil: 'paid_until', status: 'status',
    currency: 'currency', welcome: 'welcome_json',
    locationLat: 'location_lat', locationLng: 'location_lng',
    geofenceRadiusMeters: 'geofence_radius_meters', requireLocationForShift: 'require_location_for_shift',
    businessType: 'business_type'
  };
  for (const key of keys) {
    const value = body[key];
    if (key === 'businessType') {
      const VALID_BUSINESS_TYPES = ['coffee_shop', 'restaurant', 'supermarket'];
      if (typeof value !== 'string' || !VALID_BUSINESS_TYPES.includes(value)) {
        throw new HttpError(400, 'invalid_business_type');
      }
      fields.push('business_type = ?');
      values.push(value);
      continue;
    }
    if (key === 'welcome') {
      if (value !== null && (typeof value !== 'object' || Array.isArray(value))) {
        throw new HttpError(400, 'invalid_welcome_content');
      }
      const normalized = value === null ? {} : value as Record<string, unknown>;
      const title = typeof normalized.title === 'string' ? normalized.title.slice(0, 160) : '';
      const welcomeBody = typeof normalized.body === 'string' ? normalized.body.slice(0, 2000) : '';
      const imageUrl = typeof normalized.imageUrl === 'string' ? normalized.imageUrl.slice(0, 400_000) : '';
      const highlights = Array.isArray(normalized.highlights)
        ? normalized.highlights.filter((item): item is string => typeof item === 'string').slice(0, 8).map(item => item.slice(0, 120))
        : [];
      const serialized = JSON.stringify({ title, body: welcomeBody, imageUrl, highlights });
      fields.push('welcome_json = ?');
      values.push(serialized);
      continue;
    }
    if (key === 'locationLat' || key === 'locationLng') {
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new HttpError(400, 'invalid_coordinate', { field: key });
      }
      if (key === 'locationLat' && value !== null && (value < -90 || value > 90)) {
        throw new HttpError(400, 'latitude_out_of_range');
      }
      if (key === 'locationLng' && value !== null && (value < -180 || value > 180)) {
        throw new HttpError(400, 'longitude_out_of_range');
      }
      fields.push(`${columnMap[key]} = ?`);
      values.push(value);
      continue;
    }
    if (key === 'geofenceRadiusMeters') {
      const radius = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
      if (radius === null || radius < 10 || radius > 50_000) {
        throw new HttpError(400, 'invalid_geofence_radius');
      }
      fields.push('geofence_radius_meters = ?');
      values.push(radius);
      continue;
    }
    if (key === 'requireLocationForShift') {
      const boolVal = value === true || value === 1 ? 1 : 0;
      fields.push('require_location_for_shift = ?');
      values.push(boolVal);
      continue;
    }
    if (typeof value !== 'string' || value.length > 254) throw new HttpError(400, 'invalid_field', { field: key });
    if (key === 'name' && value.trim().length < 2) throw new HttpError(400, 'invalid_business_name');
    if (key === 'status' && !['ACTIVE', 'EXPIRED', 'TRIAL', 'SUSPENDED'].includes(value)) {
      throw new HttpError(400, 'invalid_tenant_status');
    }
    if (key === 'adminEmail' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new HttpError(400, 'invalid_email');
    }
    if (key === 'currency' && !isSupportedCurrencyCode(value)) throw new HttpError(400, 'invalid_currency');
    if (key === 'paidUntil' && value !== '' && !isDate(value)) throw new HttpError(400, 'invalid_subscription_date');
    if (key === 'planId') {
      const plan = await db.prepare('SELECT id FROM plans WHERE id = ?').bind(value).first<{ id: string }>();
      if (!plan) throw new HttpError(400, 'plan_not_found');
    }
    fields.push(`${columnMap[key]} = ?`);
    values.push(value);
  }

  if (actor.role === 'platform_admin' && keys.includes('planId')) {
    // A tenant moving to a different plan adopts that plan's current entitlements.
    fields.push('grandfathered = 0', 'plan_snapshot_json = NULL');
  }
  if (keys.includes('paidUntil') && (await currentStatus(db, tenantId)) === 'TRIAL') {
    // Keep trial bookkeeping aligned when the paid/trial window is moved.
    fields.push('trial_end = ?');
    values.push(typeof body.paidUntil === 'string' && body.paidUntil !== '' ? body.paidUntil : null);
  }
  const result = await db.prepare(`UPDATE tenants SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values, tenantId).run();
  const tenant = await db.prepare(`${TENANT_SELECT} WHERE t.id = ?`).bind(tenantId).first<TenantRow>();
  if (!tenant || !result) throw new HttpError(404, 'tenant_not_found');
  await audit(db, actor.id, tenantId, 'tenant.updated', 'tenant', tenantId, { fields: keys });
  if (actor.role === 'platform_admin') {
    await adminAudit(db, actor.id, 'tenant.updated', 'tenant', tenantId, { fields: keys, planId: body.planId, status: body.status, paidUntil: body.paidUntil });
  }
  return json({ success: true, tenant: publicTenant(tenant) });
}

async function currentStatus(db: D1Database, tenantId: string): Promise<string | undefined> {
  const row = await db.prepare('SELECT status FROM tenants WHERE id = ?').bind(tenantId).first<{ status: string }>();
  return row?.status;
}

async function updatePlan(db: D1Database, planId: string, request: Request, actor: AuthenticatedUser): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  const fields: string[] = [];
  const values: unknown[] = [];
  const updates: Record<string, string> = {
    name: 'name', price: 'price_minor', currency: 'currency', billingPeriod: 'billing_period',
    maxTerminals: 'max_terminals', maxItems: 'max_items', maxBranches: 'max_branches',
    maxEmployees: 'max_employees', entitlements: 'entitlements_json',
    termDiscounts: 'term_discounts_json',
    description: 'description', published: 'published', features: 'features_json',
    popular: 'popular', badge: 'badge', idealFor: 'ideal_for'
  };
  const grandfatherExisting = body.grandfatherExisting === true;
  const previous = grandfatherExisting
    ? await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(planId).first<PlanRow>()
    : null;
  for (const [key, column] of Object.entries(updates)) {
    if (!(key in body)) continue;
    let value = body[key];
    if (key === 'price') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000) {
        throw new HttpError(400, 'invalid_plan_price');
      }
      value = Math.round(value * 100);
    } else if (['maxTerminals', 'maxItems', 'maxBranches', 'maxEmployees'].includes(key)) {
      if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 1_000_000) {
        throw new HttpError(400, 'invalid_field', { field: key });
      }
    } else if (key === 'entitlements') {
      value = JSON.stringify(validateEntitlements(value));
    } else if (key === 'termDiscounts') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new HttpError(400, 'invalid_term_discounts');
      }
      const discounts = parseTermDiscounts(JSON.stringify(value));
      if (Object.keys(discounts).length !== Object.keys(value as Record<string, unknown>).length) {
        throw new HttpError(400, 'invalid_term_discounts');
      }
      value = JSON.stringify(discounts);
    } else if (key === 'billingPeriod') {
      if (!['monthly', 'quarterly', 'annual', 'lifetime'].includes(String(value))) {
        throw new HttpError(400, 'invalid_billing_period');
      }
    } else if (key === 'currency') {
      if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new HttpError(400, 'invalid_currency');
    } else if (key === 'published') {
      value = value === true ? 1 : value === false ? 0 : value;
      if (value !== 0 && value !== 1) throw new HttpError(400, 'invalid_published_flag');
    } else if (key === 'features') {
      if (!Array.isArray(value) || value.length > 30 ||
          value.some(item => typeof item !== 'string' || item.length > 120)) {
        throw new HttpError(400, 'invalid_plan_features');
      }
      value = JSON.stringify(value);
    } else if (key === 'popular') {
      value = value === true ? 1 : value === false ? 0 : value;
      if (value !== 0 && value !== 1) throw new HttpError(400, 'invalid_popular_flag');
    } else if (key === 'badge' || key === 'idealFor') {
      if (value === null || value === '') {
        value = null;
      } else if (typeof value !== 'string' || value.length > 120) {
        throw new HttpError(400, 'invalid_field', { field: key });
      }
    } else if (typeof value !== 'string' || value.length > 2000) {
      throw new HttpError(400, 'invalid_field', { field: key });
    }
    fields.push(`${column} = ?`);
    values.push(value);
  }
  if (!fields.length) throw new HttpError(400, 'no_plan_fields');
  fields.push('updated_at = ?');
  values.push(new Date().toISOString(), planId);
  await db.prepare(`UPDATE plans SET ${fields.join(', ')} WHERE id = ?`).bind(...values).run();

  if (previous) {
    // Freeze the prior plan values on every tenant still using this plan so their
    // access does not change until they explicitly move plans.
    const snapshot = JSON.stringify({
      maxItems: previous.maxItems,
      maxEmployees: previous.maxEmployees,
      maxBranches: previous.maxBranches,
      maxTerminals: previous.maxTerminals,
      entitlementsJson: previous.entitlementsJson
    });
    await db.prepare(
      `UPDATE tenants SET grandfathered = 1, plan_snapshot_json = ? WHERE plan_id = ?`
    ).bind(snapshot, planId).run();
  } else {
    // Without an explicit grandfather request, tenants adopt the updated plan values.
    await db.prepare(
      `UPDATE tenants SET grandfathered = 0, plan_snapshot_json = NULL WHERE plan_id = ?`
    ).bind(planId).run();
  }

  const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(planId).first<PlanRow>();
  if (!plan) throw new HttpError(404, 'plan_not_found');
  await audit(db, actor.id, null, 'plan.updated', 'plan', planId, body);
  await adminAudit(db, actor.id, 'plan.updated', 'plan', planId, { grandfatherExisting, fields: Object.keys(body) });
  return json({ success: true, plan: publicPlan(plan) });
}

function validateEntitlements(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_entitlements');
  }
  const record = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  if (record.features !== undefined) {
    if (!record.features || typeof record.features !== 'object' || Array.isArray(record.features)) {
      throw new HttpError(400, 'invalid_entitlements_features');
    }
    const features: Record<string, boolean> = {};
    for (const [key, flag] of Object.entries(record.features as Record<string, unknown>)) {
      if (typeof flag !== 'boolean') throw new HttpError(400, 'invalid_feature_flag', { key });
      features[key] = flag;
    }
    result.features = features;
  }
  if (record.limits !== undefined) {
    if (!record.limits || typeof record.limits !== 'object' || Array.isArray(record.limits)) {
      throw new HttpError(400, 'invalid_entitlements_limits');
    }
    const limits: Record<string, number> = {};
    for (const [key, limit] of Object.entries(record.limits as Record<string, unknown>)) {
      if (!Number.isSafeInteger(limit) || (limit as number) < 0 || (limit as number) > 1_000_000) {
        throw new HttpError(400, 'invalid_limit', { key });
      }
      limits[key] = limit as number;
    }
    result.limits = limits;
  }
  return result;
}

async function createPlan(db: D1Database, request: Request, actor: AuthenticatedUser): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  const idValue = typeof body.id === 'string' && /^[a-z0-9-]{1,64}$/.test(body.id) ? body.id : `plan-${id()}`;
  const name = boundedString(body.name, 'name', 2, 100);
  const price = body.price;
  const billingPeriod = body.billingPeriod;
  const maxTerminals = positiveInteger(body.maxTerminals, 'maxTerminals');
  const maxItems = positiveInteger(body.maxItems, 'maxItems');
  const maxBranches = positiveInteger(body.maxBranches, 'maxBranches');
  const maxEmployees = body.maxEmployees === undefined ? 3 : positiveInteger(body.maxEmployees, 'maxEmployees');
  const entitlements = JSON.stringify(validateEntitlements(body.entitlements ?? {}));
  const currency = body.currency === undefined ? 'USD' : body.currency;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw new HttpError(400, 'invalid_currency');
  }
  if (typeof price !== 'number' || price < 0 || price > 1_000_000 || !Number.isFinite(price)) throw new HttpError(400, 'invalid_plan_price');
  if (!['monthly', 'quarterly', 'annual', 'lifetime'].includes(String(billingPeriod))) throw new HttpError(400, 'invalid_billing_period');
  const description = typeof body.description === 'string' ? body.description.slice(0, 2000) : '';
  const features = Array.isArray(body.features)
    ? body.features.filter((item): item is string => typeof item === 'string').slice(0, 30).map(item => item.slice(0, 120))
    : [];
  const now = new Date().toISOString();
  const popular = body.popular === true || body.popular === 1 ? 1 : 0;
  const badge = typeof body.badge === 'string' && body.badge.trim() ? body.badge.slice(0, 120) : null;
  const idealFor = typeof body.idealFor === 'string' && body.idealFor.trim() ? body.idealFor.slice(0, 120) : null;
  await db.prepare(
    `INSERT INTO plans (id, name, price_minor, currency, billing_period, max_terminals, max_items,
       max_branches, max_employees, description, features_json, entitlements_json, popular, badge, ideal_for, published, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).bind(
    idValue, name, Math.round(price * 100), currency, billingPeriod,
    maxTerminals, maxItems, maxBranches, maxEmployees, description, JSON.stringify(features),
    entitlements, popular, badge, idealFor, now
  ).run();
  await audit(db, actor.id, null, 'plan.created', 'plan', idValue, { name });
  await adminAudit(db, actor.id, 'plan.created', 'plan', idValue, { name });
  const plan = await db.prepare(`${PLAN_SELECT} WHERE p.id = ?`).bind(idValue).first<PlanRow>();
  return json({ success: true, plan: plan && publicPlan(plan) }, 201);
}

async function updateContent(db: D1Database, request: Request, actor: AuthenticatedUser): Promise<Response> {
  const body = await readJson<{ content?: unknown; publish?: unknown }>(request, 1_500_000);
  if (!body.content || typeof body.content !== 'object' || Array.isArray(body.content)) {
    throw new HttpError(400, 'invalid_content');
  }
  const content = body.content as Record<string, unknown>;
  const logoUrl = content.logoUrl === undefined ? '' : content.logoUrl;
  const isDataImage = typeof logoUrl === 'string' &&
    /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(logoUrl);
  if (typeof logoUrl !== 'string' ||
      (isDataImage ? logoUrl.length > 400_000 : logoUrl.length > 2_048) ||
      (logoUrl !== '' && !isDataImage && !logoUrl.startsWith('/') && !/^https:\/\/[^\\\s]+$/i.test(logoUrl)) ||
      logoUrl.startsWith('//') || logoUrl.includes('\\') || hasControlCharacters(logoUrl)) {
    throw new HttpError(400, 'invalid_logo');
  }
  const features = Array.isArray(content.features) ? content.features : [];
  if (features.length > 20 || features.some(item => typeof item !== 'string' || item.trim().length > 120)) {
    throw new HttpError(400, 'invalid_public_features');
  }
  const featureCards = Array.isArray(content.featureCards) ? content.featureCards : [];
  if (featureCards.length > 12 || featureCards.some(card =>
    !card || typeof card !== 'object' || Array.isArray(card) ||
    typeof (card as Record<string, unknown>).title !== 'string' ||
    typeof (card as Record<string, unknown>).description !== 'string' ||
    ((card as Record<string, string>).title).trim().length < 2 ||
    ((card as Record<string, string>).title).trim().length > 120 ||
    ((card as Record<string, string>).description).trim().length < 2 ||
    ((card as Record<string, string>).description).trim().length > 500
  )) {
    throw new HttpError(400, 'invalid_public_feature_cards');
  }
  const marketingMetrics = content.marketingMetrics;
  if (!Array.isArray(marketingMetrics) || marketingMetrics.length > 6 || marketingMetrics.some(metric =>
    !metric || typeof metric !== 'object' || Array.isArray(metric) ||
    typeof (metric as Record<string, unknown>).value !== 'string' ||
    typeof (metric as Record<string, unknown>).label !== 'string' ||
    ((metric as Record<string, string>).value).trim().length < 1 ||
    ((metric as Record<string, string>).value).trim().length > 40 ||
    ((metric as Record<string, string>).label).trim().length < 2 ||
    ((metric as Record<string, string>).label).trim().length > 120
  )) {
    throw new HttpError(400, 'invalid_marketing_metrics');
  }
  const multiBranchBenefits = content.multiBranchBenefits;
  if (!Array.isArray(multiBranchBenefits) || multiBranchBenefits.length > 8 || multiBranchBenefits.some(benefit =>
    !benefit || typeof benefit !== 'object' || Array.isArray(benefit) ||
    typeof (benefit as Record<string, unknown>).title !== 'string' ||
    typeof (benefit as Record<string, unknown>).description !== 'string' ||
    ((benefit as Record<string, string>).title).trim().length < 2 ||
    ((benefit as Record<string, string>).title).trim().length > 120 ||
    ((benefit as Record<string, string>).description).trim().length < 2 ||
    ((benefit as Record<string, string>).description).trim().length > 500
  )) {
    throw new HttpError(400, 'invalid_multi_branch_benefits');
  }
  const branchPreview = content.branchPreview;
  if (!branchPreview || typeof branchPreview !== 'object' || Array.isArray(branchPreview)) {
    throw new HttpError(400, 'invalid_multi_branch_preview');
  }
  const preview = branchPreview as Record<string, unknown>;
  const pageLabels = content.pageLabels;
  if (!pageLabels || typeof pageLabels !== 'object' || Array.isArray(pageLabels)) {
    throw new HttpError(400, 'invalid_page_labels');
  }
  const labels = pageLabels as Record<string, unknown>;
  const clean = {
    brandName: boundedString(content.brandName, 'brandName', 2, 80),
    logoUrl: logoUrl.trim(),
    tagline: boundedString(content.tagline, 'tagline', 2, 160),
    heroEyebrow: boundedString(content.heroEyebrow, 'heroEyebrow', 2, 180),
    headline: boundedString(content.headline, 'headline', 2, 180),
    description: boundedString(content.description, 'description', 2, 1000),
    features: features.map(item => (item as string).trim()).filter(Boolean),
    primaryCta: boundedString(content.primaryCta, 'primaryCta', 2, 80),
    pricingEyebrow: boundedString(content.pricingEyebrow, 'pricingEyebrow', 2, 120),
    pricingHeadline: boundedString(content.pricingHeadline, 'pricingHeadline', 2, 180),
    pricingDescription: boundedString(content.pricingDescription, 'pricingDescription', 2, 1000),
    multiBranchEyebrow: boundedString(content.multiBranchEyebrow, 'multiBranchEyebrow', 2, 120),
    multiBranchHeadline: boundedString(content.multiBranchHeadline, 'multiBranchHeadline', 2, 180),
    multiBranchDescription: boundedString(content.multiBranchDescription, 'multiBranchDescription', 2, 1000),
    featuresEyebrow: boundedString(content.featuresEyebrow, 'featuresEyebrow', 2, 120),
    featuresHeadline: boundedString(content.featuresHeadline, 'featuresHeadline', 2, 180),
    featuresDescription: boundedString(content.featuresDescription, 'featuresDescription', 2, 1000),
    featureCards: featureCards.map(card => ({
      title: (card as Record<string, string>).title.trim(),
      description: (card as Record<string, string>).description.trim()
    })),
    marketingMetrics: marketingMetrics.map(metric => ({
      value: boundedString((metric as Record<string, unknown>).value, 'metricValue', 1, 40),
      label: boundedString((metric as Record<string, unknown>).label, 'metricLabel', 2, 120)
    })),
    multiBranchBenefits: multiBranchBenefits.map(benefit => ({
      title: boundedString((benefit as Record<string, unknown>).title, 'benefitTitle', 2, 120),
      description: boundedString((benefit as Record<string, unknown>).description, 'benefitDescription', 2, 500)
    })),
    branchPreview: {
      organizationName: boundedString(preview.organizationName, 'organizationName', 2, 180),
      activeBranchesLabel: boundedString(preview.activeBranchesLabel, 'activeBranchesLabel', 2, 180),
      flagshipName: boundedString(preview.flagshipName, 'flagshipName', 2, 180),
      flagshipDetails: boundedString(preview.flagshipDetails, 'flagshipDetails', 2, 180),
      secondBranchName: boundedString(preview.secondBranchName, 'secondBranchName', 2, 180),
      secondBranchDetails: boundedString(preview.secondBranchDetails, 'secondBranchDetails', 2, 180),
      singleBranchNotice: boundedString(preview.singleBranchNotice, 'singleBranchNotice', 2, 180),
      singleBranchName: boundedString(preview.singleBranchName, 'singleBranchName', 2, 180),
      singleBranchDetails: boundedString(preview.singleBranchDetails, 'singleBranchDetails', 2, 180)
    },
    pageLabels: {
      navFeatures: boundedString(labels.navFeatures, 'navFeatures', 2, 80),
      navPricing: boundedString(labels.navPricing, 'navPricing', 2, 80),
      navBranches: boundedString(labels.navBranches, 'navBranches', 2, 80),
      navHowItWorks: boundedString(labels.navHowItWorks, 'navHowItWorks', 2, 80),
      ownerSignIn: boundedString(labels.ownerSignIn, 'ownerSignIn', 2, 80),
      heroSecondaryCta: boundedString(labels.heroSecondaryCta, 'heroSecondaryCta', 2, 80),
      popularPlanBadge: boundedString(labels.popularPlanBadge, 'popularPlanBadge', 2, 120),
      branchCalculatorHeadline: boundedString(labels.branchCalculatorHeadline, 'branchCalculatorHeadline', 2, 120),
      branchCalculatorDescription: boundedString(labels.branchCalculatorDescription, 'branchCalculatorDescription', 2, 240),
      branchUnitSingular: boundedString(labels.branchUnitSingular, 'branchUnitSingular', 2, 40),
      branchUnitPlural: boundedString(labels.branchUnitPlural, 'branchUnitPlural', 2, 40),
      recommendedPlanLabel: boundedString(labels.recommendedPlanLabel, 'recommendedPlanLabel', 2, 80),
      singleBranchRecommendation: boundedString(labels.singleBranchRecommendation, 'singleBranchRecommendation', 2, 180),
      multiBranchRecommendation: boundedString(labels.multiBranchRecommendation, 'multiBranchRecommendation', 2, 180),
      provisionCta: boundedString(labels.provisionCta, 'provisionCta', 2, 80)
    },
    footerTagline: boundedString(content.footerTagline, 'footerTagline', 2, 160),
    trustBadge: boundedString(content.trustBadge, 'trustBadge', 2, 80)
  };
  const now = new Date().toISOString();
  const existing = await db.prepare('SELECT version FROM site_content WHERE id = ?')
    .bind('landing').first<{ version: number }>();
  const version = (existing?.version || 0) + 1;
  const publish = body.publish === true;
  await db.prepare(
    `UPDATE site_content SET draft_json = ?, published_json = CASE WHEN ? = 1 THEN ? ELSE published_json END,
       version = ?, updated_by = ?, updated_at = ? WHERE id = ?`
  ).bind(JSON.stringify(clean), publish ? 1 : 0, JSON.stringify(clean), version, actor.id, now, 'landing').run();
  await audit(db, actor.id, null, publish ? 'content.published' : 'content.drafted', 'site_content', 'landing', { version });
  return json({ success: true, content: clean, version, published: publish });
}

async function saveInventory(
  db: D1Database,
  tenantId: string,
  actor: AuthenticatedUser,
  rawItems: unknown[],
  operationIds: string[]
): Promise<Response> {
  const plan = await db.prepare(
    `SELECT p.max_items AS maxItems FROM tenants t JOIN plans p ON p.id = t.plan_id
     WHERE t.id = ?`
  ).bind(tenantId).first<{ maxItems: number }>();
  if (!plan) throw new HttpError(404, 'tenant_not_found');

  const items = rawItems.map(validateInventoryItem);
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id) || names.has(item.name.toLocaleLowerCase())) {
      throw new HttpError(400, 'duplicate_item_names');
    }
    ids.add(item.id);
    names.add(item.name.toLocaleLowerCase());
  }

  const existing = await db.prepare(
    'SELECT COUNT(*) AS count FROM inventory_items WHERE tenant_id = ?'
  ).bind(tenantId).first<{ count: number }>();
  const existingIds = new Set<string>();
  for (let index = 0; index < items.length; index += 100) {
    const batch = items.slice(index, index + 100);
    const result = await db.prepare(
      `SELECT id FROM inventory_items WHERE tenant_id = ?
       AND id IN (${batch.map(() => '?').join(',')})`
    ).bind(tenantId, ...batch.map(item => item.id)).all<{ id: string }>();
    result.results.forEach(row => existingIds.add(row.id));
  }
  const newItemCount = items.length - existingIds.size;
  if (Number(existing?.count || 0) + newItemCount > plan.maxItems) {
    throw new HttpError(409, 'item_limit_exceeded');
  }

  const now = new Date().toISOString();
  const statements = items.map(item => db.prepare(
    `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE EXISTS (
       SELECT 1 FROM inventory_items WHERE tenant_id = ? AND id = ?
     ) OR (
       SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?
     ) < (
       SELECT p.max_items FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ?
     )
     ON CONFLICT (tenant_id, id) DO UPDATE SET
       name = excluded.name,
       current_stock = inventory_items.current_stock,
       data_json = json_set(
         excluded.data_json,
         '$.currentStock', inventory_items.current_stock,
         '$.totalIn', json_extract(inventory_items.data_json, '$.totalIn'),
         '$.totalOut', json_extract(inventory_items.data_json, '$.totalOut'),
         '$.totalWaste', json_extract(inventory_items.data_json, '$.totalWaste')
       ),
       updated_at = excluded.updated_at`
  ).bind(
    tenantId, item.id, item.name, item.currentStock, JSON.stringify(item), now,
    tenantId, item.id, tenantId, tenantId
  ));
  for (let index = 0; index < statements.length; index += 100) {
    await db.batch(statements.slice(index, index + 100));
  }
  const storedIds = new Set<string>();
  for (let index = 0; index < items.length; index += 100) {
    const batch = items.slice(index, index + 100);
    const result = await db.prepare(
      `SELECT id FROM inventory_items WHERE tenant_id = ?
       AND id IN (${batch.map(() => '?').join(',')})`
    ).bind(tenantId, ...batch.map(item => item.id)).all<{ id: string }>();
    result.results.forEach(row => storedIds.add(row.id));
  }
  if (storedIds.size !== items.length) {
    throw new HttpError(409, 'item_limit_exceeded');
  }
  const operationStatements = operationIds.map(operationId => db.prepare(
    `INSERT OR IGNORE INTO sync_operations (tenant_id, operation_id, result_json, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(
    tenantId,
    operationId,
    JSON.stringify({ operationId, accepted: true, includedInSnapshot: true }),
    now
  ));
  if (operationStatements.length) await db.batch(operationStatements);
  await audit(db, actor.id, tenantId, 'inventory.snapshot_saved', 'inventory', tenantId, {
    itemCount: items.length,
    includedPendingOperationCount: operationIds.length
  });
  return json({ success: true, savedCount: items.length });
}

interface InventoryItemRecord {
  id: string;
  name: string;
  nameEn?: string;
  nameAr?: string;
  category: string;
  brand?: string;
  unit: string;
  unitConversions?: Array<{ unit: string; baseQuantityMilli: number }>;
  openingStock: number;
  currentStock: number;
  minLevel: number;
  maxLevel: number;
  totalIn: number;
  totalOut: number;
  totalWaste: number;
  unitCost?: number;
  supplierId?: string;
  barcode?: string;
  barcodes?: string[];
  sku?: string;
  sellPriceMinor?: number;
  costMinor?: number;
  taxRateBps?: number;
  taxInclusive?: boolean;
  expiryTracked?: boolean;
  imageUrl?: string;
  archived?: boolean;
  lastUpdated: string;
}

function validateInventoryItem(value: unknown): InventoryItemRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_inventory_item');
  }
  const item = value as Record<string, unknown>;
    if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id)) {
    throw new HttpError(400, 'invalid_inventory_item_id');
  }
  const bounded = (field: string, max: number) => boundedString(item[field], field, 1, max);
  const amount = (field: string, optional = false): number | undefined => {
    const input = item[field];
    if (optional && input === undefined) return undefined;
    if (typeof input !== 'number' || !Number.isFinite(input) || input < 0 || input > 1_000_000_000) {
      throw new HttpError(400, 'invalid_inventory_field', { field });
    }
    return input;
  };
  const minorAmount = (field: string): number | undefined => {
    const input = item[field];
    if (input === undefined) return undefined;
    if (!Number.isSafeInteger(input) || Number(input) < 0 || Number(input) > 1_000_000_000) {
      throw new HttpError(400, 'invalid_inventory_field', { field });
    }
    return Number(input);
  };
  const optionalText = (field: string, max: number): string | undefined => {
    if (item[field] === undefined || item[field] === null || item[field] === '') return undefined;
    return boundedString(item[field], field, 1, max);
  };
  const barcodes = item.barcodes === undefined ? undefined : (() => {
    if (!Array.isArray(item.barcodes) || item.barcodes.length > 20 ||
        item.barcodes.some(value => typeof value !== 'string' || value.trim().length < 1 || value.trim().length > 160)) {
      throw new HttpError(400, 'invalid_inventory_field', { field: 'barcodes' });
    }
    const values = item.barcodes.map(value => String(value).trim());
    if (new Set(values.map(value => value.toLocaleLowerCase())).size !== values.length) {
      throw new HttpError(400, 'invalid_inventory_field', { field: 'barcodes' });
    }
    return values;
  })();
  const unitConversions = item.unitConversions === undefined ? undefined : (() => {
    if (!Array.isArray(item.unitConversions) || item.unitConversions.length > 10) {
      throw new HttpError(400, 'invalid_inventory_field', { field: 'unitConversions' });
    }
    const units = new Set<string>();
    return item.unitConversions.map((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new HttpError(400, 'invalid_inventory_field', { field: `unitConversions.${index}` });
      }
      const conversion = value as Record<string, unknown>;
      const unitName = boundedString(conversion.unit, 'unit conversion', 1, 40);
      if (!Number.isSafeInteger(conversion.baseQuantityMilli) || Number(conversion.baseQuantityMilli) <= 0 ||
          Number(conversion.baseQuantityMilli) > 1_000_000_000 || units.has(unitName.toLocaleLowerCase())) {
        throw new HttpError(400, 'invalid_inventory_field', { field: `unitConversions.${index}` });
      }
      units.add(unitName.toLocaleLowerCase());
      return { unit: unitName, baseQuantityMilli: Number(conversion.baseQuantityMilli) };
    });
  })();
  for (const field of ['taxInclusive', 'expiryTracked', 'archived'] as const) {
    if (item[field] !== undefined && typeof item[field] !== 'boolean') {
      throw new HttpError(400, 'invalid_inventory_field', { field });
    }
  }
  const imageUrl = optionalText('imageUrl', 400_000);
  if (imageUrl && !isSafeItemImageUrl(imageUrl)) {
    throw new HttpError(400, 'invalid_inventory_field', { field: 'imageUrl' });
  }
  const taxRateBps = minorAmount('taxRateBps');
  if (taxRateBps !== undefined && taxRateBps > 10_000) {
    throw new HttpError(400, 'invalid_inventory_field', { field: 'taxRateBps' });
  }
  if (item.taxInclusive !== undefined && typeof item.taxInclusive !== 'boolean') {
    throw new HttpError(400, 'invalid_inventory_field', { field: 'taxInclusive' });
  }
  return {
    id: item.id,
    name: bounded('name', 160),
    nameEn: optionalText('nameEn', 160),
    nameAr: optionalText('nameAr', 160),
    category: bounded('category', 80),
    brand: optionalText('brand', 120),
    unit: bounded('unit', 40),
    unitConversions,
    openingStock: amount('openingStock')!,
    currentStock: amount('currentStock')!,
    minLevel: amount('minLevel')!,
    maxLevel: amount('maxLevel')!,
    totalIn: amount('totalIn')!,
    totalOut: amount('totalOut')!,
    totalWaste: amount('totalWaste')!,
    unitCost: amount('unitCost', true),
    supplierId: item.supplierId === undefined ? undefined : bounded('supplierId', 100),
    barcode: item.barcode === undefined ? undefined : bounded('barcode', 160),
    barcodes,
    sku: item.sku === undefined ? undefined : bounded('sku', 100),
    sellPriceMinor: minorAmount('sellPriceMinor'),
    costMinor: minorAmount('costMinor'),
    taxRateBps,
    taxInclusive: item.taxInclusive as boolean | undefined,
    expiryTracked: item.expiryTracked as boolean | undefined,
    imageUrl,
    archived: item.archived as boolean | undefined,
    lastUpdated: typeof item.lastUpdated === 'string' && !Number.isNaN(Date.parse(item.lastUpdated))
      ? new Date(item.lastUpdated).toISOString()
      : new Date().toISOString()
  };
}

async function persistSyncOperations(
  db: D1Database,
  tenantId: string,
  user: AuthenticatedUser,
  actions: unknown[]
): Promise<Response> {
  const allowedRoles: Record<string, AuthenticatedUser['role'][]> = {
    STOCK_OUT: ['platform_admin', 'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'],
    STOCK_COUNT: ['platform_admin', 'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'],
    STOCK_IN: ['platform_admin', 'owner', 'admin', 'manager', 'teamlead'],
    WASTE: ['platform_admin', 'owner', 'admin', 'manager', 'teamlead'],
    UPDATE_ITEM: ['platform_admin', 'owner', 'admin', 'manager'],
    ADD_ITEM: ['platform_admin', 'owner', 'admin', 'manager']
  };
  const now = new Date().toISOString();
  const accepted: string[] = [];
  const seen = new Set<string>();
  const stagedInventoryIds = new Set<string>();
  const statements = [];
  const prepared = [];
  for (const value of actions) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'invalid_sync_operation');
    const action = value as Record<string, unknown>;
    if (typeof action.id !== 'string' || action.id.length < 1 || action.id.length > 100 ||
        typeof action.actionType !== 'string' ||
      !['STOCK_OUT', 'STOCK_IN', 'WASTE', 'STOCK_COUNT', 'UPDATE_ITEM', 'ADD_ITEM'].includes(action.actionType) ||
        !action.payload || typeof action.payload !== 'object' || Array.isArray(action.payload)) {
      throw new HttpError(400, 'invalid_sync_operation');
    }
    const operationId = action.id;
    if (!allowedRoles[action.actionType].includes(user.role)) {
      throw new HttpError(403, 'role_not_allowed');
    }
    if (seen.has(operationId)) continue;
    seen.add(operationId);
    const payloadJson = JSON.stringify(action.payload);
    if (new TextEncoder().encode(payloadJson).byteLength > 8_192) {
      throw new HttpError(400, 'payload_too_large');
    }
    const occurredAt = typeof action.timestamp === 'string' && !Number.isNaN(Date.parse(action.timestamp))
      ? new Date(action.timestamp).toISOString()
      : now;
    const recordId = id();
    const payload = action.payload as Record<string, unknown>;
    const inventoryItems = ['UPDATE_ITEM', 'ADD_ITEM'].includes(action.actionType)
      ? [validateInventoryItem(payload.item)]
      : [];
    const movements = await resolveInventoryMovements(
      db,
      tenantId,
      action.actionType,
      payload
    );

    for (const inventoryItem of inventoryItems) {
      const existing = await db.prepare(
        'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
      ).bind(tenantId, inventoryItem.id).first<{ dataJson: string }>();
      if (!existing) stagedInventoryIds.add(inventoryItem.id);
    }
    if (inventoryItems.length > 0) {
      const ids = new Set<string>();
      const names = new Set<string>();
      for (const item of inventoryItems) {
        if (ids.has(item.id) || names.has(item.name.toLocaleLowerCase())) {
          throw new HttpError(400, 'duplicate_item_names');
        }
        ids.add(item.id);
        names.add(item.name.toLocaleLowerCase());
      }
      const itemCount = await db.prepare(
        `SELECT COUNT(*) AS count FROM inventory_items WHERE tenant_id = ?`
      ).bind(tenantId).first<{ count: number }>();
      const plan = await db.prepare(
        `SELECT p.max_items AS maxItems FROM tenants t JOIN plans p ON p.id = t.plan_id
         WHERE t.id = ?`
      ).bind(tenantId).first<{ maxItems: number }>();
      if (plan && Number(itemCount?.count || 0) + stagedInventoryIds.size > plan.maxItems) {
        throw new HttpError(409, 'item_limit_exceeded');
      }
    }

    prepared.push({ action, recordId, occurredAt, now, payloadJson, inventoryItems, movements });
    accepted.push(operationId);
  }
  if (prepared.length === 0) {
    return json({ success: true, durable: true, syncedCount: actions.length, processedAt: now });
  }
  for (const operation of prepared) {
    const { action, recordId, occurredAt, payloadJson, inventoryItems, movements } = operation;
    const operationId = action.id as string;
    for (const inventoryItem of inventoryItems) {
      statements.push(db.prepare(
        `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
         SELECT ?, ?, ?, ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM sync_operations WHERE tenant_id = ? AND operation_id = ?
         ) AND (
           EXISTS (SELECT 1 FROM inventory_items WHERE tenant_id = ? AND id = ?)
           OR (
             SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?
           ) < (
             SELECT p.max_items FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ?
           )
         )
         ON CONFLICT (tenant_id, id) DO UPDATE SET
           name = excluded.name,
           current_stock = inventory_items.current_stock,
           data_json = json_set(
             excluded.data_json,
             '$.currentStock', inventory_items.current_stock,
             '$.totalIn', json_extract(inventory_items.data_json, '$.totalIn'),
             '$.totalOut', json_extract(inventory_items.data_json, '$.totalOut'),
             '$.totalWaste', json_extract(inventory_items.data_json, '$.totalWaste')
           ),
           updated_at = excluded.updated_at`
      ).bind(
        tenantId, inventoryItem.id, inventoryItem.name, inventoryItem.currentStock,
        JSON.stringify(inventoryItem),
        operation.now,
        tenantId, operationId,
        tenantId, inventoryItem.id, tenantId, tenantId
      ));
    }
    for (const movement of movements) {
      const isStockIn = movement.type === 'STOCK_IN';
      const isWaste = movement.type === 'WASTE';
      const totalColumn = isStockIn ? 'totalIn' : isWaste ? 'totalWaste' : 'totalOut';
      const stockExpr = isStockIn ? 'current_stock + ?' : 'current_stock - ?';
      const guardClause = isStockIn ? '' : ' AND current_stock >= ?';
      const guardBinds = isStockIn ? [] : [movement.quantity];
      statements.push(db.prepare(
        `UPDATE inventory_items
         SET current_stock = ${stockExpr},
             data_json = json_set(
               data_json,
               '$.currentStock', ${stockExpr},
               '$.${totalColumn}',
                 COALESCE(json_extract(data_json, '$.${totalColumn}'), 0) + ?,
               '$.lastUpdated', ?
             ),
             updated_at = ?
             WHERE tenant_id = ? AND id = ?${guardClause}
               AND NOT EXISTS (
                 SELECT 1 FROM sync_operations WHERE tenant_id = ? AND operation_id = ?
               )`
      ).bind(
        movement.quantity, movement.quantity, movement.quantity, now, now,
        tenantId, movement.itemId, ...guardBinds, tenantId, operationId
      ));
    }
    statements.push(db.prepare(
      `INSERT INTO inventory_events (id, tenant_id, actor_id, action_type, payload_json, occurred_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
             SELECT 1 FROM sync_operations WHERE tenant_id = ? AND operation_id = ?
       )${inventoryItems.length > 0 || movements.length > 0 ? ' AND changes() = 1' : ''}`
    ).bind(
      recordId, tenantId, user.id, action.actionType as string,
      payloadJson, occurredAt, operation.now,
      tenantId, operationId
    ));
    statements.push(db.prepare(
      `INSERT OR IGNORE INTO sync_operations (tenant_id, operation_id, result_json, created_at)
       SELECT ?, ?, ?, ? WHERE changes() = 1`
    ).bind(
      tenantId, operationId, JSON.stringify({ operationId, accepted: true }), operation.now
    ));
  }
  if (statements.length > 1_000) {
    throw new HttpError(413, 'too_many_sync_changes');
  }
  await db.batch(statements);
  const count = await db.prepare(
    `SELECT COUNT(*) AS count FROM sync_operations WHERE tenant_id = ? AND operation_id IN (${accepted.map(() => '?').join(',')})`
  ).bind(tenantId, ...accepted).first<{ count: number }>();
  if (count?.count !== accepted.length) {
    throw new HttpError(409, 'inventory_sync_failed');
  }
  return json({ success: true, durable: true, syncedCount: actions.length, processedAt: now });
}

interface InventoryMovement {
  itemId: string;
  quantity: number;
  type: 'STOCK_OUT' | 'STOCK_IN' | 'WASTE';
}

async function resolveInventoryMovements(
  db: D1Database,
  tenantId: string,
  actionType: string,
  payload: Record<string, unknown>
): Promise<InventoryMovement[]> {
  if (actionType === 'STOCK_COUNT') {
    const physical = typeof payload.physicalQty === 'number' ? payload.physicalQty : NaN;
    if (!Number.isFinite(physical) || physical < 0 || physical > 1_000_000_000) {
      throw new HttpError(400, 'invalid_physical_count');
    }
    const itemIdValue = typeof payload.itemId === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(payload.itemId)
      ? payload.itemId
      : '';
    let counted: { id: string; name: string; current_stock: number } | null;
    let countedName: string;
    if (itemIdValue) {
      const found = await db.prepare(
        'SELECT id, name, current_stock FROM inventory_items WHERE tenant_id = ? AND id = ?'
      ).bind(tenantId, itemIdValue).first<{ id: string; name: string; current_stock: number }>();
      counted = found;
      countedName = found?.name || itemIdValue;
    } else {
      const itemName = boundedString(payload.itemName ?? payload.name, 'itemName', 1, 160);
      const found = await db.prepare(
        'SELECT id, name, current_stock FROM inventory_items WHERE tenant_id = ? AND name = ? COLLATE NOCASE'
      ).bind(tenantId, itemName).first<{ id: string; name: string; current_stock: number }>();
      counted = found;
      countedName = itemName;
    }
    if (!counted) throw new HttpError(409, 'item_not_synchronized', { item: countedName });
    const delta = physical - counted.current_stock;
    if (delta > 0) return [{ itemId: counted.id, quantity: delta, type: 'STOCK_IN' }];
    if (delta < 0) return [{ itemId: counted.id, quantity: -delta, type: 'WASTE' }];
    return [];
  }

  const inputs: Array<{ itemId?: unknown; itemName?: unknown; name?: unknown; qty?: unknown }> = [];
  if (actionType === 'STOCK_OUT') {
    if (!Array.isArray(payload.cartItems)) throw new HttpError(400, 'invalid_stock_out_operation');
    for (const value of payload.cartItems) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new HttpError(400, 'invalid_stock_out_item');
      }
      const item = value as Record<string, unknown>;
      inputs.push({ itemId: item.itemId, itemName: item.itemName, name: item.name, qty: item.qty });
    }
  } else if (actionType === 'STOCK_IN' || actionType === 'WASTE') {
    inputs.push({
      itemId: payload.itemId,
      itemName: payload.itemName,
      name: payload.itemName,
      qty: payload.qty
    });
  } else {
    return [];
  }

  const movements: InventoryMovement[] = [];
  for (const input of inputs) {
    if (typeof input.qty !== 'number' || !Number.isFinite(input.qty) || input.qty <= 0 || input.qty > 1_000_000_000) {
      throw new HttpError(400, 'invalid_movement_quantity');
    }
    let itemId = typeof input.itemId === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(input.itemId)
      ? input.itemId
      : '';
    let currentStock: number;
    let resolvedName: string;
    if (itemId) {
      const item = await db.prepare(
        'SELECT id, name, current_stock FROM inventory_items WHERE tenant_id = ? AND id = ?'
      ).bind(tenantId, itemId).first<{ id: string; name: string; current_stock: number }>();
      if (!item) throw new HttpError(409, 'item_not_found');
      currentStock = item.current_stock;
      resolvedName = item.name;
    } else {
      const itemName = boundedString(input.itemName ?? input.name, 'itemName', 1, 160);
      const item = await db.prepare(
        'SELECT id, name, current_stock FROM inventory_items WHERE tenant_id = ? AND name = ? COLLATE NOCASE'
      ).bind(tenantId, itemName).first<{ id: string; name: string; current_stock: number }>();
      if (!item) throw new HttpError(409, 'item_not_synchronized', { item: itemName });
      itemId = item.id;
      currentStock = item.current_stock;
      resolvedName = item.name;
    }
    if (actionType !== 'STOCK_IN' && input.qty > currentStock) {
      throw new HttpError(409, 'insufficient_stock', {
        item: resolvedName,
        available: currentStock,
        requested: input.qty
      });
    }
    movements.push({ itemId, quantity: input.qty, type: actionType as InventoryMovement['type'] });
  }
  return movements;
}

async function workforceRequest(request: Request, env: Env, url: URL): Promise<Response> {
  const user = await requireSession(request, env);
  const db = requireDatabase(env);
  const hoursResponse = await handleWorkforceHoursRequest(request, env, url, user, db);
  if (hoursResponse) return hoursResponse;
  const employeePath = url.pathname.match(/^\/api\/workforce\/employees\/([^/]+)$/);
  if (url.pathname === '/api/workforce/my-time' && request.method === 'GET') {
    if (!user.tenantId || !user.employeeId || user.role === 'platform_admin') {
      throw new HttpError(403, 'employee_account_required');
    }
    await requireTenantAccess(request, env, user.tenantId, ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'], { allowReadOnly: true });
    const entry = await db.prepare(
      `SELECT id, clock_in AS clockIn, break_minutes AS breakMinutes,
        break_started_at AS breakStartedAt, status,
        clock_source AS clockSource, schedule_id AS scheduleId,
        scheduled_start AS scheduledStart, scheduled_end AS scheduledEnd,
        late_minutes AS lateMinutes, early_minutes AS earlyMinutes,
        overtime_minutes AS overtimeMinutes, overtime_status AS overtimeStatus,
        overtime_requested_at AS overtimeRequestedAt
       FROM time_entries WHERE tenant_id = ? AND employee_id = ? AND clock_out IS NULL`
    ).bind(user.tenantId, user.employeeId).first<Record<string, unknown>>();
    return json({ success: true, entry: entry || null });
  }
  if (url.pathname === '/api/workforce/employees' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    if (!tenantId)       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    const { results } = await db.prepare(
      `SELECT e.id, e.branch_id AS branchId, e.name, e.role, e.pay_type AS payType,
        e.pay_period AS payPeriod, e.pay_rate_minor AS payRateMinor, e.currency, e.active,
        v.email AS verificationEmail, v.verified_at AS emailVerifiedAt,
        v.sent_at AS verificationSentAt, v.expires_at AS verificationExpiresAt,
        v.last_error AS verificationError
       FROM employees e
       LEFT JOIN employee_email_verifications v
         ON v.employee_id = e.id AND v.tenant_id = e.tenant_id
       WHERE e.tenant_id = ? ORDER BY e.name LIMIT 500`
    ).bind(tenantId).all<Record<string, unknown>>();
    const mayViewPay = user.role === 'platform_admin' || user.role === 'owner' || user.role === 'admin';
    // Verification state is only readable by the Owner and Managers; the route
    // itself already rejects employees with 403.
    const mayViewVerification = user.role === 'platform_admin' || user.role === 'owner' ||
      user.role === 'admin' || user.role === 'manager';
    return json({
      success: true,
      employees: results.map(employee => {
        const base = mayViewPay ? { ...employee } : {
          id: employee.id,
          branchId: employee.branchId,
          name: employee.name,
          role: employee.role,
          active: employee.active
        };
        if (!mayViewVerification) return base;
        return {
          ...base,
          email: employee.verificationEmail || undefined,
          emailVerified: Boolean(employee.emailVerifiedAt),
          verificationSentAt: employee.verificationSentAt || null,
          verificationExpiresAt: employee.verificationExpiresAt || null,
          verificationError: employee.verificationError || null
        };
      })
    });
  }
  if (url.pathname === '/api/workforce/employees' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{
      tenantId?: unknown; name?: unknown; role?: unknown; pin?: unknown;
      branchId?: unknown; payType?: unknown; payRateMinor?: unknown; payPeriod?: unknown; currency?: unknown;
      email?: unknown;
    }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    await checkLimit(db, body.tenantId, 'employees');
    const newEmployeePin = checkPin(body.pin);
    if (!newEmployeePin.valid) throw new HttpError(400, pinErrorCode(newEmployeePin.problem));
    const name = boundedString(body.name, 'employeeName', 2, 120);
    const role = body.role;
    if (!['manager', 'teamlead', 'cashier', 'staff'].includes(String(role))) throw new HttpError(400, 'invalid_employee_role');
    if (!['hourly', 'salary'].includes(String(body.payType))) throw new HttpError(400, 'invalid_pay_type');
    const payRateMinor = positiveIntegerOrZero(body.payRateMinor, 'payRateMinor');
    const payPeriod = body.payPeriod || 'monthly';
    if (!['weekly', 'biweekly', 'semimonthly', 'monthly', 'annual'].includes(String(payPeriod))) {
      throw new HttpError(400, 'invalid_pay_period');
    }
    const currency = typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : 'USD';
    const workEmail = body.email === undefined || body.email === null || body.email === ''
      ? null
      : normalizeVerificationEmail(body.email);
    const pinPepper = env.EMPLOYEE_PIN_PEPPER;
    if (!pinPepper || pinPepper.length < 32) throw new HttpError(503, 'employee_login_unavailable');
    const employeeId = id();
    const now = new Date().toISOString();
    const pinCredentials = await hashPassword(String(body.pin));
    const pinLookupHash = await hmacSha256(pinPepper, `${body.tenantId}:${body.pin}`);
    const userEmail = `${employeeId}@employee.invalid`;
    try {
      await db.batch([
        db.prepare(
          `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at, email_verified)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`
        ).bind(
          employeeId, userEmail, name, pinCredentials.hash, pinCredentials.salt,
          role, body.tenantId, employeeId, now
        ),
        db.prepare(
          `INSERT INTO employees
           (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash,
            role, pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).bind(
          employeeId, body.tenantId, optionalId(body.branchId), employeeId, name,
          pinCredentials.hash, pinCredentials.salt, pinLookupHash, role, body.payType,
          payRateMinor, payPeriod, currency, now, now
        ),
        db.prepare(
          `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
           VALUES (?, ?, ?, 'employee.created', 'employee', ?, ?)`
        ).bind(id(), body.tenantId, user.id, employeeId, now)
      ]);
    } catch (error) {
      const duplicatePin = await db.prepare(
        'SELECT id FROM employees WHERE tenant_id = ? AND pin_lookup_hash = ?'
      ).bind(body.tenantId, pinLookupHash).first<{ id: string }>();
      if (duplicatePin) throw new HttpError(409, 'pin_already_assigned');
      throw error;
    }
    let verification: { sent: boolean; error?: string } = { sent: false };
    if (workEmail) {
      verification = await startEmployeeVerification(env, request, db, {
        tenantId: body.tenantId,
        employeeId,
        email: workEmail
      });
    }
    return json({
      success: true,
      employee: {
        id: employeeId, name, role, payType: body.payType, payRateMinor, payPeriod,
        currency, active: true, branchId: optionalId(body.branchId),
        email: workEmail || undefined,
        emailVerified: !emailDeliveryConfigured(env) ? true : false
      },
      verificationSent: verification.sent,
      verificationError: verification.error
    }, 201);
  }
  if (employeePath && request.method === 'PATCH') {
    requireSameOrigin(request);
    const body = await readJson<Record<string, unknown>>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    const fields: string[] = [];
    const values: unknown[] = [];
    const allowed: Record<string, string> = { name: 'name', active: 'active', branchId: 'branch_id' };
    if (actor.role === 'platform_admin' || actor.role === 'owner' || actor.role === 'admin') {
      allowed.payType = 'pay_type';
      allowed.payRateMinor = 'pay_rate_minor';
      allowed.payPeriod = 'pay_period';
      allowed.currency = 'currency';
    }
    for (const [key, column] of Object.entries(allowed)) {
      if (!(key in body)) continue;
      let value = body[key];
      if (key === 'active') {
        if (typeof value !== 'boolean') throw new HttpError(400, 'invalid_field', { field: 'active' });
        value = value ? 1 : 0;
      } else if (key === 'payRateMinor') {
        value = positiveIntegerOrZero(value, 'payRateMinor');
      } else if (key === 'payType') {
        if (!['hourly', 'salary'].includes(String(value))) throw new HttpError(400, 'invalid_pay_type');
      } else if (key === 'payPeriod') {
        if (!['weekly', 'biweekly', 'semimonthly', 'monthly', 'annual'].includes(String(value))) throw new HttpError(400, 'invalid_pay_period');
      } else if (key === 'currency') {
        if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new HttpError(400, 'invalid_currency');
      } else if (key === 'branchId') {
        value = optionalId(value);
      } else {
        value = boundedString(value, 'employeeName', 2, 120);
      }
      fields.push(`${column} = ?`);
      values.push(value);
    }
    if (!fields.length) throw new HttpError(400, 'no_employee_fields');
    // `employees` is a compatibility view after 0032, so SQLite reports zero
    // direct changes for INSTEAD OF trigger writes. Check existence first.
    const existing = await db.prepare(
      'SELECT id FROM employees WHERE id = ? AND tenant_id = ?'
    ).bind(employeePath[1], body.tenantId).first<{ id: string }>();
    if (!existing) throw new HttpError(404, 'employee_not_found');
    const now = new Date().toISOString();
    fields.push('updated_at = ?');
    values.push(now, employeePath[1], body.tenantId);
    await db.prepare(
      `UPDATE employees SET ${fields.join(', ')} WHERE id = ? AND tenant_id = ?`
    ).bind(...values).run();
    if ('active' in body) {
      await db.prepare('UPDATE users SET active = ? WHERE id = ? AND tenant_id = ?')
        .bind(body.active ? 1 : 0, employeePath[1], body.tenantId).run();
    }
    if (typeof body.name === 'string') {
      await db.prepare('UPDATE users SET name = ? WHERE id = ? AND tenant_id = ?')
        .bind(body.name.trim(), employeePath[1], body.tenantId).run();
    }
    let verification: { sent: boolean; error?: string } | null = null;
    if (body.email !== undefined) {
      const workEmail = body.email === null || body.email === ''
        ? null
        : normalizeVerificationEmail(body.email);
      if (workEmail) {
        verification = await startEmployeeVerification(env, request, db, {
          tenantId: body.tenantId,
          employeeId: employeePath[1],
          email: workEmail
        });
      } else {
        await db.prepare(
          'DELETE FROM employee_email_verifications WHERE tenant_id = ? AND employee_id = ?'
        ).bind(body.tenantId, employeePath[1]).run();
      }
    }
    await audit(db, actor.id, body.tenantId, 'employee.updated', 'employee', employeePath[1], body);
    return json({
      success: true,
      verificationSent: verification ? verification.sent : undefined,
      verificationError: verification ? verification.error : undefined
    });
  }
  if (url.pathname === '/api/workforce/time-entries' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    if (!tenantId)       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!isDate(from) || !isDate(to) || from! > to! || daysBetween(from!, to!) > 366) {
      throw new HttpError(400, 'invalid_date_range');
    }
    const entrySelect = `SELECT te.id, te.employee_id AS employeeId, e.name AS employeeName, te.branch_id AS branchId, te.clock_in AS clockIn,
        te.clock_out AS clockOut, te.break_minutes AS breakMinutes, te.notes, te.status,
        te.approved_by AS approvedBy, te.approved_at AS approvedAt,
        te.overtime_minutes AS overtimeMinutes, te.overtime_status AS overtimeStatus,
        te.overtime_requested_at AS overtimeRequestedAt, te.overtime_reviewed_by AS overtimeReviewedBy,
        te.overtime_reviewed_at AS overtimeReviewedAt,
        COALESCE(te.pay_type, e.pay_type) AS payType,
        COALESCE(te.pay_rate_minor, e.pay_rate_minor) AS payRateMinor,
        COALESCE(te.pay_period, e.pay_period) AS payPeriod,
        COALESCE(te.currency, e.currency) AS currency,
        te.clock_in_lat AS clockInLat, te.clock_in_lng AS clockInLng,
        te.clock_in_distance_meters AS clockInDistanceMeters,
        CASE WHEN te.clock_in_lat IS NOT NULL AND te.clock_in_lng IS NOT NULL
          THEN 'unverified' ELSE 'not_provided' END AS clockInLocationVerification,
        te.clock_source AS clockSource, te.schedule_id AS scheduleId,
        te.scheduled_start AS scheduledStart, te.scheduled_end AS scheduledEnd,
        te.late_minutes AS lateMinutes, te.early_minutes AS earlyMinutes,
        (SELECT r.status FROM workforce_time_reviews r
          WHERE r.tenant_id = te.tenant_id AND r.entry_id = te.id
          ORDER BY r.created_at DESC LIMIT 1) AS reviewStatus
       FROM time_entries te JOIN employees e ON e.id = te.employee_id AND e.tenant_id = te.tenant_id
       WHERE te.tenant_id = ? AND te.clock_in >= ? AND te.clock_in < ?`;
    const where: string[] = [];
    const bindings: string[] = [tenantId, `${from}T00:00:00.000Z`, `${shiftDate(to!, 1)}T00:00:00.000Z`];
    const hoursContext = await tenantHoursContext(db, tenantId);
    if (hoursContext.businessType === 'supermarket') {
      const requestedBranch = url.searchParams.get('branchId');
      if (requestedBranch) {
        const branchId = optionalId(requestedBranch);
        await assertBranchAllowed(db, user, tenantId, branchId);
        where.push('te.branch_id = ?');
        bindings.push(branchId || '');
      } else if (user.role !== 'owner' && user.role !== 'admin' && user.role !== 'platform_admin') {
        const ownBranch = await employeeBranchId(db, user);
        if (ownBranch) {
          where.push('te.branch_id = ?');
          bindings.push(ownBranch);
        } else {
          where.push('te.branch_id IS NULL');
        }
      }
    }
    const { results } = await db.prepare(
      `${entrySelect} ${where.length ? `AND ${where.join(' AND ')}` : ''}
       ORDER BY te.clock_in DESC LIMIT 1000`
    ).bind(...bindings).all<Record<string, unknown>>();
    const mayViewPay = user.role === 'platform_admin' || user.role === 'owner' || user.role === 'admin';
    return json({
      success: true,
      entries: results.map(entry => {
        const duration = typeof entry.clockOut === 'string'
          ? Math.max(0, Date.parse(entry.clockOut) - Date.parse(String(entry.clockIn)) - Number(entry.breakMinutes) * 60_000)
          : null;
        const hours = duration === null ? null : Math.round(duration / 36_000) / 100;
        const overtimeMinutes = Number(entry.overtimeMinutes) || 0;
        const overtimeHours = entry.overtimeStatus === 'approved'
          ? Math.min(hours ?? 0, Math.round(overtimeMinutes / 60 * 100) / 100)
          : 0;
        const regularHours = hours === null ? null : Math.round((hours - overtimeHours) * 100) / 100;
        return {
          ...entry,
          hours,
          regularHours,
          overtimeHours,
          grossPayMinor: mayViewPay && hours !== null && entry.payType === 'hourly'
            ? Math.round(hours * Number(entry.payRateMinor))
            : null,
          payRateMinor: mayViewPay ? entry.payRateMinor : undefined,
          currency: mayViewPay ? entry.currency : undefined,
          payType: undefined,
          payPeriod: undefined
        };
      })
    });
  }
  if (url.pathname === '/api/workforce/clock' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown; action?: unknown; branchId?: unknown; breakMinutes?: unknown; notes?: unknown; source?: unknown }>(request);
    if (user.role === 'platform_admin' || !user.tenantId || !user.employeeId || body.tenantId !== user.tenantId) {
      throw new HttpError(403, 'tenant_scope_mismatch');
    }
    await assertTenantWritable(db, user.tenantId);
    if (!['clock_in', 'clock_out', 'start_break', 'end_break'].includes(String(body.action))) {
      throw new HttpError(400, 'invalid_clock_action');
    }
    const active = await db.prepare(
      `SELECT id, clock_in AS clockIn, clock_out AS clockOut, break_started_at AS breakStartedAt,
              break_minutes AS breakMinutes, status, branch_id AS branchId,
              schedule_id AS scheduleId, scheduled_start AS scheduledStart, scheduled_end AS scheduledEnd
       FROM time_entries WHERE tenant_id = ? AND employee_id = ? AND clock_out IS NULL`
    ).bind(user.tenantId, user.employeeId).first<Record<string, unknown>>();
    const now = new Date();
    const stamp = now.toISOString();
    if (body.action === 'clock_in') {
      if (active) throw new HttpError(409, 'shift_already_open');
      const tenantRow = await db.prepare(
        `SELECT location_lat AS locationLat, location_lng AS locationLng,
                geofence_radius_meters AS geofenceRadiusMeters,
                require_location_for_shift AS requireLocationForShift
         FROM tenants WHERE id = ?`
      ).bind(user.tenantId).first<{
        locationLat: number | null;
        locationLng: number | null;
        geofenceRadiusMeters: number | null;
        requireLocationForShift: number;
      }>();

      let distanceMeters: number | null = null;
      let clientLat = typeof (body as Record<string, unknown>).lat === 'number' && Number.isFinite((body as Record<string, unknown>).lat)
        ? (body as Record<string, unknown>).lat as number
        : null;
      let clientLng = typeof (body as Record<string, unknown>).lng === 'number' && Number.isFinite((body as Record<string, unknown>).lng)
        ? (body as Record<string, unknown>).lng as number
        : null;

      const locationEstimateEnabled = tenantRow !== null
        && Number(tenantRow.requireLocationForShift) === 1
        && tenantRow.locationLat != null
        && tenantRow.locationLng != null;
      if (locationEstimateEnabled && tenantRow !== null
        && tenantRow.locationLat !== null && tenantRow.locationLng !== null
        && clientLat !== null && clientLng !== null
        && isValidCoordinate(clientLat, clientLng)
        && isValidCoordinate(tenantRow.locationLat, tenantRow.locationLng)) {
        distanceMeters = calculateDistanceMeters(clientLat, clientLng, tenantRow.locationLat, tenantRow.locationLng);
      } else {
        clientLat = null;
        clientLng = null;
      }
      const locationVerification = distanceMeters === null ? 'not_provided' : 'unverified';

      const tenantHours = await tenantHoursContext(db, user.tenantId);
      let markers = { scheduleId: null as string | null, scheduledStart: null as string | null, scheduledEnd: null as string | null, lateMinutes: 0, earlyMinutes: 0 };
      if (tenantHours.businessType === 'supermarket') {
        const localDate = tenantCalendarDate(now, tenantHours.timeZone);
        const branchId = optionalId(body.branchId) || await employeeBranchId(db, user);
        const { results: schedules } = await db.prepare(
          `SELECT id, tenant_id AS tenant_id, branch_id AS branch_id, employee_id AS employee_id,
                  name, days_json AS days_json, start_time AS start_time, end_time AS end_time,
                  active, effective_date AS effective_date
           FROM workforce_schedules
           WHERE tenant_id = ? AND active = 1
             AND (employee_id IS NULL OR employee_id = ?)
             AND (branch_id IS NULL OR branch_id = ?)
             AND (effective_date IS NULL OR effective_date = ?)`
        ).bind(user.tenantId, user.employeeId, branchId, localDate).all<ScheduleRow>();
        const chosen = resolveSchedule(schedules, user.employeeId, branchId, localDate);
        markers = computeScheduleMarkers(chosen, stamp, null, localDate, tenantHours.timeZone);
      }

      const entryId = id();
      await db.prepare(
        `INSERT INTO time_entries
         (id, tenant_id, employee_id, branch_id, clock_in, status, created_at, updated_at,
          pay_type, pay_rate_minor, pay_period, currency,
          clock_in_lat, clock_in_lng, clock_in_distance_meters,
          clock_source, schedule_id, scheduled_start, scheduled_end, late_minutes, early_minutes)
         SELECT ?, e.tenant_id, e.id, ?, ?, 'open', ?, ?, e.pay_type, e.pay_rate_minor, e.pay_period, e.currency,
                ?, ?, ?, ?, ?, ?, ?, ?, ?
         FROM employees e
         WHERE e.tenant_id = ? AND e.id = ? AND e.active = 1`
      ).bind(
        entryId, optionalId(body.branchId), stamp, stamp, stamp, clientLat, clientLng, distanceMeters,
        parseClockSource(body.source), markers.scheduleId, markers.scheduledStart, markers.scheduledEnd,
        markers.lateMinutes, markers.earlyMinutes, user.tenantId, user.employeeId
      ).run();
      const createdEntry = await db.prepare(
        'SELECT id FROM time_entries WHERE id = ? AND tenant_id = ?'
      ).bind(entryId, user.tenantId).first<{ id: string }>();
      if (!createdEntry) throw new HttpError(403, 'employee_account_required');
      await audit(db, user.id, user.tenantId, 'time.clock_in', 'time_entry', entryId, {
        at: stamp, lat: clientLat, lng: clientLng, distanceMeters, locationVerification
      });
      return json({
        success: true, action: body.action, entryId, timestamp: stamp, distanceMeters, locationVerification
      }, 201);
    }
    if (!active) throw new HttpError(409, 'no_open_shift');
    if (body.action === 'start_break') {
      if (active.breakStartedAt) throw new HttpError(409, 'break_in_progress');
      await db.prepare('UPDATE time_entries SET break_started_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .bind(stamp, stamp, active.id, user.tenantId).run();
      await audit(db, user.id, user.tenantId, 'time.break_started', 'time_entry', String(active.id), { at: stamp });
      return json({ success: true, action: body.action, timestamp: stamp });
    }
    if (body.action === 'end_break') {
      if (typeof active.breakStartedAt !== 'string') throw new HttpError(409, 'no_break_in_progress');
      const minutes = Math.max(1, Math.ceil((now.getTime() - Date.parse(active.breakStartedAt)) / 60_000));
      await db.prepare(
        `UPDATE time_entries SET break_minutes = break_minutes + ?, break_started_at = NULL, updated_at = ?
         WHERE id = ? AND tenant_id = ?`
      ).bind(minutes, stamp, active.id, user.tenantId).run();
      await audit(db, user.id, user.tenantId, 'time.break_ended', 'time_entry', String(active.id), { at: stamp, minutes });
      return json({ success: true, action: body.action, breakMinutesAdded: minutes, timestamp: stamp });
    }
    if (active.breakStartedAt) throw new HttpError(409, 'break_must_end_first');
    const notes = typeof body.notes === 'string' ? body.notes.slice(0, 500) : '';
    let earlyMinutes = 0;
    const tenantHours = await tenantHoursContext(db, user.tenantId);
    if (tenantHours.businessType === 'supermarket') {
      if (typeof active.scheduledEnd === 'string') {
        earlyMinutes = Math.max(0, Math.floor((Date.parse(active.scheduledEnd) - now.getTime()) / 60_000));
      } else {
        const localDate = tenantCalendarDate(new Date(String(active.clockIn)), tenantHours.timeZone);
        const branchId = typeof active.branchId === 'string' ? active.branchId : await employeeBranchId(db, user);
        const { results: schedules } = await db.prepare(
          `SELECT id, tenant_id AS tenant_id, branch_id AS branch_id, employee_id AS employee_id,
                  name, days_json AS days_json, start_time AS start_time, end_time AS end_time,
                  active, effective_date AS effective_date
           FROM workforce_schedules
           WHERE tenant_id = ? AND active = 1
             AND (employee_id IS NULL OR employee_id = ?)
             AND (branch_id IS NULL OR branch_id = ?)
             AND (effective_date IS NULL OR effective_date = ?)`
        ).bind(user.tenantId, user.employeeId, branchId, localDate).all<ScheduleRow>();
        const chosen = resolveSchedule(schedules, user.employeeId, branchId, localDate);
        const markers = computeScheduleMarkers(chosen, String(active.clockIn), stamp, localDate, tenantHours.timeZone);
        earlyMinutes = markers.earlyMinutes;
      }
    }
    await db.prepare(
      `UPDATE time_entries SET clock_out = ?, notes = ?, status = 'submitted', early_minutes = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND clock_out IS NULL`
    ).bind(stamp, notes, earlyMinutes, stamp, active.id, user.tenantId).run();
    await audit(db, user.id, user.tenantId, 'time.clock_out', 'time_entry', String(active.id), { at: stamp, earlyMinutes });
    return json({ success: true, action: body.action, entryId: active.id, timestamp: stamp, earlyMinutes });
  }
  if (url.pathname === '/api/workforce/overtime/request' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown; minutes?: unknown }>(request);
    if (user.role === 'platform_admin' || !user.tenantId || !user.employeeId || body.tenantId !== user.tenantId) {
      throw new HttpError(403, 'tenant_scope_mismatch');
    }
    await assertTenantWritable(db, user.tenantId);
    const minutes = positiveIntegerOrZero(body.minutes, 'overtimeMinutes');
    if (minutes < 15 || minutes > 12 * 60) {
      throw new HttpError(400, 'invalid_overtime_duration');
    }
    const active = await db.prepare(
      `SELECT id, overtime_minutes AS overtimeMinutes, overtime_status AS overtimeStatus
       FROM time_entries WHERE tenant_id = ? AND employee_id = ? AND clock_out IS NULL`
    ).bind(user.tenantId, user.employeeId).first<Record<string, unknown>>();
    if (!active) throw new HttpError(409, 'shift_required');
    const stamp = new Date().toISOString();
    await db.prepare(
      `UPDATE time_entries SET overtime_minutes = MAX(overtime_minutes, ?), overtime_status = 'requested',
         overtime_requested_at = COALESCE(overtime_requested_at, ?), updated_at = ?
       WHERE id = ? AND tenant_id = ?`
    ).bind(minutes, stamp, stamp, active.id, user.tenantId).run();
    await audit(db, user.id, user.tenantId, 'time.overtime_requested', 'time_entry', String(active.id), { minutes });
    return json({ success: true, overtimeMinutes: minutes, overtimeStatus: 'requested' });
  }
  if (url.pathname === '/api/workforce/overtime/review' && request.method === 'POST') {
    requireSameOrigin(request);
    if (!user.tenantId) throw new HttpError(403, 'tenant_required');
    requireRole(user, ['owner', 'admin', 'manager']);
    const body = await readJson<{ tenantId?: unknown; entryId?: unknown; decision?: unknown }>(request);
    if (body.tenantId !== user.tenantId) throw new HttpError(403, 'tenant_scope_mismatch');
    await assertTenantWritable(db, user.tenantId);
    if (typeof body.entryId !== 'string' || !['approved', 'rejected'].includes(String(body.decision))) {
      throw new HttpError(400, 'invalid_overtime_decision');
    }
    const stamp = new Date().toISOString();
    const result = await db.prepare(
      `UPDATE time_entries SET overtime_status = ?, overtime_reviewed_by = ?, overtime_reviewed_at = ?,
         overtime_minutes = CASE WHEN ? = 'rejected' THEN 0 ELSE overtime_minutes END, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND overtime_status = 'requested'`
    ).bind(body.decision, user.id, stamp, body.decision, stamp, body.entryId, user.tenantId).run();
    if (changedRows(result) === 0) throw new HttpError(404, 'overtime_request_not_found');
    await audit(db, user.id, user.tenantId, `time.overtime_${body.decision}`, 'time_entry', body.entryId, {});
    return json({ success: true });
  }
  if (url.pathname === '/api/workforce/timesheets/approve' && request.method === 'POST') {
    requireSameOrigin(request);
    if (!user.tenantId) throw new HttpError(403, 'tenant_required');
    requireRole(user, ['owner', 'admin', 'manager']);
    const body = await readJson<{ tenantId?: unknown; entryId?: unknown; decision?: unknown }>(request);
    if (body.tenantId !== user.tenantId) throw new HttpError(403, 'tenant_scope_mismatch');
    await assertTenantWritable(db, user.tenantId);
    if (typeof body.entryId !== 'string' || !['approved', 'rejected'].includes(String(body.decision))) {
      throw new HttpError(400, 'invalid_approval_decision');
    }
    const result = await db.prepare(
      `UPDATE time_entries SET status = ?, approved_by = ?, approved_at = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND status = 'submitted'`
    ).bind(body.decision, user.id, new Date().toISOString(), new Date().toISOString(), body.entryId, user.tenantId).run();
    if (changedRows(result) === 0) throw new HttpError(404, 'time_entry_not_found');
    await audit(db, user.id, user.tenantId, `time.${body.decision}`, 'time_entry', body.entryId, {});
    return json({ success: true });
  }
  const entryMatch = url.pathname.match(/^\/api\/workforce\/time-entries\/([^/]+)$/);
  if (entryMatch && request.method === 'PATCH') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown; clockIn?: unknown; clockOut?: unknown; breakMinutes?: unknown; reason?: unknown }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin', 'manager']);
    const reason = boundedString(body.reason, 'correctionReason', 5, 500);
    const existing = await db.prepare(
      `SELECT clock_in AS clockIn, clock_out AS clockOut, break_minutes AS breakMinutes, status
       FROM time_entries WHERE id = ? AND tenant_id = ?`
    ).bind(entryMatch[1], body.tenantId).first<Record<string, unknown>>();
    if (!existing || !['submitted', 'rejected'].includes(String(existing.status))) {
      throw new HttpError(404, 'time_entry_not_found');
    }
    const clockIn = typeof body.clockIn === 'string' ? new Date(body.clockIn) : new Date(String(existing.clockIn));
    const clockOut = body.clockOut === null ? null
      : typeof body.clockOut === 'string' ? new Date(body.clockOut)
      : existing.clockOut ? new Date(String(existing.clockOut)) : null;
    if (Number.isNaN(clockIn.getTime()) || (clockOut && Number.isNaN(clockOut.getTime())) ||
        (clockOut && clockOut <= clockIn)) throw new HttpError(400, 'invalid_time_interval');
    const breakMinutes = body.breakMinutes === undefined ? Number(existing.breakMinutes) : positiveIntegerOrZero(body.breakMinutes, 'breakMinutes');
    if (clockOut && breakMinutes > Math.floor((clockOut.getTime() - clockIn.getTime()) / 60_000)) {
      throw new HttpError(400, 'break_exceeds_shift');
    }
    const updated = {
      clockIn: clockIn.toISOString(), clockOut: clockOut?.toISOString() || null, breakMinutes
    };
    const now = new Date().toISOString();
    const results = await db.batch([
      db.prepare(
        `UPDATE time_entries SET clock_in = ?, clock_out = ?, break_minutes = ?, status = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ? AND status IN ('submitted', 'rejected')`
      ).bind(updated.clockIn, updated.clockOut, updated.breakMinutes, updated.clockOut ? 'submitted' : 'open', now, entryMatch[1], body.tenantId),
      db.prepare(
        `INSERT INTO employee_time_audit
         (id, tenant_id, entry_id, actor_id, action, previous_json, current_json, reason, created_at)
         SELECT ?, ?, ?, ?, 'time.corrected', ?, ?, ?, ?
         WHERE changes() = 1`
      ).bind(id(), body.tenantId, entryMatch[1], actor.id, JSON.stringify(existing), JSON.stringify(updated), reason, now)
    ]);
    if (changedRows(results[0]) === 0) throw new HttpError(409, 'time_entry_changed');
    return json({ success: true });
  }
  if (url.pathname === '/api/workforce/payroll/export' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!tenantId || !isDate(from) || !isDate(to) || from > to || daysBetween(from, to) > 366) {
      throw new HttpError(400, 'invalid_date_range');
    }
    const { access, user: actor } = await requireTenantAccess(request, env, tenantId, ['owner', 'admin'], { allowReadOnly: true });
    assertFeature(access.entitlements, 'reports', access.planName);
    const hoursContext = await tenantHoursContext(db, tenantId);
    const requestedBranch = url.searchParams.get('branchId');
    const branchClause = hoursContext.businessType === 'supermarket' && requestedBranch ? ' AND te.branch_id = ?' : '';
    const exportBindings = [tenantId, `${from}T00:00:00.000Z`, `${shiftDate(to, 1)}T00:00:00.000Z`];
    if (branchClause) exportBindings.push(optionalId(requestedBranch) || '');
    const { results } = await db.prepare(
      `SELECT e.name, e.role, COALESCE(te.pay_type, e.pay_type) AS payType,
        COALESCE(te.pay_rate_minor, e.pay_rate_minor) AS payRateMinor,
        COALESCE(te.pay_period, e.pay_period) AS payPeriod, COALESCE(te.currency, e.currency) AS currency,
        te.clock_in AS clockIn, te.clock_out AS clockOut,
        te.break_minutes AS breakMinutes, te.status,
        te.overtime_minutes AS overtimeMinutes, te.overtime_status AS overtimeStatus,
        te.clock_source AS clockSource, te.late_minutes AS lateMinutes, te.early_minutes AS earlyMinutes
       FROM time_entries te JOIN employees e ON e.id = te.employee_id AND e.tenant_id = te.tenant_id
       WHERE te.tenant_id = ? AND te.clock_in >= ? AND te.clock_in < ? AND te.status = 'approved'${branchClause}
       ORDER BY e.name, te.clock_in LIMIT 5000`
    ).bind(...exportBindings).all<Record<string, unknown>>();
    const rows: (string | number | null)[][] = [['Employee', 'Role', 'Clock in (UTC)', 'Clock out (UTC)', 'Break minutes', 'Regular hours', 'Overtime hours', 'Hours', 'Clock source', 'Late minutes', 'Early minutes', 'Pay type', 'Configured rate (minor units)', 'Gross pay (minor units)', 'Currency']];
    for (const entry of results) {
      const duration = entry.clockOut
        ? Math.max(0, Date.parse(String(entry.clockOut)) - Date.parse(String(entry.clockIn)) - Number(entry.breakMinutes) * 60_000)
        : 0;
      const hours = Math.round(duration / 36_000) / 100;
      const overtimeHours = entry.overtimeStatus === 'approved'
        ? Math.min(hours, Math.round(Number(entry.overtimeMinutes || 0) / 60 * 100) / 100)
        : 0;
      const regularHours = Math.round((hours - overtimeHours) * 100) / 100;
      const grossMinor = entry.payType === 'hourly' ? Math.round(hours * Number(entry.payRateMinor)) : '';
      rows.push([
        String(entry.name || ''), String(entry.role || ''), String(entry.clockIn || ''),
        entry.clockOut === null ? '' : String(entry.clockOut || ''), Number(entry.breakMinutes || 0),
        regularHours, overtimeHours, hours, String(entry.clockSource || ''), Number(entry.lateMinutes || 0),
        Number(entry.earlyMinutes || 0), String(entry.payType || ''), Number(entry.payRateMinor || 0), grossMinor, String(entry.currency || '')
      ]);
    }
    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    await audit(db, actor.id, tenantId, 'time.payroll_exported', 'tenant', tenantId,
      { from, to, rows: results.length, branchId: requestedBranch || null });
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="time-export-${from}-${to}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  }
  if (url.pathname === '/api/workforce/invites' && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    if (!tenantId)       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin'], { allowReadOnly: true });
    const { results } = await db.prepare(
      `SELECT i.id, i.employee_id AS employeeId, i.invite_name AS inviteName, i.role,
        i.expires_at AS expiresAt, i.requires_setup AS requiresSetup, i.used_at AS usedAt,
        i.revoked, i.created_at AS createdAt, e.name AS employeeName
       FROM employee_invites i LEFT JOIN employees e ON e.id = i.employee_id AND e.tenant_id = i.tenant_id
       WHERE i.tenant_id = ? ORDER BY i.created_at DESC LIMIT 200`
    ).bind(tenantId).all<Record<string, unknown>>();
    return json({
      success: true,
      invites: results.map(row => ({
        id: row.id,
        employeeId: row.employeeId,
        name: row.employeeName || row.inviteName || 'Team member',
        role: row.role,
        expiresAt: row.expiresAt,
        requiresSetup: Number(row.requiresSetup) === 1,
        usedAt: row.usedAt,
        revoked: Number(row.revoked) === 1,
        createdAt: row.createdAt
      }))
    });
  }
  if (url.pathname === '/api/workforce/invites' && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{
      tenantId?: unknown; employeeId?: unknown; name?: unknown; role?: unknown; pin?: unknown; payType?: unknown;
    }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    let employeeId: string | null;
    let requiresSetup = 0;
    let previewName: string;
    let inviteRole = 'staff';

    if (typeof body.employeeId === 'string' && body.employeeId) {
      const existing = await db.prepare(
        'SELECT id, name, role FROM employees WHERE tenant_id = ? AND id = ? AND active = 1'
      ).bind(body.tenantId, body.employeeId).first<{ id: string; name: string; role: string }>();
      if (!existing) throw new HttpError(404, 'employee_not_found');
      employeeId = existing.id;
      previewName = existing.name;
      inviteRole = ['admin', 'manager', 'teamlead', 'cashier', 'staff'].includes(existing.role)
        ? existing.role
        : 'staff';
    } else {
      const name = boundedString(body.name, 'employeeName', 2, 120);
      const role = body.role;
      if (!['manager', 'teamlead', 'cashier', 'staff'].includes(String(role))) throw new HttpError(400, 'invalid_employee_role');
      inviteRole = String(role);
      previewName = name;
      const hasPin = typeof body.pin === 'string' && /^\d{6,8}$/.test(body.pin);
      // Reserve a slot now: existing active employees + other pending new-hire invites.
      const usage = await db.prepare(
        `SELECT (SELECT COUNT(*) FROM employees WHERE tenant_id = ? AND active = 1) AS employees,
                (SELECT COUNT(*) FROM employee_invites WHERE tenant_id = ? AND employee_id IS NULL AND revoked = 0) AS pending`
      ).bind(body.tenantId, body.tenantId).first<{ employees: number; pending: number }>();
      const access = await loadTenantAccess(db, body.tenantId);
      const limit = limitOf(access.entitlements, 'max_employees');
      if (Number(usage?.employees || 0) + Number(usage?.pending || 0) + 1 > limit) {
        throw new HttpError(409, 'limit_exceeded', { limit, resource: 'max_employees', plan: access.planName });
      }

      const pinPepper = env.EMPLOYEE_PIN_PEPPER;
      if (!pinPepper || pinPepper.length < 32) throw new HttpError(503, 'employee_login_unavailable');
      if (hasPin) {
        const newEmployeeId = id();
        const nowIso = new Date().toISOString();
        const credentials = await hashPassword(String(body.pin));
        const lookupHash = await hmacSha256(pinPepper, `${body.tenantId}:${body.pin}`);
        const userEmail = `${newEmployeeId}@employee.invalid`;
        await db.batch([
          db.prepare(
            `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at, email_verified)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`
          ).bind(newEmployeeId, userEmail, name, credentials.hash, credentials.salt, role, body.tenantId, newEmployeeId, nowIso),
          db.prepare(
            `INSERT INTO employees
             (id, tenant_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).bind(newEmployeeId, body.tenantId, newEmployeeId, name, credentials.hash, credentials.salt, lookupHash, role, nowIso, nowIso),
          db.prepare(
            `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
             VALUES (?, ?, ?, 'employee.invited', 'employee', ?, ?)`
          ).bind(id(), body.tenantId, actor.id, newEmployeeId, nowIso)
        ]).catch(async error => {
          const duplicatePin = await db.prepare(
            'SELECT id FROM employees WHERE tenant_id = ? AND pin_lookup_hash = ?'
          ).bind(body.tenantId, lookupHash).first<{ id: string }>();
          if (duplicatePin) throw new HttpError(409, 'pin_already_assigned');
          throw error;
        });
        employeeId = newEmployeeId;
        requiresSetup = 0;
      } else {
        // No PIN yet: the invitee sets their own PIN on first open, which creates the employee.
        employeeId = null;
        requiresSetup = 1;
      }
    }

    const token = randomToken(32);
    const tokenHash = await sha256(token);
    const inviteId = id();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      `INSERT INTO employee_invites
       (id, tenant_id, employee_id, invite_name, token_hash, role, expires_at, requires_setup, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      inviteId, body.tenantId, employeeId, previewName, tokenHash,
      inviteRole, expiresAt, requiresSetup, actor.id, now
    ).run();
    await audit(db, actor.id, body.tenantId, 'invite.created', 'employee_invite', inviteId, { employeeId, requiresSetup });

    const base = env.APP_BASE_URL || new URL(request.url).origin;
    return json({
      success: true,
      invite: {
        id: inviteId,
        token,
        url: `${base}/?invite=${encodeURIComponent(token)}`,
        employeeId,
        name: previewName,
        role: inviteRole,
        expiresAt,
        requiresSetup: requiresSetup === 1
      }
    }, 201);
  }

  const inviteActionMatch = url.pathname.match(/^\/api\/workforce\/invites\/([^/]+)(?:\/(revoke|regenerate))?$/);
  if (inviteActionMatch && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    const inviteId = inviteActionMatch[1];
    const action = inviteActionMatch[2];
    const invite = await db.prepare(
      'SELECT id, employee_id AS employeeId, role, invite_name AS inviteName FROM employee_invites WHERE id = ? AND tenant_id = ?'
    ).bind(inviteId, body.tenantId).first<{ id: string; employeeId: string | null; role: string; inviteName: string | null }>();
    if (!invite) throw new HttpError(404, 'invite_not_found');

    if (action === 'revoke' || request.method === 'POST' && !action) {
      await db.prepare('UPDATE employee_invites SET revoked = 1 WHERE id = ? AND tenant_id = ?')
        .bind(inviteId, body.tenantId).run();
      await audit(db, actor.id, body.tenantId, 'invite.revoked', 'employee_invite', inviteId, {});
      return json({ success: true, revoked: true });
    }
    if (action === 'regenerate') {
      const token = randomToken(32);
      const tokenHash = await sha256(token);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await db.prepare(
        `UPDATE employee_invites SET token_hash = ?, expires_at = ?, revoked = 0, used_at = NULL, created_at = ?
         WHERE id = ? AND tenant_id = ?`
      ).bind(tokenHash, expiresAt, new Date().toISOString(), inviteId, body.tenantId).run();
      const base = env.APP_BASE_URL || new URL(request.url).origin;
      await audit(db, actor.id, body.tenantId, 'invite.regenerated', 'employee_invite', inviteId, {});
      return json({
        success: true,
        invite: { id: inviteId, token, url: `${base}/?invite=${encodeURIComponent(token)}`, expiresAt }
      });
    }
    throw new HttpError(405, 'method_not_allowed');
  }
  if (url.pathname.match(/^\/api\/workforce\/invites\/[^/]+$/) && request.method === 'DELETE') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    const inviteId = url.pathname.split('/').pop() || '';
    // `employee_invites` is a compatibility view after 0032; INSTEAD OF trigger
    // writes report zero direct changes, so verify the row before deleting it.
    const existing = await db.prepare(
      'SELECT id FROM employee_invites WHERE id = ? AND tenant_id = ?'
    ).bind(inviteId, body.tenantId).first<{ id: string }>();
    if (!existing) throw new HttpError(404, 'invite_not_found');
    await db.prepare('DELETE FROM employee_invites WHERE id = ? AND tenant_id = ?')
      .bind(inviteId, body.tenantId).run();
    await audit(db, actor.id, body.tenantId, 'invite.deleted', 'employee_invite', inviteId, {});
    return json({ success: true, deleted: true });
  }

  const pinResetMatch = url.pathname.match(/^\/api\/workforce\/employees\/([^/]+)\/pin$/);
  if (pinResetMatch && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown; pin?: unknown; disable?: unknown }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    const { user: actor } = await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin']);
    const pinPepper = env.EMPLOYEE_PIN_PEPPER;
    if (!pinPepper || pinPepper.length < 32) throw new HttpError(503, 'employee_login_unavailable');
    const employeeId = pinResetMatch[1];
    const employee = await db.prepare(
      'SELECT id, user_id AS userId FROM employees WHERE id = ? AND tenant_id = ?'
    ).bind(employeeId, body.tenantId).first<{ id: string; userId: string }>();
    if (!employee) throw new HttpError(404, 'employee_not_found');

    if (body.disable === true) {
      await db.prepare(
        `UPDATE employees SET pin_lookup_hash = ?, active = 0, updated_at = ? WHERE id = ? AND tenant_id = ?`
      ).bind(await hmacSha256(pinPepper, `${body.tenantId}:disabled:${randomToken(8)}`), new Date().toISOString(), employeeId, body.tenantId).run();
      await db.prepare('UPDATE users SET active = 0 WHERE id = ? AND tenant_id = ?')
        .bind(employee.userId, body.tenantId).run();
      await audit(db, actor.id, body.tenantId, 'employee.pin_disabled', 'employee', employeeId, {});
      return json({ success: true, disabled: true });
    }

    const pin = String(body.pin || '');
    const resetPin = checkPin(pin);
    if (!resetPin.valid) throw new HttpError(400, pinErrorCode(resetPin.problem));
    const credentials = await hashPassword(pin);
    const lookupHash = await hmacSha256(pinPepper, `${body.tenantId}:${pin}`);
    const duplicate = await db.prepare(
      'SELECT id FROM employees WHERE tenant_id = ? AND pin_lookup_hash = ? AND id != ?'
    ).bind(body.tenantId, lookupHash, employeeId).first<{ id: string }>();
    if (duplicate) throw new HttpError(409, 'pin_already_assigned');
    await db.batch([
      db.prepare(
        `UPDATE employees SET pin_hash = ?, pin_salt = ?, pin_lookup_hash = ?,
         failed_pin_attempts = 0, pin_locked_until = NULL, updated_at = ?
         WHERE id = ? AND tenant_id = ?`
      ).bind(credentials.hash, credentials.salt, lookupHash, new Date().toISOString(), employeeId, body.tenantId),
      db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ? AND tenant_id = ?')
        .bind(credentials.hash, credentials.salt, employee.userId, body.tenantId),
      db.prepare(
        `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
         VALUES (?, ?, ?, 'employee.pin_reset', 'employee', ?, ?)`
      ).bind(id(), body.tenantId, actor.id, employeeId, new Date().toISOString())
    ]);
    return json({ success: true, pinReset: true });
  }

  const verificationMatch = url.pathname.match(/^\/api\/workforce\/employees\/([^/]+)\/verification$/);
  if (verificationMatch && request.method === 'GET') {
    const tenantId = url.searchParams.get('tenantId') || '';
    if (!tenantId)       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    const record = await readEmployeeVerification(db, tenantId, verificationMatch[1]);
    return json({
      success: true,
      verification: record ? {
        employeeId: record.employeeId,
        email: record.email,
        emailVerified: Boolean(record.verifiedAt),
        verifiedAt: record.verifiedAt,
        sentAt: record.sentAt,
        expiresAt: record.expiresAt,
        sendCount: record.sendCount,
        lastError: record.lastError
      } : null
    });
  }
  if (verificationMatch && request.method === 'POST') {
    requireSameOrigin(request);
    const body = await readJson<{ tenantId?: unknown; email?: unknown }>(request);
    if (typeof body.tenantId !== 'string')       throw new HttpError(400, 'tenant_id_required');
    await requireTenantAccess(request, env, body.tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: true });
    await assertTenantWritable(db, body.tenantId);
    const employee = await db.prepare(
      'SELECT id, name FROM employees WHERE id = ? AND tenant_id = ? AND active = 1'
    ).bind(verificationMatch[1], body.tenantId).first<{ id: string; name: string }>();
    if (!employee) throw new HttpError(404, 'employee_not_found');
    const existing = await readEmployeeVerification(db, body.tenantId, employee.id);
    const email = body.email === undefined || body.email === null || body.email === ''
      ? existing?.email
      : normalizeVerificationEmail(body.email);
    if (!email) throw new HttpError(400, 'work_email_required');
    const result = await startEmployeeVerification(env, request, db, {
      tenantId: body.tenantId,
      employeeId: employee.id,
      email
    });
    if (!result.sent) {
      throw new HttpError(502, 'email_send_failed');
    }
    await audit(db, user.id, body.tenantId, 'employee.verification_sent', 'employee', employee.id, { email });
    return json({ success: true, sent: true });
  }

  throw new HttpError(404, 'route_not_found');
}

async function inviteRequest(request: Request, env: Env, url: URL): Promise<Response> {
  const db = requireDatabase(env);
  const parts = url.pathname.split('/').filter(Boolean); // ['api','invite',token,(action?)]
  const token = decodeURIComponent(parts[2] || '');
  if (!token || token.length < 16 || token.length > 256) throw new HttpError(404, 'invite_link_invalid');
  const tokenHash = await sha256(token);
  const invite = await db.prepare(
    `SELECT i.id, i.tenant_id AS tenantId, i.employee_id AS employeeId, i.invite_name AS inviteName,
            i.role, i.expires_at AS expiresAt, i.requires_setup AS requiresSetup, i.used_at AS usedAt,
            i.revoked, t.name AS tenantName
     FROM employee_invites i JOIN tenants t ON t.id = i.tenant_id
     WHERE i.token_hash = ?`
  ).bind(tokenHash).first<{
    id: string; tenantId: string; employeeId: string | null; inviteName: string | null;
    role: string; expiresAt: string; requiresSetup: number; usedAt: string | null;
    revoked: number; tenantName: string;
  }>();
  if (!invite || Number(invite.revoked) === 1) throw new HttpError(404, 'invite_link_inactive');
  if (invite.expiresAt < new Date().toISOString()) {
    throw new HttpError(410, 'invite_link_expired');
  }
  const action = parts[3];
  const requiresSetup = Number(invite.requiresSetup) === 1 && !invite.usedAt;

  if (request.method === 'GET' && !action) {
    let displayName = invite.inviteName || 'Team member';
    if (invite.employeeId) {
      const employee = await db.prepare(
        'SELECT name FROM employees WHERE id = ? AND tenant_id = ?'
      ).bind(invite.employeeId, invite.tenantId).first<{ name: string }>();
      if (employee?.name) displayName = employee.name;
    }
    return json({
      success: true,
      invite: {
        tenantName: invite.tenantName,
        employeeName: displayName,
        role: invite.role,
        requiresPinSetup: requiresSetup,
        expiresAt: invite.expiresAt
      }
    });
  }

  requireSameOrigin(request);
  const pinPepper = env.EMPLOYEE_PIN_PEPPER;
  if (!pinPepper || pinPepper.length < 32) throw new HttpError(503, 'employee_login_unavailable');
  const body = await readJson<{ pin?: unknown }>(request);
  const pin = String(body.pin || '');
  if (!/^\d{6,8}$/.test(pin)) throw new HttpError(400, 'invalid_pin_format');
  if (!action) {
    const invitePin = checkPin(pin);
    if (!invitePin.valid) throw new HttpError(400, pinErrorCode(invitePin.problem));
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  await enforceLoginRateLimit(db, `invite:${ip}:${invite.id}`);

  if (!action) {
    // First-time setup: the invitee chooses a PIN, which creates the employee record.
    if (!requiresSetup) throw new HttpError(409, 'invite_already_activated');
    if (!invite.inviteName) throw new HttpError(404, 'invite_incomplete');
    const access = await loadTenantAccess(db, invite.tenantId);
    assertWritable(access);
    const employeeCount = await db.prepare(
      'SELECT COUNT(*) AS count FROM employees WHERE tenant_id = ? AND active = 1'
    ).bind(invite.tenantId).first<{ count: number }>();
    if (Number(employeeCount?.count || 0) + 1 > limitOf(access.entitlements, 'max_employees')) {
      throw new HttpError(409, 'limit_exceeded', {
        limit: limitOf(access.entitlements, 'max_employees'),
        resource: 'max_employees',
        plan: access.planName
      });
    }
    const role = ['admin', 'manager', 'teamlead', 'cashier', 'staff'].includes(invite.role) ? invite.role : 'staff';
    const credentials = await hashPassword(pin);
    const lookupHash = await hmacSha256(pinPepper, `${invite.tenantId}:${pin}`);
    const duplicate = await db.prepare(
      'SELECT id FROM employees WHERE tenant_id = ? AND pin_lookup_hash = ?'
    ).bind(invite.tenantId, lookupHash).first<{ id: string }>();
    if (duplicate) throw new HttpError(409, 'pin_already_assigned');
    const newEmployeeId = id();
    const now = new Date().toISOString();
    const userEmail = `${newEmployeeId}@employee.invalid`;
    await db.batch([
      db.prepare(
        `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at, email_verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)`
      ).bind(newEmployeeId, userEmail, invite.inviteName, credentials.hash, credentials.salt, role, invite.tenantId, newEmployeeId, now),
      db.prepare(
        `INSERT INTO employees
         (id, tenant_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      ).bind(newEmployeeId, invite.tenantId, newEmployeeId, invite.inviteName, credentials.hash, credentials.salt, lookupHash, role, now, now),
      db.prepare(
        'UPDATE employee_invites SET employee_id = ?, requires_setup = 0, used_at = ? WHERE id = ?'
      ).bind(newEmployeeId, now, invite.id),
      db.prepare(
        `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
         VALUES (?, ?, ?, 'employee.invite_activated', 'employee', ?, ?)`
      ).bind(id(), invite.tenantId, newEmployeeId, newEmployeeId, now)
    ]);
    return createSession(db, env, {
      id: newEmployeeId, email: userEmail, name: invite.inviteName, role: role as AuthenticatedUser['role'],
      tenantId: invite.tenantId, employeeId: newEmployeeId, emailVerified: true
    });
  }

  if (action === 'login') {
    if (requiresSetup) throw new HttpError(409, 'invite_pin_setup_required');
    if (!invite.employeeId) throw new HttpError(404, 'employee_not_found');
    const employee = await db.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
              u.email_verified AS emailVerified, e.pin_hash AS pinHash, e.pin_salt AS pinSalt,
              e.failed_pin_attempts AS failedAttempts, e.pin_locked_until AS lockedUntil
       FROM employees e JOIN users u ON u.id = e.user_id
       WHERE e.tenant_id = ? AND e.id = ? AND e.active = 1 AND u.active = 1`
    ).bind(invite.tenantId, invite.employeeId).first<{
      id: string; email: string; name: string; role: AuthenticatedUser['role'];
      tenantId: string; employeeId: string; emailVerified: number;
      pinHash: string; pinSalt: string; failedAttempts: number; lockedUntil: string | null;
    }>();
    if (!employee) throw new HttpError(401, 'pin_incorrect');
    if (employee.lockedUntil && employee.lockedUntil > new Date().toISOString()) {
      throw new HttpError(429, 'pin_locked');
    }
    const candidate = await hashPassword(pin, employee.pinSalt);
    if (candidate.hash !== employee.pinHash) {
      const attempts = Number(employee.failedAttempts || 0) + 1;
      const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
      await db.prepare(
        'UPDATE employees SET failed_pin_attempts = ?, pin_locked_until = ? WHERE id = ? AND tenant_id = ?'
      ).bind(attempts, lockUntil, invite.employeeId, invite.tenantId).run();
      throw new HttpError(401, 'pin_incorrect');
    }
    await upgradeEmployeePinHash(
      db,
      invite.employeeId,
      employee.id,
      pin,
      employee.pinHash,
      employee.pinSalt
    );
    await db.prepare(
      'UPDATE employees SET failed_pin_attempts = 0, pin_locked_until = NULL WHERE id = ? AND tenant_id = ?'
    ).bind(invite.employeeId, invite.tenantId).run();
    return createSession(db, env, {
      id: employee.id, email: employee.email, name: employee.name, role: employee.role,
      tenantId: employee.tenantId, employeeId: employee.employeeId,
      emailVerified: Number(employee.emailVerified) === 1
    });
  }

  throw new HttpError(405, 'method_not_allowed');
}

async function assertTenantWritable(db: D1Database, tenantId: string): Promise<void> {
  assertWritable(await loadTenantAccess(db, tenantId));
}

async function tenantHoursContext(db: D1Database, tenantId: string): Promise<{ businessType: string | null; timeZone: string }> {
  const row = await db.prepare(
    'SELECT business_type AS businessType, timezone AS timeZone FROM tenants WHERE id = ?'
  ).bind(tenantId).first<{ businessType: string | null; timeZone: string | null }>();
  return { businessType: row?.businessType ?? null, timeZone: row?.timeZone || 'UTC' };
}

async function employeeBranchId(db: D1Database, user: AuthenticatedUser): Promise<string | null> {
  const row = await db.prepare(
    'SELECT branch_id AS branchId FROM employees WHERE tenant_id = ? AND id = ? LIMIT 1'
  ).bind(user.tenantId || '', user.employeeId || user.id).first<{ branchId: string | null }>();
  return row?.branchId ?? null;
}

function safeJson(raw: string | null | undefined): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function adminAudit(
  db: D1Database,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  details: unknown
): Promise<void> {
  await db.prepare(
    `INSERT INTO admin_audit_log (id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(id(), actorId, action, entityType, entityId, JSON.stringify(details ?? {}), new Date().toISOString()).run();
}

async function audit(
  db: D1Database,
  actorId: string,
  tenantId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  details: unknown
): Promise<void> {
  await db.prepare(
    `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id(), tenantId, actorId, action, entityType, entityId, JSON.stringify(details), new Date().toISOString()).run();
}

function boundedString(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
      throw new HttpError(400, 'invalid_field', { field });
  }
  return value.trim();
}

function positiveInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 1_000_000) {
      throw new HttpError(400, 'invalid_field', { field });
  }
  return value as number;
}

function positiveIntegerOrZero(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 1_000_000_000) {
      throw new HttpError(400, 'invalid_field', { field });
  }
  return value as number;
}

function optionalId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw new HttpError(400, 'invalid_field', { field: 'branchId' });
  }
  return value;
}

function isDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function csvCell(value: string | number | null): string {
  let text = String(value ?? '');
  if (typeof value === 'string' && startsWithFormulaCharacter(value)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** True when the value contains a control character. */
function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) < 32) return true;
  }
  return false;
}

/**
 * True when a spreadsheet would treat the value as a formula: leading spaces
 * or a zero-width no-break space followed by one of `= + - @`.
 */
function startsWithFormulaCharacter(value: string): boolean {
  let index = 0;
  while (index < value.length) {
    const code = value.charCodeAt(index);
    if (code <= 32 || code === 0xFEFF) {
      index += 1;
      continue;
    }
    return '=+-@'.includes(value[index]);
  }
  return false;
}

function changedRows(result: unknown): number {
  if (!result || typeof result !== 'object' || !('meta' in result)) return 0;
  const meta = result.meta;
  if (!meta || typeof meta !== 'object' || !('changes' in meta) || typeof meta.changes !== 'number') return 0;
  return meta.changes;
}


