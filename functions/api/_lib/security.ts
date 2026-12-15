export interface D1Result<T> {
  results: T[];
  success: boolean;
  meta?: {
    changes?: number;
    duration?: number;
    rows_read?: number;
    rows_written?: number;
  };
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
  /** Cloudflare Pages system variable; present in deployed Pages environments. */
  CF_PAGES?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_TOKEN?: string;
  BOOTSTRAP_ADMIN_TOTP_SECRET?: string;
  SUPER_ADMIN_PIN?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  SESSION_TTL_HOURS?: string;
  EMPLOYEE_PIN_PEPPER?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  APP_BASE_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  LICENSE_SIGNING_SECRET?: string;
  POS_SESSION_SECRET?: string;
  SUPPORT_EMAIL?: string;
  /** Local-only load-test flag. Never set this in preview or production. */
  POS_METER_D1?: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'platform_admin' | 'owner' | 'admin' | 'manager' | 'teamlead' | 'cashier' | 'staff';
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
const PBKDF2_ITERATIONS = 600_000;
const LEGACY_PBKDF2_ITERATIONS = 100_000;
const PASSWORD_SALT_PREFIX = 'pbkdf2-sha256$';
const MAX_BODY_BYTES = 32_768;

const HSTS = 'max-age=31536000; includeSubDomains; preload';
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://accounts.google.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://challenges.cloudflare.com https://accounts.google.com https://static.cloudflareinsights.com; frame-src https://challenges.cloudflare.com https://accounts.google.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";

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
  // Callers that serve cached public data supply their own policy; never turn a
  // Cache API response back into a no-store response by overwriting it here.
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store');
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
  return env.ALLOW_INSECURE_AUTH === '1' && !env.CF_PAGES;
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

function passwordSaltParameters(salt: string): { salt: string; iterations: number } {
  const match = /^pbkdf2-sha256\$(\d+)\$(.+)$/.exec(salt);
  const iterations = match ? Number(match[1]) : 0;
  if (
    match &&
    Number.isInteger(iterations) &&
    iterations >= LEGACY_PBKDF2_ITERATIONS &&
    iterations <= PBKDF2_ITERATIONS
  ) {
    return { salt: match[2], iterations };
  }
  return { salt, iterations: LEGACY_PBKDF2_ITERATIONS };
}

export function passwordHashNeedsRehash(salt: string): boolean {
  return passwordSaltParameters(salt).iterations < PBKDF2_ITERATIONS;
}

export async function hashPassword(password: string, salt?: string): Promise<{ hash: string; salt: string }> {
  const storedSalt = salt ?? `${PASSWORD_SALT_PREFIX}${PBKDF2_ITERATIONS}$${randomToken(16)}`;
  const parameters = passwordSaltParameters(storedSalt);
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(parameters.salt), iterations: parameters.iterations, hash: 'SHA-256' },
    key,
    256
  );
  return { hash: toHex(new Uint8Array(bits)), salt: storedSalt };
}

export async function upgradeEmployeePinHash(
  db: D1Database,
  employeeRowId: string,
  userId: string,
  pin: string,
  oldHash: string,
  oldSalt: string
): Promise<void> {
  if (!passwordHashNeedsRehash(oldSalt)) return;
  const upgraded = await hashPassword(pin);
  await db.batch([
    db.prepare(
      'UPDATE employees SET pin_hash = ?, pin_salt = ? WHERE id = ? AND pin_hash = ? AND pin_salt = ?'
    ).bind(upgraded.hash, upgraded.salt, employeeRowId, oldHash, oldSalt),
    db.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ? AND password_hash = ? AND password_salt = ?'
    ).bind(upgraded.hash, upgraded.salt, userId, oldHash, oldSalt)
  ]);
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

function sessionSigningSecret(env: AuthEnv): string {
  if (typeof env.POS_SESSION_SECRET === 'string' && env.POS_SESSION_SECRET.length >= 32) {
    return env.POS_SESSION_SECRET;
  }
  // Local/development only. Strict health refuses to report ready with this
  // fallback, and preview/production must set POS_SESSION_SECRET explicitly.
  if (devAuthBypassEnabled(env)) return 'dev-only-session-secret-at-least-32-characters';
  throw new HttpError(503, 'session_signing_not_configured');
}

function encodeBase64Url(value: string): string {
  let binary = '';
  const bytes = encoder.encode(value);
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

interface SignedSessionClaims {
  sub: string;
  pw: string;
  exp: number;
  v: 1;
}

async function signSession(env: AuthEnv, claims: SignedSessionClaims): Promise<string> {
  const payload = encodeBase64Url(JSON.stringify(claims));
  return `v2.${payload}.${await hmacSha256(sessionSigningSecret(env), payload)}`;
}

async function readSignedSession(env: AuthEnv, token: string): Promise<SignedSessionClaims | null> {
  const [prefix, payload, signature, extra] = token.split('.');
  if (prefix !== 'v2' || !payload || !signature || extra !== undefined) return null;
  if (!constantTimeEqual(signature, await hmacSha256(sessionSigningSecret(env), payload))) return null;
  try {
    const claims = JSON.parse(decodeBase64Url(payload)) as Partial<SignedSessionClaims>;
    const exp = claims.exp;
    if (claims.v !== 1 || typeof claims.sub !== 'string' || !claims.sub ||
        typeof claims.pw !== 'string' || !claims.pw ||
        typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return null;
    return { sub: claims.sub, pw: claims.pw, exp, v: 1 };
  } catch {
    return null;
  }
}

/** Stateless signed cookie: zero D1 writes per login or refresh. */
export async function createSession(db: D1Database, env: AuthEnv, user: AuthenticatedUser): Promise<Response> {
  const hours = Math.max(1, Math.min(24, Number(env.SESSION_TTL_HOURS) || 8));
  const password = await db.prepare(
    'SELECT password_hash AS passwordHash FROM users WHERE id = ?'
  ).bind(user.id).first<{ passwordHash: string | null }>();
  const token = await signSession(env, {
    sub: user.id,
    pw: (password?.passwordHash || '').slice(0, 12),
    exp: Math.floor(Date.now() / 1000) + hours * 60 * 60,
    v: 1
  });
  return json({ success: true, user }, 200, { 'Set-Cookie': sessionCookie(token, hours * 60 * 60) });
}

export async function getSession(request: Request, env: AuthEnv): Promise<AuthenticatedUser | null> {
  const token = cookieValue(request, 'nl_session');
  if (!token) return null;
  const db = requireDatabase(env);
  const claims = token.startsWith('v2.') ? await readSignedSession(env, token) : null;
  if (claims) {
    const row = await db.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
              u.email_verified AS emailVerified, u.password_hash AS passwordHash
         FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
        WHERE u.id = ? AND u.active = 1
          AND (u.tenant_id IS NULL OR t.status != 'SUSPENDED')`
    ).bind(claims.sub).first<(AuthenticatedUser & { emailVerified?: number; passwordHash?: string }) | null>();
    if (!row || (row.passwordHash || '').slice(0, 12) !== claims.pw) return null;
    return { ...row, emailVerified: Number(row.emailVerified) === 1 };
  }
  // Legacy database-backed cookies remain valid until they expire. No new
  // legacy session is written after this migration.
  const row = await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
            u.email_verified AS emailVerified
     FROM sessions s JOIN users u ON u.id = s.user_id
     LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
       AND (u.tenant_id IS NULL OR t.status != 'SUSPENDED')`
  ).bind(await sha256(token), new Date().toISOString()).first<AuthenticatedUser & { emailVerified?: number }>();
  return row ? { ...row, emailVerified: Number(row.emailVerified) === 1 } : null;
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

interface RateCounter {
  windowStartedAt: number;
  attempts: number;
}

interface RateCounters {
  login: Map<string, RateCounter>;
  send: Map<string, RateCounter>;
}

/** Isolate-local counters: zero D1 writes and no DO RPC budget impact.
 *
 *  workerd hands each request a fresh D1 binding proxy, so the proxy identity
 *  cannot key a shared counter. Pages publishes a stable CF_PAGES_URL/BRANCH
 *  inside the isolate; Node test shims do not, and fall back to the DB object
 *  so separate test databases never share attempt totals.
 */
const RATE_COUNTERS = new Map<string, RateCounters>();
const DB_RATE_SCOPE = new WeakMap<D1Database, string>();
let currentRateScope: string | null = null;

export function setRateLimitScope(scope: string | null): void {
  currentRateScope = scope;
}

function rateCounters(db: D1Database): RateCounters {
  let key = currentRateScope;
  if (!key) {
    key = DB_RATE_SCOPE.get(db) ?? null;
    if (!key) {
      key = `db-${RATE_COUNTERS.size + 1}`;
      DB_RATE_SCOPE.set(db, key);
    }
  }
  let counters = RATE_COUNTERS.get(key);
  if (!counters) {
    counters = { login: new Map(), send: new Map() };
    RATE_COUNTERS.set(key, counters);
  }
  return counters;
}

/** Bounded in-isolate counters: zero D1 writes and no DO RPC budget impact. */
function bumpRateCounter(
  counters: Map<string, RateCounter>,
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  errorCode: string
): void {
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (counters.size > 10_000) {
    for (const [entryKey, entry] of counters) {
      if (nowSeconds - entry.windowStartedAt >= windowSeconds) counters.delete(entryKey);
    }
  }
  const current = counters.get(key);
  const fresh = !current || nowSeconds - current.windowStartedAt >= windowSeconds;
  const startedAt = current && !fresh ? current.windowStartedAt : nowSeconds;
  const attempts = current && !fresh ? current.attempts + 1 : 1;
  counters.set(key, { windowStartedAt: startedAt, attempts });
  if ((counters.get(key)?.attempts || 0) > maxAttempts) throw new HttpError(429, errorCode);
}

export async function enforceLoginRateLimit(
  db: D1Database,
  subject: string,
  maxAttempts = 10
): Promise<void> {
  bumpRateCounter(rateCounters(db).login, await sha256(subject), maxAttempts, 900, 'rate_limited');
}

/** Clears the in-isolate failure counter after a successful credential check. */
export async function clearLoginRateLimit(db: D1Database, subject: string): Promise<void> {
  rateCounters(db).login.delete(await sha256(subject));
}

/**
 * Throttle for outbound verification emails. Separate counters keep a flood of
 * "send me a verification link" calls out of the login-attempt budget.
 */
export async function enforceSendRateLimit(
  db: D1Database,
  subject: string,
  maxAttempts: number,
  windowSeconds: number
): Promise<void> {
  bumpRateCounter(
    rateCounters(db).send,
    `send:${await sha256(subject)}`,
    maxAttempts,
    windowSeconds,
    'verification_email_rate_limited'
  );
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
