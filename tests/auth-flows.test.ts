import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import { D1Database, D1Statement, hashPassword } from '../functions/api/_lib/security.ts';

class SqliteStatement implements D1Statement {
  constructor(private readonly db: DatabaseSync, private readonly sql: string, private readonly params: unknown[] = []) {}

  bind(...values: unknown[]): D1Statement {
    return new SqliteStatement(this.db, this.sql, values);
  }

  async first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...(this.params as never[])) as T | undefined;
    return row ?? null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    const rows = this.db.prepare(this.sql).all(...(this.params as never[])) as T[];
    return { results: rows, success: true };
  }

  async run(): Promise<unknown> {
    return this.db.prepare(this.sql).run(...(this.params as never[]));
  }

  execute(): unknown {
    return this.db.prepare(this.sql).run(...(this.params as never[]));
  }
}

class SqliteD1 implements D1Database {
  constructor(private readonly database: DatabaseSync) {}

  prepare(sql: string): D1Statement {
    return new SqliteStatement(this.database, sql);
  }

  async batch(statements: D1Statement[]): Promise<unknown[]> {
    this.database.exec('BEGIN');
    try {
      const results = statements.map(s => (s as SqliteStatement).execute());
      this.database.exec('COMMIT');
      return results;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}

function setupTestDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const migrationFiles = fs.readdirSync('migrations')
    .filter((name: string) => name.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  }
  return sqlite;
}

test('Password reset flow: forgot password, token generation, reset, and login with new password', async () => {
  const sqlite = setupTestDatabase();
  const db = new SqliteD1(sqlite);
  let deliveredBody: string | null = null;

  const env = {
    DB: db,
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    RESEND_API_KEY: 'resend-test-key',
    MAIL_FROM: 'NileLink <no-reply@nilelink.app>',
    APP_BASE_URL: 'https://app.example',
    GOOGLE_CLIENT_ID: 'test-google-client-id.apps.googleusercontent.com',
    POS_SESSION_SECRET: 'test-pos-session-signing-secret-minimum-32'
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('api.resend.com')) {
      deliveredBody = typeof init?.body === 'string' ? init.body : null;
      return new Response(JSON.stringify({ id: 'email-reset-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    const request = new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return onRequest({ request, env, params: {} });
  };

  try {
    // 1. Create a user
    const oldPassword = 'original-secure-password-14';
    const credentials = await hashPassword(oldPassword);
    sqlite.prepare(`
      INSERT INTO tenants (id, name, admin_email, plan_id, status, currency, timezone, created_at, paid_until, organization_id)
      VALUES ('t-1', 'Test Cafe', 'owner@example.com', 'plan-starter', 'ACTIVE', 'USD', 'UTC', '2026-01-01', '2026-12-31', 'org-1')
    `).run();
    sqlite.prepare(`
      INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at, email_verified)
      VALUES ('u-1', 'owner@example.com', 'Owner One', ?, ?, 'owner', 't-1', 1, '2026-01-01', 1)
    `).run(credentials.hash, credentials.salt);

    // Verify initial login works
    const loginRes1 = await call('/api/auth/login', 'POST', {
      email: 'owner@example.com',
      password: oldPassword
    });
    assert.equal(loginRes1.status, 200);
    const sessionCookie = loginRes1.headers.get('set-cookie')?.split(';', 1)[0];
    assert.ok(sessionCookie, 'login should set a session cookie');

    const getPreferences = await call('/api/me/preferences', 'GET', undefined, sessionCookie);
    assert.equal(getPreferences.status, 200);
    assert.deepEqual((await getPreferences.json() as { preferences: unknown }).preferences, {
      language: 'en',
      numerals: 'latn',
      calendar: 'gregory'
    });

    const putPreferences = await call('/api/me/preferences', 'PUT', {
      language: 'ar',
      numerals: 'arab',
      calendar: 'islamic-umalqura'
    }, sessionCookie);
    assert.equal(putPreferences.status, 200);
    assert.deepEqual((await putPreferences.json() as { preferences: unknown }).preferences, {
      language: 'ar',
      numerals: 'arab',
      calendar: 'islamic-umalqura'
    });

    // 2. Request forgot-password
    const forgotRes = await call('/api/auth/forgot-password', 'POST', {
      email: 'owner@example.com'
    });
    assert.equal(forgotRes.status, 200);
    assert.ok(deliveredBody, 'password reset email should be sent');
    const delivered = JSON.parse(deliveredBody) as { html: string };
    const match = delivered.html.match(/reset-token=([^"&\s]+)/);
    assert.ok(match, 'email should contain reset token');
    const token = decodeURIComponent(match[1]);

    // 3. Reset password with new password
    const newPassword = 'brand-new-secure-password-14';
    const resetRes = await call('/api/auth/reset-password', 'POST', {
      token,
      newPassword
    });
    assert.equal(resetRes.status, 200);
    const resetData = await resetRes.json() as { success: boolean };
    assert.equal(resetData.success, true);

    // 4. Try logging in with OLD password -> MUST FAIL
    const oldLoginFail = await call('/api/auth/login', 'POST', {
      email: 'owner@example.com',
      password: oldPassword
    });
    assert.equal(oldLoginFail.status, 401);

    // 5. Try logging in with NEW password -> MUST SUCCEED
    const newLoginSuccess = await call('/api/auth/login', 'POST', {
      email: 'owner@example.com',
      password: newPassword
    });
    assert.equal(newLoginSuccess.status, 200);

    // 6. Token reuse MUST FAIL
    const reuseFail = await call('/api/auth/reset-password', 'POST', {
      token,
      newPassword: 'another-password-14'
    });
    assert.equal(reuseFail.status, 400);

    const superAdminCredentials = await hashPassword('super-admin-current-password-14');
    sqlite.prepare(`
      INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at, email_verified)
      VALUES ('u-superadmin', 'superadmin@example.com', 'Platform Super Admin', ?, ?, 'platform_admin', NULL, 1, '2026-01-01', 1)
    `).run(superAdminCredentials.hash, superAdminCredentials.salt);

    const superAdminForgot = await call('/api/auth/forgot-password', 'POST', {
      email: 'superadmin@example.com'
    });
    assert.equal(superAdminForgot.status, 200);
    assert.ok(deliveredBody, 'super admin reset email should be sent');
    const superAdminEmail = JSON.parse(deliveredBody) as { html: string };
    const superAdminMatch = superAdminEmail.html.match(/reset-token=([^"&\s]+)/);
    assert.ok(superAdminMatch, 'super admin reset email should contain reset token');
    const superAdminToken = decodeURIComponent(superAdminMatch[1]);
    const superAdminReset = await call('/api/auth/reset-password', 'POST', {
      token: superAdminToken,
      newPassword: 'super-admin-new-password-14'
    });
    assert.equal(superAdminReset.status, 200);
    assert.equal(
      sqlite.prepare('SELECT password_hash FROM users WHERE id = ?').get('u-superadmin')?.password_hash === superAdminCredentials.hash,
      false,
      'super admin password hash should change'
    );

    env.RESEND_API_KEY = '';
    env.MAIL_FROM = '';
    const originalLog = console.log;
    const loggedMessages: string[] = [];
    console.log = (...values: unknown[]) => loggedMessages.push(values.join(' '));
    try {
      const unavailableMail = await call('/api/auth/forgot-password', 'POST', {
        email: 'owner@example.com'
      });
      assert.equal(unavailableMail.status, 200);
      const remainingTokens = sqlite.prepare(
        'SELECT COUNT(*) AS count FROM password_reset_tokens WHERE user_id = ?'
      ).get('u-1') as { count: number };
      assert.equal(remainingTokens.count, 0, 'a reset token must not remain usable without email delivery');
      assert.equal(loggedMessages.some(message => message.includes('reset-token=')), false);
    } finally {
      console.log = originalLog;
    }

    // 7. Config endpoint includes googleClientId
    const configRes = await call('/api/auth/config', 'GET');
    assert.equal(configRes.status, 200);
    const configData = await configRes.json() as { googleClientId: string };
    assert.equal(configData.googleClientId, 'test-google-client-id.apps.googleusercontent.com');

  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Google registration does not trust a client-supplied Google subject', async () => {
  const sqlite = setupTestDatabase();
  const db = new SqliteD1(sqlite);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://api.resend.com/emails') {
      return new Response(JSON.stringify({ id: 'email-verification-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return originalFetch(input, init);
  };

  const env = {
    DB: db,
    ALLOW_INSECURE_AUTH: '1',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    APP_BASE_URL: 'https://app.example',
    GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    RESEND_API_KEY: 'test-resend-key',
    MAIL_FROM: 'NileLink <no-reply@nilelink.app>'
  };

  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    const request = new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return onRequest({ request, env, params: {} });
  };

  try {
    const regRes = await call('/api/auth/register', 'POST', {
      name: 'Google Registered Cafe',
      ownerName: 'Google User',
      email: 'google-owner@example.com',
      password: 'password-must-be-long-enough',
      pin: '849204',
      planId: 'plan-pro',
      currency: 'USD',
      googleId: 'attacker-chosen-google-subject'
    });
    assert.equal(regRes.status, 200);
    const regData = await regRes.json() as { requiresVerification: boolean; user?: { email: string } };
    assert.equal(regData.requiresVerification, true);
    assert.equal(regData.user, undefined);

    const userRow = sqlite.prepare('SELECT google_id, email_verified FROM users WHERE email = ?')
      .get('google-owner@example.com') as { google_id: string | null; email_verified: number };
    assert.equal(userRow.google_id, null);
    assert.equal(userRow.email_verified, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
