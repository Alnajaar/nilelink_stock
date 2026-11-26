export interface D1Result<T> {
  results: T[];
  success: boolean;
}

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
}

export interface AuthEnv {
  DB?: D1Database;
  /** Local dev/E2E only. Never set this in preview or production. */
  ALLOW_INSECURE_AUTH?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_TOKEN?: string;
  BOOTSTRAP_ADMIN_TOTP_SECRET?: string;
  SUPER_ADMIN_PIN?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  SESSION_TTL_HOURS?: string;
  EMPLOYEE_PIN_PEPPER?: string;
  EMAIL_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  APP_BASE_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  LICENSE_SIGNING_SECRET?: string;
  POS_SESSION_SECRET?: string;
  SUPPORT_EMAIL?: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'platform_admin' | 'owner' | 'admin' | 'manager' | 'teamlead' | 'staff';
  tenantId: string | null;
  employeeId?: string | null;
  emailVerified?: boolean;
}

/** Interpolation values sent next to an error code. */
export interface ErrorValues {
  [key: string]: string | number | boolean | null | undefined;
}

/**
 * A failure the API can describe with a stable code.
 *
 * The server never sends English prose: it sends a code such as
 * `tenant_not_found` plus the values needed to render it, and the client
 * translates that code into the reader's language.
 */
export class HttpError extends Error {
  readonly values?: ErrorValues;

  constructor(public readonly status: number, public readonly code: string, values?: ErrorValues) {
    super(code);
    this.name = 'HttpError';
    this.values = values;
  }
}

/** Error codes are lower snake_case tokens. */
const ERROR_CODE_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Legacy prose that still reaches this module from files that have not been
 * migrated yet. It is translated into a code so no English sentence ever
 * reaches the client.
 */
const LEGACY_ERROR_CODES: Record<string, string> = {
  'A valid email address is required.': 'invalid_email'
};

/** Normalises any failure into a code the client can translate. */
export function normalizeErrorCode(code: string): string {
  if (ERROR_CODE_PATTERN.test(code)) return code;
  return LEGACY_ERROR_CODES[code] ?? 'request_failed';
}

const encoder = new TextEncoder();
const PBKDF2_ITERATIONS = 100_000;
const MAX_BODY_BYTES = 32_768;

const HSTS = 'max-age=31536000; includeSubDomains; preload';
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' https://challenges.cloudflare.com https://accounts.google.com; frame-src https://challenges.cloudflare.com https://accounts.google.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";

/** Security headers shared by API JSON and the server-rendered verification pages. */
export function verificationHtmlHeaders(): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Strict-Transport-Security': HSTS,
    'Content-Security-Policy': CONTENT_SECURITY_POLICY
  };
}

export function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Strict-Transport-Security', HSTS);
  headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  return new Response(JSON.stringify(data), { status, headers });
}

/**
 * Dev and E2E servers deliberately run without Turnstile, mail delivery or MFA
 * secrets. Production must never set this, so every auth control fails closed
 * unless the flag is explicitly enabled by a local process.
 */
export function devAuthBypassEnabled(env: AuthEnv): boolean {
  return env.ALLOW_INSECURE_AUTH === '1';
}

export function requireDatabase(env: AuthEnv): D1Database {
  if (!env.DB) throw new HttpError(503, 'database_not_configured');
  return env.DB;
}

export async function readJson<T>(request: Request, maxBytes = MAX_BODY_BYTES): Promise<T> {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBytes) throw new HttpError(413, 'body_too_large');
  const text = await request.text();
  if (encoder.encode(text).byteLength > maxBytes) throw new HttpError(413, 'body_too_large');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin || new URL(origin).origin !== new URL(request.url).origin) {
    throw new HttpError(403, 'cors_not_allowed');
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw new HttpError(403, 'cross_site_not_allowed');
  }
}

export function validateEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254) throw new HttpError(400, 'email_required');
  const email = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'email_required');
  return email;
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 14 || value.length > 256) {
    throw new HttpError(400, 'password_too_short');
  }
  return value;
}

export async function hashPassword(password: string, salt = randomToken(16)): Promise<{ hash: string; salt: string }> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return { hash: toHex(new Uint8Array(bits)), salt };
}

export function randomToken(bytes = 32): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...values)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

export async function hmacSha256(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return toHex(new Uint8Array(signature));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) mismatch |= (a[i % Math.max(a.length, 1)] || 0) ^ (b[i % Math.max(b.length, 1)] || 0);
  return mismatch === 0;
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=') || null;
  }
  return null;
}

export function sessionCookie(token: string, maxAge: number): string {
  return `nl_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearSessionCookie(): string {
  return 'nl_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';
}

export async function createSession(db: D1Database, env: AuthEnv, user: AuthenticatedUser): Promise<Response> {
  const token = randomToken();
  const hours = Math.max(1, Math.min(24, Number(env.SESSION_TTL_HOURS) || 8));
  const now = new Date();
  const expires = new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString();
  await db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).bind(await sha256(token), user.id, now.toISOString(), expires).run();
  return json({ success: true, user }, 200, { 'Set-Cookie': sessionCookie(token, hours * 60 * 60) });
}

export async function getSession(request: Request, env: AuthEnv): Promise<AuthenticatedUser | null> {
  const token = cookieValue(request, 'nl_session');
  if (!token) return null;
  const db = requireDatabase(env);
  const row = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
            u.email_verified AS emailVerified
     FROM sessions s JOIN users u ON u.id = s.user_id
     LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
       AND (u.tenant_id IS NULL OR t.status != 'SUSPENDED')`
  ).bind(await sha256(token), new Date().toISOString()).first<AuthenticatedUser & { emailVerified?: number }>();
  if (!row) return null;
  // Billing-expired tenants keep a valid session so they can access read-only data and
  // exports; mutating endpoints enforce writability via entitlements. Suspended tenants
  // are administratively banned and are rejected above.
  return { ...row, emailVerified: Number(row.emailVerified) === 1 };
}

/** The configured PIN must match the same 6–8 digit format the verifier accepts. */
export function superAdminPinConfigured(env: AuthEnv): boolean {
  return typeof env.SUPER_ADMIN_PIN === 'string' && /^\d{6,8}$/.test(env.SUPER_ADMIN_PIN);
}

export function verifySuperAdminPin(env: AuthEnv, candidate: unknown): boolean {
  if (!superAdminPinConfigured(env)) {
    throw new HttpError(503, 'super_admin_not_configured');
  }
  if (typeof candidate !== 'string' || !/^\d{6,8}$/.test(candidate)) return false;
  return constantTimeEqual(candidate, env.SUPER_ADMIN_PIN as string);
}

/** Password and PIN are two knowledge factors; the TOTP code is the second factor. */
export async function requireSuperAdminMfa(env: AuthEnv, candidate: unknown): Promise<void> {
  if (devAuthBypassEnabled(env)) return;
  if (!env.BOOTSTRAP_ADMIN_TOTP_SECRET) {
    throw new HttpError(503, 'super_admin_mfa_not_configured');
  }
  if (typeof candidate !== 'string' || !(await verifyTotp(env.BOOTSTRAP_ADMIN_TOTP_SECRET, candidate))) {
    throw new HttpError(401, 'super_admin_mfa_invalid');
  }
}

export async function requireSession(request: Request, env: AuthEnv): Promise<AuthenticatedUser> {
  const user = await getSession(request, env);
  if (!user) throw new HttpError(401, 'authentication_required');
  return user;
}

export function requireRole(user: AuthenticatedUser, roles: AuthenticatedUser['role'][]): void {
  if (!roles.includes(user.role)) throw new HttpError(403, 'action_not_allowed');
}

export async function requireTenantRole(
  request: Request,
  env: AuthEnv,
  tenantId: string,
  roles: AuthenticatedUser['role'][]
): Promise<AuthenticatedUser> {
  const user = await requireSession(request, env);
  if (user.role === 'platform_admin') return user;
  if (!user.tenantId || user.tenantId !== tenantId || !roles.includes(user.role)) {
    throw new HttpError(403, 'tenant_access_denied');
  }
  const tenant = await requireDatabase(env).prepare(
    'SELECT status, paid_until AS paidUntil FROM tenants WHERE id = ?'
  ).bind(tenantId).first<{ status: string; paidUntil: string | null }>();
  const today = new Date().toISOString().slice(0, 10);
  if (!tenant || !['ACTIVE', 'TRIAL'].includes(tenant.status) ||
      (tenant.paidUntil !== null && tenant.paidUntil < today)) {
    throw new HttpError(403, 'tenant_not_active');
  }
  return user;
}

export async function enforceLoginRateLimit(
  db: D1Database,
  subject: string,
  maxAttempts = 10
): Promise<void> {
  const subjectHash = await sha256(subject);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const attempt = await db.prepare(
    `INSERT INTO auth_attempts (subject_hash, window_started_at, attempts) VALUES (?, ?, 1)
     ON CONFLICT(subject_hash) DO UPDATE SET
       attempts = CASE
         WHEN excluded.window_started_at - auth_attempts.window_started_at >= 900 THEN 1
         ELSE auth_attempts.attempts + 1
       END,
       window_started_at = CASE
         WHEN excluded.window_started_at - auth_attempts.window_started_at >= 900 THEN excluded.window_started_at
         ELSE auth_attempts.window_started_at
       END
     RETURNING attempts`
  ).bind(subjectHash, nowSeconds).first<{ attempts: number }>();
  if (!attempt || attempt.attempts > maxAttempts) throw new HttpError(429, 'rate_limited');
}

/** Clears the failure counter after a successful credential check. */
export async function clearLoginRateLimit(db: D1Database, subject: string): Promise<void> {
  const subjectHash = await sha256(subject);
  try {
    await db.prepare('DELETE FROM auth_attempts WHERE subject_hash = ?').bind(subjectHash).run();
  } catch {
    // Never block a successful login because the limiter table is unavailable.
  }
}

/**
 * Throttle for outbound verification emails. Uses its own window table so a
 * flood of "send me a verification link" calls cannot exhaust the login
 * attempt budget, and so the limit can be much tighter than the login limit.
 */
export async function enforceSendRateLimit(
  db: D1Database,
  subject: string,
  maxAttempts: number,
  windowSeconds: number
): Promise<void> {
  const subjectHash = await sha256(subject);
  const nowSeconds = Math.floor(Date.now() / 1000);
  try {
    const attempt = await db.prepare(
      `INSERT INTO email_verification_sends (subject_hash, window_started_at, attempts) VALUES (?, ?, 1)
       ON CONFLICT(subject_hash) DO UPDATE SET
         attempts = CASE
           WHEN excluded.window_started_at - email_verification_sends.window_started_at >= ? THEN 1
           ELSE email_verification_sends.attempts + 1
         END,
         window_started_at = CASE
           WHEN excluded.window_started_at - email_verification_sends.window_started_at >= ? THEN excluded.window_started_at
           ELSE email_verification_sends.window_started_at
         END
       RETURNING attempts`
    ).bind(subjectHash, nowSeconds, windowSeconds, windowSeconds).first<{ attempts: number }>();
    if (!attempt || attempt.attempts > maxAttempts) {
      throw new HttpError(429, 'verification_email_rate_limited');
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // The throttle table is missing (migration not applied yet): fall back to the
    // shared login limiter so the endpoint still cannot be used as a mail pump.
    await enforceLoginRateLimit(db, `verification-send:${subject}`);
  }
}

function decodeBase32(secret: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '')) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new HttpError(503, 'authenticator_invalid');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return new Uint8Array(bytes);
}

async function totpKey(secret: string): Promise<CryptoKey> {
  const decodedSecret = decodeBase32(secret);
  const secretBuffer = new ArrayBuffer(decodedSecret.length);
  new Uint8Array(secretBuffer).set(decodedSecret);
  return await crypto.subtle.importKey(
    'raw', secretBuffer, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']
  );
}

async function totpForCounter(key: CryptoKey, counter: number): Promise<string> {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigUint64(0, BigInt(counter));
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, buffer));
  const index = digest[digest.length - 1] & 0x0f;
  const number = ((digest[index] & 0x7f) << 24) |
    (digest[index + 1] << 16) | (digest[index + 2] << 8) | digest[index + 3];
  return String(number % 1_000_000).padStart(6, '0');
}

/** Current authenticator code, used by setup tooling and the auth tests. */
export async function generateTotp(secret: string, now = Date.now()): Promise<string> {
  return await totpForCounter(await totpKey(secret), Math.floor(now / 30_000));
}

export async function verifyTotp(secret: string, candidate: string, now = Date.now()): Promise<boolean> {
  if (!/^\d{6}$/.test(candidate)) return false;
  const key = await totpKey(secret);
  const counter = Math.floor(now / 30_000);
  for (let offset = -1; offset <= 1; offset++) {
    if (constantTimeEqual(await totpForCounter(key, counter + offset), candidate)) return true;
  }
  return false;
}

export function id(): string {
  return crypto.randomUUID();
}
