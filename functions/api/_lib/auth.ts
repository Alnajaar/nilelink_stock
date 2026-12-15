import {
  AuthEnv,
  AuthenticatedUser,
  D1Database,
  HttpError,
  clearSessionCookie,
  clearLoginRateLimit,
  createSession,
  devAuthBypassEnabled,
  enforceLoginRateLimit,
  enforceSendRateLimit,
  getSession,
  hashPassword,
  hmacSha256,
  id,
  json,
  passwordHashNeedsRehash,
  randomToken,
  readJson,
  requireDatabase,
  requireSameOrigin,
  requireSuperAdminMfa,
  sha256,
  superAdminPinConfigured,
  upgradeEmployeePinHash,
  validateEmail,
  validatePassword,
  verificationHtmlHeaders,
  verifySuperAdminPin
} from './security';
import { can } from '../../../shared/permissions';
import { isSupportedCurrencyCode } from '../../../shared/currency';
import { checkPin, pinErrorCode } from '../../../shared/pinPolicy';
import { appBaseUrl, emailDeliveryConfigured, sendVerificationEmail, sendPasswordResetEmail } from './email';

interface LoginBody {
  email?: unknown;
  password?: unknown;
  pin?: unknown;
  /** Authenticator code for the one platform administrator account. */
  totp?: unknown;
}

interface RegisterBody extends LoginBody {
  name?: unknown;
  ownerName?: unknown;
  adminPhone?: unknown;
  city?: unknown;
  pin?: unknown;
  planId?: unknown;
  turnstileToken?: unknown;
  currency?: unknown;
  timezone?: unknown;
  googleCredential?: unknown;
  businessType?: unknown;
}

interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  passwordSalt: string;
  role: AuthenticatedUser['role'];
  tenantId: string | null;
  employeeId?: string | null;
  emailVerified?: number;
}

async function verifyCaptcha(request: Request, token: unknown, env: AuthEnv): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) {
    if (devAuthBypassEnabled(env)) return;
    throw new HttpError(503, 'verification_unavailable');
  }
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) {
    throw new HttpError(400, 'verification_required');
  }

  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token
  });
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form
  });
  if (!response.ok) throw new HttpError(503, 'verification_unavailable');
  const result = await response.json() as { success?: boolean; hostname?: string; action?: string };
  const expectedHost = new URL(request.url).hostname.toLowerCase();
  if (!result.success || result.hostname?.toLowerCase() !== expectedHost || result.action !== 'register') {
    throw new HttpError(400, 'invalid_verification');
  }
}

async function authenticate(db: D1Database, email: string, password: string): Promise<StoredUser | null> {
  const row = await db.prepare(
    `SELECT id, email, name, password_hash AS passwordHash, password_salt AS passwordSalt,
            role, tenant_id AS tenantId, employee_id AS employeeId, email_verified AS emailVerified
     FROM users WHERE email = ? COLLATE NOCASE AND active = 1`
  ).bind(email).first<StoredUser>();

  const candidate = await hashPassword(
    password,
    row?.passwordSalt || 'pbkdf2-sha256$600000$nilelink-invalid-account-salt'
  );
  if (!row || candidate.hash !== row.passwordHash) return null;
  if (passwordHashNeedsRehash(row.passwordSalt)) {
    const upgraded = await hashPassword(password);
    await db.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ? AND password_hash = ? AND password_salt = ?'
    ).bind(upgraded.hash, upgraded.salt, row.id, row.passwordHash, row.passwordSalt).run();
    row.passwordHash = upgraded.hash;
    row.passwordSalt = upgraded.salt;
  }
  return row;
}

function asSessionUser(row: StoredUser): AuthenticatedUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    tenantId: row.tenantId,
    employeeId: row.employeeId,
    emailVerified: Number(row.emailVerified) === 1
  };
}

export async function handleAuthRequest(request: Request, env: AuthEnv): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/me/preferences') {
    const db = requireDatabase(env);
    const user = await getSession(request, env);
    if (!user) return json({ authenticated: false }, 401);

    if (request.method === 'GET') {
      const row = await db.prepare(
        'SELECT language, numerals, calendar FROM users_cashier_role_base WHERE id = ?'
      ).bind(user.id).first<{ language?: string; numerals?: string; calendar?: string }>();
      return json({
        preferences: {
          language: row?.language === 'ar' ? 'ar' : 'en',
          numerals: row?.numerals === 'arab' ? 'arab' : 'latn',
          calendar: row?.calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
        }
      });
    }

    if (request.method === 'PUT') {
      requireSameOrigin(request);
      const body = await readJson<{ language?: unknown; numerals?: unknown; calendar?: unknown }>(request);
      const preferences = {
        language: body.language === 'ar' ? 'ar' : 'en',
        numerals: body.numerals === 'arab' ? 'arab' : 'latn',
        calendar: body.calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
      };
      await db.prepare(
        'UPDATE users_cashier_role_base SET language = ?, numerals = ?, calendar = ? WHERE id = ?'
      ).bind(preferences.language, preferences.numerals, preferences.calendar, user.id).run();
      return json({ preferences });
    }

    throw new HttpError(405, 'method_not_allowed');
  }

  if (!pathname.startsWith('/api/auth/')) return null;

  if (request.method === 'GET' && pathname === '/api/auth/config') {
    return json({
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
      emailVerificationEnabled: emailDeliveryConfigured(env),
      googleClientId: env.GOOGLE_CLIENT_ID || null
    });
  }

  if (request.method === 'GET' && pathname === '/api/auth/me') {
    const user = await getSession(request, env);
    return user ? json({ authenticated: true, user }) : json({ authenticated: false }, 401);
  }

  if (request.method === 'GET' && pathname === '/api/auth/verify-email') {
    const db = requireDatabase(env);
    const token = new URL(request.url).searchParams.get('token');
    // Never consume the token on GET: mail gateways and link previews prefetch
    // URLs, which previously burned the link before the human clicked it.
    const result = await peekVerificationToken(db, token);
    if (result !== 'ok') return verificationPage(result);
    return verificationConfirmPage(token as string);
  }

  requireSameOrigin(request);
  const db = requireDatabase(env);

  if (request.method === 'POST' && pathname === '/api/auth/verify-email') {
    const contentType = request.headers.get('content-type') || '';
    const token = contentType.includes('application/json')
      ? (await readJson<{ token?: unknown }>(request)).token
      : contentType.includes('application/x-www-form-urlencoded')
        ? (await request.formData()).get('token')
        : new URL(request.url).searchParams.get('token');
    const result = await consumeVerificationToken(db, token);
    return verificationPage(result);
  }

  if (request.method === 'POST' && pathname === '/api/auth/resend-verification') {
    const user = await getSession(request, env);
    if (!user) throw new HttpError(401, 'authentication_required');
    if (user.role === 'platform_admin') throw new HttpError(400, 'verification_not_required');
    // Only the business owner can manage account email verification. Managers,
    // team leads and employees are rejected here even if they somehow hold a
    // session, so verification state never leaks down the hierarchy.
    if (!can(user.role, 'account.verify')) {
      throw new HttpError(403, 'owner_only_verification');
    }
    if (user.emailVerified) return json({ success: true, alreadyVerified: true });
    if (!emailDeliveryConfigured(env)) {
      // Only a local dev/E2E server may skip a mail provider. Production must
      // keep the account unverified rather than silently declaring it verified.
      if (!devAuthBypassEnabled(env)) throw new HttpError(503, 'email_verification_unavailable');
      await db.prepare('UPDATE users SET email_verified = 1, verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?').bind(user.id).run();
      return json({ success: true, alreadyVerified: true });
    }
    await enforceLoginRateLimit(
      db,
      `resend-verification:${request.headers.get('CF-Connecting-IP') || 'unknown'}:${user.id}`
    );
    await enforceSendRateLimit(db, `account-verification:${user.id}`, 3, 3600);
    await enforceSendRateLimit(db, `account-verification-daily:${user.id}`, 10, 86400);
    const token = randomToken();
    const tokenHash = await sha256(token);
    const now = new Date();
    await db.prepare(
      `UPDATE users SET verification_token_hash = ?, verification_expires_at = ?, verification_sent_at = ?
       WHERE id = ?`
    ).bind(
      tokenHash,
      new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      now.toISOString(),
      user.id
    ).run();
    const tenant = user.tenantId
      ? await db.prepare('SELECT name, default_language AS defaultLanguage FROM tenants WHERE id = ?')
        .bind(user.tenantId).first<{ name: string; defaultLanguage: string | null }>()
      : null;
    const link = `${appBaseUrl(env, request)}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
    const delivery = await sendVerificationEmail(env, {
      to: user.email,
      name: user.name,
      link,
      businessName: tenant?.name || 'your business',
      language: tenant?.defaultLanguage || undefined
    });
    if (!delivery.sent) throw new HttpError(502, 'email_send_failed');
    return json({ success: true, sent: true });
  }

  if (request.method === 'POST' && pathname === '/api/auth/change-password') {
    const user = await getSession(request, env);
    if (!user) throw new HttpError(401, 'authentication_required');
    const body = await readJson<LoginBody & { newPassword?: unknown }>(request);
    const changeSubject = `password-change:${request.headers.get('CF-Connecting-IP') || 'unknown'}:${user.id}`;
    await enforceLoginRateLimit(db, changeSubject);
    const currentPassword = validatePasswordForLogin(body.password);
    const newPassword = validatePassword(body.newPassword);
    if (currentPassword === newPassword) throw new HttpError(400, 'new_password_reused');
    if (user.role === 'platform_admin') {
      if (!verifySuperAdminPin(env, body.pin)) throw new HttpError(401, 'super_admin_pin_invalid');
      await requireSuperAdminMfa(env, body.totp);
    }
    const existing = await authenticate(db, user.email, currentPassword);
    if (!existing || existing.id !== user.id) throw new HttpError(401, 'current_password_incorrect');
    const credentials = await hashPassword(newPassword);
    await db.batch([
      db.prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?
         WHERE id = ? AND password_hash = ? AND password_salt = ?`
      ).bind(credentials.hash, credentials.salt, user.id, existing.passwordHash, existing.passwordSalt),
      db.prepare(
        `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
         SELECT ?, NULL, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ? AND password_salt = ?)`
      ).bind(
        id(), user.id, 'auth.password_changed', 'user', user.id, '{}', new Date().toISOString(),
        user.id, credentials.hash, credentials.salt
      )
    ]);
    const authenticated = await authenticate(db, user.email, newPassword);
    if (!authenticated || authenticated.id !== user.id) {
      throw new HttpError(409, 'password_change_failed');
    }
    await clearLoginRateLimit(db, changeSubject);
    return createSession(db, env, asSessionUser(authenticated));
  }

  if (request.method === 'POST' && pathname === '/api/auth/forgot-password') {
    const body = await readJson<{ email?: unknown }>(request);
    const email = validateEmail(body.email);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    await enforceLoginRateLimit(db, `forgot:${ip}:${email}`);
    try {
      await enforceSendRateLimit(db, `password-reset:${email}`, 3, 3600);
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) {
        // Still return success to not reveal account existence
        return json({ success: true });
      }
      throw error;
    }

    const user = await db.prepare(
      `SELECT id, email, name, tenant_id AS tenantId FROM users WHERE email = ? COLLATE NOCASE AND active = 1`
    ).bind(email).first<{ id: string; email: string; name: string; tenantId: string | null }>();

    // Always return success regardless of whether user exists (prevent enumeration)
    if (!user) {
      return json({ success: true });
    }

    const token = randomToken();
    const tokenHash = await sha256(token);
    const now = new Date();
    const expires = new Date(now.getTime() + 60 * 60 * 1000).toISOString(); // 1 hour

    await db.batch([
      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(user.id),
      db.prepare(
        'INSERT INTO password_reset_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
      ).bind(tokenHash, user.id, now.toISOString(), expires)
    ]);

    const tenant = user.tenantId
      ? await db.prepare('SELECT name FROM tenants WHERE id = ?').bind(user.tenantId).first<{ name: string }>()
      : null;
    const link = `${appBaseUrl(env, request)}/?reset-token=${encodeURIComponent(token)}`;

    const delivery = emailDeliveryConfigured(env)
      ? await sendPasswordResetEmail(env, {
        to: user.email,
        name: user.name,
        link,
        businessName: tenant?.name
      })
      : { sent: false };
    if (!delivery.sent) {
      await db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(user.id).run();
    }

    return json({ success: true });
  }

  if (request.method === 'POST' && pathname === '/api/auth/reset-password') {
    const body = await readJson<{ token?: unknown; newPassword?: unknown }>(request);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    try {
      await enforceLoginRateLimit(db, `reset:${ip}`);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error('Password reset rate-limit failed', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      return json({ error: 'reset_rate_failed' }, 500);
    }

    if (typeof body.token !== 'string' || body.token.length < 16 || body.token.length > 256) {
      throw new HttpError(400, 'This reset link is invalid or has expired.');
    }
    let tokenHash: string;
    try {
      tokenHash = await sha256(body.token);
    } catch (error) {
      console.error('Password reset token hashing failed', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      return json({ error: 'reset_hash_failed' }, 500);
    }

    let resetRow: { userId: string; expiresAt: string } | null;
    try {
      resetRow = await db.prepare(
        `SELECT user_id AS userId, expires_at AS expiresAt FROM password_reset_tokens WHERE token_hash = ?`
      ).bind(tokenHash).first<{ userId: string; expiresAt: string }>();
    } catch (error) {
      console.error('Password reset token lookup failed', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      return json({ error: 'reset_lookup_failed' }, 500);
    }

    if (!resetRow) throw new HttpError(400, 'This reset link is invalid or has expired.');
    if (resetRow.expiresAt < new Date().toISOString()) {
      await db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').bind(tokenHash).run();
      throw new HttpError(400, 'This reset link has expired. Please request a new one.');
    }

    const newPassword = validatePassword(body.newPassword);
    const credentials = await hashPassword(newPassword);
    const now = new Date().toISOString();

    await db.batch([
      db.prepare(
        'UPDATE users_cashier_role_base SET password_hash = ?, password_salt = ? WHERE id = ?'
      ).bind(credentials.hash, credentials.salt, resetRow.userId),
      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(resetRow.userId),
      db.prepare(
        `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
         SELECT ?, u.tenant_id, ?, 'auth.password_reset', 'user', ?, ?
         FROM users u WHERE u.id = ?`
      ).bind(id(), resetRow.userId, resetRow.userId, now, resetRow.userId)
    ]);

    return json({ success: true });
  }

  if (request.method === 'POST' && pathname === '/api/auth/google') {
    const body = await readJson<{ credential?: unknown }>(request);
    if (typeof body.credential !== 'string' || body.credential.length < 100) {
      throw new HttpError(400, 'A valid Google credential is required.');
    }
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    await enforceLoginRateLimit(db, `google:${ip}`);

    const { verifyGoogleIdToken } = await import('./google');
    const googlePayload = await verifyGoogleIdToken(body.credential, env);

    // 1. Look up by google_id
    const byGoogleId = await db.prepare(
      `SELECT id, email, name, password_hash AS passwordHash, password_salt AS passwordSalt,
              role, tenant_id AS tenantId, employee_id AS employeeId, email_verified AS emailVerified
       FROM users WHERE google_id = ? AND active = 1`
    ).bind(googlePayload.sub).first<StoredUser>();

    if (byGoogleId) {
      return createSession(db, env, asSessionUser(byGoogleId));
    }

    // 2. Look up by email — link Google account on first sign-in
    const byEmail = await db.prepare(
      `SELECT id, email, name, password_hash AS passwordHash, password_salt AS passwordSalt,
              role, tenant_id AS tenantId, employee_id AS employeeId, email_verified AS emailVerified
       FROM users WHERE email = ? COLLATE NOCASE AND active = 1`
    ).bind(googlePayload.email).first<StoredUser>();

    if (byEmail) {
      // Link Google account and mark email as verified (Google already verified it)
      await db.prepare(
        'UPDATE users SET google_id = ?, email_verified = 1 WHERE id = ?'
      ).bind(googlePayload.sub, byEmail.id).run();
      return createSession(db, env, { ...asSessionUser(byEmail), emailVerified: true });
    }

    // 3. No account found — tell frontend to redirect to registration
    return json({
      success: false,
      needsRegistration: true,
      email: googlePayload.email,
      name: googlePayload.name
    });
  }

  if (request.method === 'POST' && pathname === '/api/auth/setup') {
    const body = await readJson<LoginBody & { token?: unknown }>(request);
    const configuredEmail = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const configuredToken = env.BOOTSTRAP_ADMIN_TOKEN;
    if (!configuredEmail || !configuredToken || configuredToken.length < 32 ||
        !superAdminPinConfigured(env)) {
      throw new HttpError(503, 'super_admin_bootstrap_missing');
    }

    const email = validateEmail(body.email);
    await enforceLoginRateLimit(db, `setup:${request.headers.get('CF-Connecting-IP') || 'unknown'}:${email}`);
    const password = validatePassword(body.password);
    if (
      email !== configuredEmail ||
      typeof body.token !== 'string' ||
      !constantTimeToken(body.token, configuredToken)
    ) {
      throw new HttpError(403, 'bootstrap_credentials_invalid');
    }
    if (!verifySuperAdminPin(env, body.pin)) {
      throw new HttpError(401, 'super_admin_pin_invalid');
    }
    await requireSuperAdminMfa(env, body.totp);

    const existing = await db.prepare('SELECT id FROM users WHERE role = ? LIMIT 1')
      .bind('platform_admin').first<{ id: string }>();
    if (existing) throw new HttpError(409, 'super_admin_setup_done');

    const credentials = await hashPassword(password);
    const userId = id();
    await db.prepare(
      `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at, email_verified)
       SELECT ?, ?, 'Platform Super Admin', ?, ?, 'platform_admin', NULL, 1, ?, 1
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'platform_admin')`
    ).bind(userId, email, credentials.hash, credentials.salt, new Date().toISOString()).run();

    const created = await authenticate(db, email, password);
    if (!created || created.id !== userId) throw new HttpError(409, 'super_admin_setup_done');
    return createSession(db, env, asSessionUser(created));
  }

  if (request.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJson<LoginBody>(request);
    const email = validateEmail(body.email);
    const password = validatePasswordForLogin(body.password);
    const subject = `${request.headers.get('CF-Connecting-IP') || 'unknown'}:${email}`;
    await enforceLoginRateLimit(db, subject);

    const user = await authenticate(db, email, password);
    if (!user) throw new HttpError(401, 'invalid_login_credentials');
    if (user.role === 'platform_admin') {
      if (!verifySuperAdminPin(env, body.pin)) throw new HttpError(401, 'super_admin_pin_invalid');
      await requireSuperAdminMfa(env, body.totp);
    }
    // Successful logins must not consume the failure budget.
    await clearLoginRateLimit(db, subject);
    return createSession(db, env, asSessionUser(user));
  }

  if (request.method === 'POST' && pathname === '/api/auth/pin') {
    const body = await readJson<{ tenantId?: unknown; pin?: unknown }>(request);
    if (typeof body.tenantId !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(body.tenantId)) {
      throw new HttpError(400, 'tenant_required');
    }
    if (typeof body.pin !== 'string' || !/^\d{6,8}$/.test(body.pin)) {
      throw new HttpError(400, 'invalid_pin_format');
    }
    if (!env.EMPLOYEE_PIN_PEPPER || env.EMPLOYEE_PIN_PEPPER.length < 32) {
      throw new HttpError(503, 'employee_login_unavailable');
    }
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    // Two independent budgets: per device+tenant and per tenant. The tenant
    // budget is the account lockout for a shared terminal, where a wrong PIN
    // cannot be attributed to a specific employee row.
    const deviceSubject = `${ip}:${body.tenantId}`;
    const tenantSubject = `pin-tenant:${body.tenantId}`;
    await enforceLoginRateLimit(db, deviceSubject, 5);
    await enforceLoginRateLimit(db, tenantSubject, 5);
    const lookupHash = await hmacSha256(env.EMPLOYEE_PIN_PEPPER, `${body.tenantId}:${body.pin}`);
    const employee = await db.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
              u.employee_id AS employeeId, u.email_verified AS emailVerified,
              e.id AS employeeRowId, e.pin_hash AS pinHash, e.pin_salt AS pinSalt,
              e.failed_pin_attempts AS failedAttempts, e.pin_locked_until AS lockedUntil
       FROM employees e JOIN users u ON u.id = e.user_id
       WHERE e.tenant_id = ? AND e.pin_lookup_hash = ? AND e.active = 1 AND u.active = 1`
    ).bind(body.tenantId, lookupHash)
      .first<StoredUser & {
        employeeId: string; employeeRowId: string; pinHash: string; pinSalt: string;
        failedAttempts: number | null; lockedUntil: string | null;
      }>();
    if (!employee) throw new HttpError(401, 'pin_incorrect');
    if (employee.lockedUntil && employee.lockedUntil > new Date().toISOString()) {
      throw new HttpError(429, 'pin_locked');
    }
    const candidate = await hashPassword(body.pin, employee.pinSalt);
    if (candidate.hash !== employee.pinHash) {
      const attempts = Number(employee.failedAttempts || 0) + 1;
      const lockedUntil = attempts >= 5
        ? new Date(Date.now() + 15 * 60_000).toISOString()
        : null;
      await db.prepare(
        'UPDATE employees SET failed_pin_attempts = ?, pin_locked_until = ? WHERE id = ?'
      ).bind(attempts, lockedUntil, employee.employeeRowId).run();
      throw new HttpError(401, 'pin_incorrect');
    }
    await upgradeEmployeePinHash(
      db,
      employee.employeeRowId,
      employee.id,
      body.pin,
      employee.pinHash,
      employee.pinSalt
    );
    await clearLoginRateLimit(db, deviceSubject);
    await clearLoginRateLimit(db, tenantSubject);
    // A valid PIN never writes: failed-attempt state is only persisted after a
    // wrong PIN, and the dashboard cookie is stateless.
    return createSession(db, env, {
      ...asSessionUser(employee),
      employeeId: employee.employeeId
    });
  }

  if (request.method === 'POST' && pathname === '/api/auth/register') {
    const body = await readJson<RegisterBody>(request);
    await enforceLoginRateLimit(db, `register:${request.headers.get('CF-Connecting-IP') || 'unknown'}`);
    await verifyCaptcha(request, body.turnstileToken, env);
    const email = validateEmail(body.email);
    const password = validatePassword(body.password);
    const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : '';
    if (ownerName.length < 2 || ownerName.length > 120) {
      throw new HttpError(400, 'owner_name_invalid');
    }
    // The first owner's PIN is the till's only secret: policy applies here.
    const ownerPin = checkPin(body.pin);
    if (!ownerPin.valid) throw new HttpError(400, pinErrorCode(ownerPin.problem));
    if (!env.EMPLOYEE_PIN_PEPPER || env.EMPLOYEE_PIN_PEPPER.length < 32) {
      throw new HttpError(503, 'terminal_access_unavailable');
    }
    if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 120) {
      throw new HttpError(400, 'business_name_invalid');
    }
    const adminPhone = optionalProfileValue(body.adminPhone, 'phone', 40);
    const city = optionalProfileValue(body.city, 'city', 120);
    const VALID_BUSINESS_TYPES = ['coffee_shop', 'restaurant', 'supermarket'];
    const businessType = typeof body.businessType === 'string' && VALID_BUSINESS_TYPES.includes(body.businessType)
      ? body.businessType
      : 'coffee_shop';
    if (typeof body.planId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(body.planId)) {
      throw new HttpError(400, 'plan_required');
    }
    const name = body.name.trim();
    const plan = await db.prepare(
      'SELECT id, name, max_branches AS maxBranches FROM plans WHERE id = ? AND published = 1'
    ).bind(body.planId).first<{ id: string; name: string; maxBranches: number }>();
    if (!plan) throw new HttpError(400, 'plan_unavailable');

    const userId = id();
    const tenantId = id();
    const employeeId = id();
    const organizationId = id();
    const now = new Date();
    const expiry = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const ownerPinValue = String(body.pin);
    const credentials = await hashPassword(password);
    const pinCredentials = await hashPassword(ownerPinValue);
    const pinLookupHash = await hmacSha256(env.EMPLOYEE_PIN_PEPPER, `${tenantId}:${ownerPinValue}`);
    let googleId: string | null = null;
    if (body.googleCredential !== undefined) {
      if (typeof body.googleCredential !== 'string' || body.googleCredential.length > 8192) {
        throw new HttpError(400, 'google_credential_invalid');
      }
      const { verifyGoogleIdToken } = await import('./google');
      const googlePayload = await verifyGoogleIdToken(body.googleCredential, env);
      if (googlePayload.email.toLowerCase() !== email) {
        throw new HttpError(400, 'google_email_mismatch');
      }
      googleId = googlePayload.sub;
    }
    // Only a Google credential verified by this server can skip email
    // verification. A client-supplied Google subject is never proof of identity.
    const mailConfigured = emailDeliveryConfigured(env);
    const verificationRequired = !googleId && (mailConfigured || !devAuthBypassEnabled(env));
    if (verificationRequired && !mailConfigured) {
      throw new HttpError(503, 'email_verification_unavailable');
    }
    const verificationToken = verificationRequired ? randomToken() : null;
    const verificationHash = verificationToken ? await sha256(verificationToken) : null;
    const verificationExpires = verificationToken
      ? new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()
      : null;
    // Deliver before writing any rows: a provider rejection must never leave an
    // activated tenant, a usable token or a session behind. The owner can retry.
    if (verificationRequired && verificationToken) {
      const link = `${appBaseUrl(env, request)}/api/auth/verify-email?token=${encodeURIComponent(verificationToken)}`;
      const delivery = await sendVerificationEmail(env, {
        to: email,
        name: ownerName,
        link,
        businessName: name
      });
      if (!delivery.sent) {
        console.error('Verification email could not be delivered; keeping the account unverified.', {
          error: delivery.error
        });
        throw new HttpError(502, 'verification_email_failed');
      }
    }
    try {
      await db.batch([
        db.prepare(
          `INSERT INTO tenants
           (id, name, admin_email, admin_phone, city, plan_id, status, currency, timezone, created_at, paid_until, organization_id, is_multi_branch, trial_start, trial_end, business_type)
           VALUES (?, ?, ?, ?, ?, ?, 'TRIAL', ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        ).bind(
          tenantId, name, email, adminPhone, city, plan.id, validCurrency(body.currency), validTimezone(body.timezone),
          now.toISOString(), expiry, organizationId, now.toISOString(), expiry, businessType
        ),
        db.prepare(
          `INSERT INTO users
           (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at,
            email_verified, verification_token_hash, verification_expires_at, verification_sent_at, google_id)
           VALUES (?, ?, ?, ?, ?, 'owner', ?, 1, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          userId, email, ownerName, credentials.hash, credentials.salt, tenantId, employeeId, now.toISOString(),
          verificationRequired ? 0 : 1, verificationHash, verificationExpires,
          verificationToken ? now.toISOString() : null, googleId
        ),
        db.prepare(
          `INSERT INTO employees
           (id, tenant_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', 1, ?, ?)`
        ).bind(
          employeeId, tenantId, userId, ownerName, pinCredentials.hash, pinCredentials.salt,
          pinLookupHash, now.toISOString(), now.toISOString()
        ),
        db.prepare(
          `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, created_at)
           VALUES (?, ?, ?, 'tenant.registered', 'tenant', ?, ?)`
        ).bind(id(), tenantId, userId, tenantId, now.toISOString())
      ]);
    } catch (error) {
      const duplicate = await db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
        .bind(email).first<{ id: string }>();
      if (duplicate) throw new HttpError(409, 'email_already_registered');
      throw error;
    }

    const tenant = {
      id: tenantId,
      name,
      adminEmail: email,
      adminPhone: adminPhone || undefined,
      city: city || undefined,
      plan: plan.name,
      planId: plan.id,
      accessCode: '',
      paidUntil: expiry,
      status: 'TRIAL',
      currency: validCurrency(body.currency),
      created: now.toISOString().slice(0, 10),
      organizationId,
      isMultiBranch: false,
      businessType
    };

    if (verificationRequired) {
      return json({ success: true, requiresVerification: true, email, tenant });
    }

    const session = await createSession(db, env, {
      id: userId,
      email,
      name: ownerName,
      role: 'owner',
      tenantId,
      employeeId,
      emailVerified: true
    });
    const sessionData = await session.json() as Record<string, unknown>;
    return json({ ...sessionData as Record<string, unknown>, tenant, requiresVerification: false }, 200, {
      'Set-Cookie': session.headers.get('Set-Cookie') || ''
    });
  }

  if (request.method === 'POST' && pathname === '/api/auth/logout') {
    // Stateless sessions are revoked client-side by clearing the signed cookie.
    return json({ success: true }, 200, { 'Set-Cookie': clearSessionCookie() });
  }

  return json({ error: 'not_found' }, 404);
}

async function consumeVerificationToken(db: D1Database, token: unknown): Promise<'ok' | 'invalid' | 'expired'> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return 'invalid';
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    'SELECT id, verification_expires_at AS expiresAt FROM users WHERE verification_token_hash = ?'
  ).bind(tokenHash).first<{ id: string; expiresAt: string | null }>();
  if (!row) return 'invalid';
  if (!row.expiresAt || row.expiresAt < new Date().toISOString()) {
    await db.prepare(
      'UPDATE users SET verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?'
    ).bind(row.id).run();
    return 'expired';
  }
  await db.prepare(
    'UPDATE users SET email_verified = 1, verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?'
  ).bind(row.id).run();
  return 'ok';
}

async function peekVerificationToken(db: D1Database, token: unknown): Promise<'ok' | 'invalid' | 'expired'> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return 'invalid';
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    'SELECT verification_expires_at AS expiresAt FROM users WHERE verification_token_hash = ?'
  ).bind(tokenHash).first<{ expiresAt: string | null }>();
  if (!row) return 'invalid';
  if (!row.expiresAt || row.expiresAt < new Date().toISOString()) return 'expired';
  return 'ok';
}

function verificationConfirmPage(token: string): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirm your email · NileLink Stock</title>
<style>
  body{margin:0;background:#0f172a;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}
  .wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}
  .brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}
  .dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:#f59e0b22;border:1px solid #f59e0b66}
  h1{font-size:20px;margin:0 0 8px;color:#f59e0b}
  p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}
  .ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}
  button{background:#f59e0b;color:#0f172a;font-weight:700;border:0;border-radius:12px;padding:14px 26px;font-size:15px;cursor:pointer;min-height:48px}
  a{display:inline-block;background:#1e293b;color:#e2e8f0;font-weight:600;text-decoration:none;padding:14px 22px;border-radius:12px;font-size:14px;border:1px solid #334155;min-height:48px;line-height:18px}
</style></head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="brand">NileLink Stock</div>
      <div class="dot"></div>
      <h1>Confirm your email</h1>
      <p>Press the button to confirm your email address and activate your account.</p>
      <p class="ar">اضغط الزر لتأكيد بريدك الإلكتروني وتنشيط حسابك.</p>
      <form method="post" action="/api/auth/verify-email" style="margin-top:20px">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <button type="submit">Confirm my email</button>
      </form>
      <p style="margin-top:16px"><a href="/">Open NileLink Stock</a></p>
    </div>
  </div>
</body></html>`;
  return new Response(html, {
    status: 200,
    headers: verificationHtmlHeaders()
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function verificationPage(status: 'ok' | 'invalid' | 'expired'): Response {
  const content: Record<typeof status, { title: string; message: string; arabic: string; accent: string }> = {
    ok: {
      title: 'Email verified',
      message: 'Your email address has been confirmed and your 14-day trial is active. You can close this tab and sign in.',
      arabic: 'تم تأكيد بريدك الإلكتروني، وأصبحت فترتك التجريبية المجانية البالغة 14 يومًا نشطة. يمكنك إغلاق هذه الصفحة وتسجيل الدخول.',
      accent: '#10b981'
    },
    expired: {
      title: 'Link expired',
      message: 'This verification link has expired. Return to NileLink Stock and request a new verification email.',
      arabic: 'انتهت صلاحية رابط التأكيد. عد إلى NileLink Stock واطلب رسالة تأكيد جديدة.',
      accent: '#f59e0b'
    },
    invalid: {
      title: 'Invalid link',
      message: 'This verification link is not valid. It may have already been used.',
      arabic: 'رابط التأكيد غير صالح. ربما تم استخدامه من قبل.',
      accent: '#ef4444'
    }
  };
  const view = content[status];
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${view.title} · NileLink Stock</title></head>
<body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0">
  <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">
    <div style="max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center">
      <div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px">NileLink Stock</div>
      <div style="width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:${view.accent}22;border:1px solid ${view.accent}66"></div>
      <h1 style="font-size:20px;margin:0 0 8px;color:${view.accent}">${view.title}</h1>
      <p style="font-size:14px;line-height:1.6;color:#94a3b8;margin:0">${view.message}</p>
      <p dir="rtl" lang="ar" style="font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin:14px 0 0">${view.arabic}</p>
    </div>
  </div>
</body></html>`;
  return new Response(html, {
    status: status === 'ok' ? 200 : 400,
    headers: verificationHtmlHeaders()
  });
}

function getCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=') || null;
  }
  return null;
}

function constantTimeToken(value: string, expected: string): boolean {
  let difference = value.length ^ expected.length;
  const length = Math.max(value.length, expected.length);
  for (let i = 0; i < length; i++) difference |= (value.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return difference === 0;
}

function validatePasswordForLogin(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256) {
    throw new HttpError(400, 'password_required');
  }
  return value;
}

function validCurrency(value: unknown): string {
  if (value === undefined) return 'USD';
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_currency');
  const code = value.trim().toUpperCase();
  if (!isSupportedCurrencyCode(code)) throw new HttpError(400, 'invalid_currency');
  return code;
}

function validTimezone(value: unknown): string {
  if (value === undefined) return 'UTC';
  if (typeof value !== 'string' || value.length > 64) throw new HttpError(400, 'invalid_timezone');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
  } catch {
    throw new HttpError(400, 'invalid_timezone');
  }
  return value;
}

function optionalProfileValue(value: unknown, field: string, maxLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  const normalized = value.trim();
  return normalized || null;
}
