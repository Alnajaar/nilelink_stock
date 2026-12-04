import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/[[route]].ts';
import { D1Database, D1Statement, hashPassword } from './functions/api/_lib/security.ts';
import { INITIAL_EMPLOYEES, INITIAL_STOCK_ITEMS, INITIAL_SUPPLIERS, INITIAL_TENANTS } from './src/data/initialData';

dotenv.config();

interface E2eCapturedEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

// Local browser tests need to follow the real verification link. Capture the
// Resend request inside this dev server only; no production code or remote mail
// provider is involved, and no captured message is ever written to the logs.
const e2eMailCapture = process.env.E2E_MODE === '1' && process.env.E2E_MAIL_CAPTURE === '1';
const e2eCapturedEmails: E2eCapturedEmail[] = [];
if (e2eMailCapture) {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const target = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    if (target === 'https://api.resend.com/emails') {
      const payload = JSON.parse(String(init?.body ?? '{}')) as {
        to?: string | string[];
        subject?: string;
        html?: string;
        text?: string;
      };
      e2eCapturedEmails.push({
        to: Array.isArray(payload.to) ? String(payload.to[0] ?? '') : String(payload.to ?? ''),
        subject: String(payload.subject ?? ''),
        html: String(payload.html ?? ''),
        text: String(payload.text ?? '')
      });
      return new Response(JSON.stringify({ id: `e2e-mail-${e2eCapturedEmails.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return nativeFetch(input, init);
  };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Parse JSON bodies. Form posts are kept as raw text so the API proxy can
// forward them unchanged to the Cloudflare handler (verification forms rely
// on this).
app.use(express.json());
app.use(express.text({ type: 'application/x-www-form-urlencoded' }));

app.use(cookieParser());

// Serve favicon
app.get('/favicon.ico', (_req, res) => {
  const icoPath = path.resolve(__dirname, 'public', 'favicon.ico');
  if (fs.existsSync(icoPath)) {
    res.sendFile(icoPath);
  } else {
    res.status(204).end();
  }
});

// Setup local SQLite database replicating Cloudflare D1
type SQLInputValue = null | string | number | bigint | Uint8Array;

class SqliteStatement implements D1Statement {
  private parameters: unknown[] = [];

  constructor(private readonly database: DatabaseSync, private readonly sql: string, params: unknown[] = []) {
    this.parameters = params;
  }

  bind(...values: unknown[]): D1Statement {
    return new SqliteStatement(this.database, this.sql, values);
  }

  async first<T>(): Promise<T | null> {
    return (this.database.prepare(this.sql).get(...this.sqlValues()) as T | undefined) || null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    return { results: this.database.prepare(this.sql).all(...this.sqlValues()) as T[], success: true };
  }

  async run(): Promise<unknown> {
    const result = this.database.prepare(this.sql).run(...this.sqlValues());
    return { success: true, meta: { changes: result.changes } };
  }

  execute(): unknown {
    const result = this.database.prepare(this.sql).run(...this.sqlValues());
    return { success: true, meta: { changes: result.changes } };
  }

  private sqlValues(): SQLInputValue[] {
    return this.parameters.map(value => {
      if (value === undefined || value === null) return null;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || value instanceof Uint8Array) return value;
      return String(value);
    });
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
      const results = statements.map(statement => (statement as SqliteStatement).execute());
      this.database.exec('COMMIT');
      return results;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}

const dbPath = path.resolve(__dirname, '.dev.sqlite');
const sqlite = new DatabaseSync(dbPath);
sqlite.exec('PRAGMA foreign_keys = ON;');

// Run migrations on startup
sqlite.exec('CREATE TABLE IF NOT EXISTS _applied_migrations (name TEXT PRIMARY KEY);');
const applied = new Set(
  (sqlite.prepare('SELECT name FROM _applied_migrations').all() as { name: string }[]).map(r => r.name)
);

const migrationsDir = path.resolve(__dirname, 'migrations');
const migrationFiles = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
for (const file of migrationFiles) {
  if (!applied.has(file)) {
    try {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      sqlite.exec(sql);
      sqlite.prepare('INSERT INTO _applied_migrations (name) VALUES (?)').run(file);
      console.log(`[DB] Applied migration: ${file}`);
    } catch (err) {
      console.warn(`[DB] Migration ${file} notice:`, (err as Error).message);
      sqlite.prepare('INSERT OR IGNORE INTO _applied_migrations (name) VALUES (?)').run(file);
    }
  }
}

// Ensure default demo tenant and owner account exist
async function ensureSeedData() {
  const userCountRow = sqlite.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  if (userCountRow.count === 0) {
    const creds = await hashPassword('Password123456!');
    const tenantId = 'nile-flagship';
    const userId = crypto.randomUUID();
    const employeeId = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    sqlite.prepare(`
      INSERT OR IGNORE INTO tenants (id, name, admin_email, plan_id, status, currency, timezone, created_at, paid_until, organization_id, is_multi_branch)
      VALUES (?, 'Demo Specialty Roastery', 'dggash15@gmail.com', 'plan-pro', 'ACTIVE', 'USD', 'UTC', ?, ?, 'org-nile', 1)
    `).run(tenantId, now, expiry);

    sqlite.prepare(`
      INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at, email_verified)
      VALUES (?, 'dggash15@gmail.com', 'Business Owner', ?, ?, 'owner', ?, 1, ?, 1)
    `).run(userId, creds.hash, creds.salt, tenantId, now);

    console.log('[DB] Seeded default owner account: dggash15@gmail.com (Password: Password123456!)');
  }
}

const sqliteD1 = new SqliteD1(sqlite);

const env = {
  DB: sqliteD1,
  // Local dev/E2E only: no Turnstile, mail provider or authenticator here.
  // Production workers never receive this binding.
  ALLOW_INSECURE_AUTH: '1',
  BOOTSTRAP_ADMIN_EMAIL: process.env.BOOTSTRAP_ADMIN_EMAIL || 'dggash15@gmail.com',
  BOOTSTRAP_ADMIN_TOKEN: process.env.BOOTSTRAP_ADMIN_TOKEN || '7e957abb71340b01b688bcfab5b502186afb305f4afb1da2ef2886f682325f54',
  SUPER_ADMIN_PIN: process.env.SUPER_ADMIN_PIN || '426850',
  EMPLOYEE_PIN_PEPPER: process.env.EMPLOYEE_PIN_PEPPER || 'a3ff4533973133d422adffacb0c7dc73a2b900dafc4c2cc80f63bcbe4685b352',
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
  TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
  RESEND_API_KEY: e2eMailCapture ? 'e2e-local-mail-capture' : process.env.RESEND_API_KEY,
  MAIL_FROM: process.env.MAIL_FROM || 'NileLink <no-reply@nilelink.app>',
  APP_BASE_URL: process.env.APP_BASE_URL || `http://localhost:${PORT}`,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET
};

// --- SERVER SETUP & VITE MIDDLEWARE ---
async function startServer() {
  await ensureSeedData();

  // The browser tests drive the real Cloudflare POS handler over HTTP against a
  // migrated SQLite database. Only E2E_MODE mounts it; production is unaffected.
  if (process.env.E2E_MODE === '1') {
    const {
      createPosBackend,
      POS_TENANT_ID,
      POS_OWNER_PIN,
      POS_MANAGER_PIN,
      POS_TEAMLEAD_PIN,
      POS_CASHIER_PIN,
      POS_CASHIER_B_PIN,
      demoSessionCookie
    } = await import('./scripts/e2e-pos-backend');
    let backend = await createPosBackend();
    interface E2eSchedule {
      id: string; name: string; days: string[]; startTime: string; endTime: string;
      employeeId: string | null; effectiveDate: string | null; active: boolean;
    }
    interface E2eSwap {
      id: string; scheduleId: string; fromEmployeeId: string; toEmployeeId: string;
      effectiveDate: string; reason: string; status: 'requested' | 'approved' | 'rejected';
    }
    interface E2eReview {
      id: string; employeeId: string; employeeName: string; kind: string;
      clockIn: string; clockOut: string; breakMinutes: number; reason: string;
      status: 'requested' | 'approved' | 'rejected'; entryId: string | null;
    }
    interface E2eHoursEntry {
      id: string; clockIn: string; clockOut: string; breakMinutes: number;
      clockSource: string; hours: number; reviewStatus: string | null;
    }
    const e2eSchedules: E2eSchedule[] = [];
    const e2eSwaps: E2eSwap[] = [];
    const e2eReviews: E2eReview[] = [];
    const e2eHistory: E2eHoursEntry[] = [];
    // Every browser test starts from the same seed, so a test that closes the
    // register cannot leave the next one on a closed till.
    app.post('/api/e2e/pos/reset', async (req, res) => {
      await backend.close();
      backend = await createPosBackend({ registerOpen: req.body?.registerOpen !== false });
      e2eSchedules.length = 0;
      e2eSwaps.length = 0;
      e2eReviews.length = 0;
      e2eHistory.length = 0;
      res.json({ success: true, registerOpen: req.body?.registerOpen !== false });
    });
    const proxyToBackend = async (req: express.Request, res: express.Response): Promise<void> => {
      const origin = req.get('origin') || `http://127.0.0.1:${PORT}`;
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) headers.set(name, value.join(', '));
        else if (value !== undefined) headers.set(name, value);
      }
      const shellRole = req.cookies?.[E2E_COOKIE];
      if (shellRole && E2E_USERS[shellRole]) {
        const backendRole = shellRole === 'employee' ? 'cashier' : shellRole === 'platform_admin' ? 'platform' : shellRole;
        headers.set('cookie', demoSessionCookie(backendRole));
      }
      const request = new Request(`${origin}${req.originalUrl}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : JSON.stringify(req.body ?? {})
      });
      try {
        const response = await backend.handle(request);
        res.status(response.status);
        response.headers.forEach((value, name) => {
          if (name.toLowerCase() === 'set-cookie') return;
          res.setHeader(name, value);
        });
        res.send(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'pos_backend_error' });
      }
    };
    app.all('/api/pos/*', proxyToBackend);
    // The inventory-scale endpoints read the same seeded tenant/session data as
    // the POS routes so browser tests exercise the production handler end to end.
    app.all('/api/inventory/catalog/*', proxyToBackend);
    app.all(['/api/inventory/categories', '/api/inventory/categories/*'], proxyToBackend);

    const E2E_COOKIE = 'nilelink_e2e_session';
    const tenantsDb = INITIAL_TENANTS.map(t => ({ ...t }));
    const e2ePreferences = new Map<string, { language: string; numerals: string; calendar: string }>();

    const E2E_USERS: Record<string, { id: string; email: string; name: string; role: string }> = {
      owner: { id: 'e2e-owner', email: 'owner@nilelink.test', name: 'Yousef Al Amri', role: 'owner' },
      manager: { id: 'e2e-manager', email: 'manager@nilelink.test', name: 'Layla Haddad', role: 'manager' },
      teamlead: { id: 'e2e-teamlead', email: 'teamlead@nilelink.test', name: 'Supervisor Lane', role: 'teamlead' },
      employee: { id: 'e2e-employee', email: 'staff@nilelink.test', name: 'Omar Nasser', role: 'staff' },
      platform_admin: {
        id: 'e2e-platform',
        email: 'platform@nilelink.test',
        name: 'Platform Administrator',
        role: 'platform_admin'
      }
    };

    const readSessionRole = (req: express.Request): string | null => {
      const raw = req.cookies?.[E2E_COOKIE];
      return raw && E2E_USERS[raw] ? raw : null;
    };

    // Real PIN login for the supermarket terminal matrix. The browser must be
    // able to reach the PIN pad first, so this route does not use /e2e/session.
    const PIN_LOGIN_ROLES: Record<string, keyof typeof E2E_USERS> = {
      [POS_OWNER_PIN]: 'owner',
      [POS_MANAGER_PIN]: 'manager',
      [POS_TEAMLEAD_PIN]: 'teamlead',
      [POS_CASHIER_PIN]: 'employee',
      [POS_CASHIER_B_PIN]: 'employee'
    };

    app.post('/api/auth/pin', (req, res) => {
      const tenantId = String(req.body?.tenantId ?? '');
      const pin = String(req.body?.pin ?? '');
      if (tenantId !== POS_TENANT_ID) {
        res.status(400).json({ error: 'invalid_tenant' });
        return;
      }
      const roleKey = PIN_LOGIN_ROLES[pin];
      if (!roleKey) {
        res.status(401).json({ error: 'pin_incorrect' });
        return;
      }
      const user = E2E_USERS[roleKey];
      res.cookie(E2E_COOKIE, roleKey, { httpOnly: true, sameSite: 'lax', path: '/' });
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          tenantId: POS_TENANT_ID,
          emailVerified: true
        }
      });
    });

    app.post('/api/e2e/session', (req, res) => {
      const role = String(req.body?.role ?? '');
      if (!E2E_USERS[role]) {
        res.status(400).json({ error: 'unknown_role' });
        return;
      }
      res.cookie(E2E_COOKIE, role, { httpOnly: true, sameSite: 'lax', path: '/' });
      const user = E2E_USERS[role];
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          tenantId: user.role === 'platform_admin' ? null : 'nile-flagship',
          emailVerified: true
        }
      });
    });

    app.get('/api/e2e/mail', (req, res) => {
      if (!e2eMailCapture) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const to = String(req.query.to ?? '').toLowerCase();
      const emails = e2eCapturedEmails.filter(entry => entry.to.toLowerCase() === to);
      res.json({ emails });
    });

    // Supermarket working-hours fixtures for the browser suite. The real
    // tenant-scoped API is covered by the Cloudflare handler tests; these
    // in-memory routes let the shared workforce UI render deterministically.
    app.get('/api/workforce/schedules', (_req, res) => {
      res.json({ success: true, schedules: e2eSchedules.filter(schedule => schedule.active) });
    });
    app.post('/api/workforce/schedules', (req, res) => {
      const schedule: E2eSchedule = {
        id: `schedule-${e2eSchedules.length + 1}`,
        name: String(req.body?.name ?? 'Schedule'),
        days: Array.isArray(req.body?.days) ? req.body.days.map(String) : [],
        startTime: String(req.body?.startTime ?? '08:00'),
        endTime: String(req.body?.endTime ?? '16:00'),
        employeeId: req.body?.employeeId ? String(req.body.employeeId) : null,
        effectiveDate: req.body?.effectiveDate ? String(req.body.effectiveDate) : null,
        active: true
      };
      e2eSchedules.push(schedule);
      res.status(201).json({ success: true, schedule });
    });
    app.patch('/api/workforce/schedules/:id', (req, res) => {
      const schedule = e2eSchedules.find(entry => entry.id === req.params.id);
      if (!schedule) { res.status(404).json({ error: 'schedule_not_found' }); return; }
      schedule.name = String(req.body?.name ?? schedule.name);
      schedule.active = req.body?.active !== false;
      res.json({ success: true, schedule });
    });
    app.delete('/api/workforce/schedules/:id', (req, res) => {
      const schedule = e2eSchedules.find(entry => entry.id === req.params.id);
      if (!schedule) { res.status(404).json({ error: 'schedule_not_found' }); return; }
      schedule.active = false;
      res.json({ success: true });
    });
    app.get('/api/workforce/shift-swaps', (_req, res) => {
      res.json({ success: true, swaps: e2eSwaps });
    });
    app.post('/api/workforce/shift-swaps', (req, res) => {
      const swap: E2eSwap = {
        id: `swap-${e2eSwaps.length + 1}`,
        scheduleId: String(req.body?.scheduleId ?? ''),
        fromEmployeeId: E2E_USERS[readSessionRole(req) ?? 'employee'].id,
        toEmployeeId: String(req.body?.toEmployeeId ?? ''),
        effectiveDate: String(req.body?.effectiveDate ?? ''),
        reason: String(req.body?.reason ?? ''),
        status: 'requested'
      };
      e2eSwaps.push(swap);
      res.status(201).json({ success: true, swapId: swap.id });
    });
    app.post('/api/workforce/shift-swaps/:id/review', (req, res) => {
      const swap = e2eSwaps.find(entry => entry.id === req.params.id);
      if (!swap || swap.status !== 'requested') { res.status(404).json({ error: 'swap_not_found' }); return; }
      swap.status = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      if (swap.status === 'approved') {
        const source = e2eSchedules.find(schedule => schedule.id === swap.scheduleId);
        if (source) e2eSchedules.push({ ...source, id: `schedule-${e2eSchedules.length + 1}`, employeeId: swap.toEmployeeId, effectiveDate: swap.effectiveDate });
      }
      res.json({ success: true });
    });
    app.get('/api/workforce/my-time-reviews', (req, res) => {
      const employeeId = E2E_USERS[readSessionRole(req) ?? 'employee'].id;
      res.json({ success: true, reviews: e2eReviews.filter(review => review.employeeId === employeeId) });
    });
    app.get('/api/workforce/time-reviews', (_req, res) => {
      res.json({ success: true, reviews: e2eReviews });
    });
    app.post('/api/workforce/time-reviews', (req, res) => {
      const role = readSessionRole(req) ?? 'employee';
      const review: E2eReview = {
        id: `review-${e2eReviews.length + 1}`,
        employeeId: E2E_USERS[role].id,
        employeeName: E2E_USERS[role].name,
        kind: String(req.body?.kind ?? 'correction'),
        clockIn: String(req.body?.clockIn ?? new Date().toISOString()),
        clockOut: String(req.body?.clockOut ?? new Date().toISOString()),
        breakMinutes: Number(req.body?.breakMinutes ?? 0),
        reason: String(req.body?.reason ?? ''),
        status: 'requested',
        entryId: null
      };
      e2eReviews.push(review);
      res.status(201).json({ success: true, reviewId: review.id });
    });
    app.post('/api/workforce/time-reviews/:id/review', (req, res) => {
      const review = e2eReviews.find(entry => entry.id === req.params.id);
      if (!review || review.status !== 'requested') { res.status(404).json({ error: 'time_review_not_found' }); return; }
      review.status = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      if (review.status === 'approved') {
        review.entryId = `entry-${e2eHistory.length + 1}`;
        e2eHistory.push({
          id: review.entryId,
          clockIn: review.clockIn,
          clockOut: review.clockOut,
          breakMinutes: review.breakMinutes,
          clockSource: 'missed_punch',
          hours: 8,
          reviewStatus: 'approved'
        });
      }
      res.json({ success: true, entryId: review.entryId });
    });
    app.get('/api/workforce/my-time', (_req, res) => {
      res.json({ success: true, entry: null });
    });
    app.get('/api/workforce/time-entries', (_req, res) => {
      res.json({ success: true, entries: e2eHistory });
    });
    app.get('/api/workforce/my-time/history', (_req, res) => {
      res.json({ success: true, entries: e2eHistory });
    });
    app.get('/api/workforce/time-entries/:id/audit', (req, res) => {
      res.json({
        success: true,
        audit: [{
          at: new Date().toISOString(),
          actorId: E2E_USERS[readSessionRole(req) ?? 'employee'].id,
          action: 'time.correction',
          reason: 'Browser verification',
          previous: {},
          current: {}
        }]
      });
    });

    app.get('/api/auth/me', (req, res, next) => {
      // A real password login sets a signed v2. nl_session. Let only those
      // requests reach the Cloudflare auth handler so the lifecycle test sees
      // the real verification state; seeded demo-session cookies keep using
      // the local role fixtures.
      if (req.cookies?.nl_session?.startsWith('v2.')) {
        next();
        return;
      }
      const role = readSessionRole(req);
      if (!role) {
        res.status(401).json({ error: 'authentication_required' });
        return;
      }
      const user = E2E_USERS[role];
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          tenantId: user.role === 'platform_admin' ? null : 'nile-flagship',
          emailVerified: true
        }
      });
    });

    app.post('/api/auth/signout', (req, res) => {
      res.clearCookie(E2E_COOKIE, { path: '/' });
      res.json({ success: true });
    });

    // ApiService.signOut uses /auth/logout in every environment.
    app.post('/api/auth/logout', (req, res) => {
      res.clearCookie(E2E_COOKIE, { path: '/' });
      res.json({ success: true });
    });

    app.get('/api/me/preferences', (req, res) => {
      const role = readSessionRole(req);
      if (!role) {
        res.status(401).json({ error: 'authentication_required' });
        return;
      }
      res.json({
        preferences: e2ePreferences.get(role) ?? { language: 'en', numerals: 'latn', calendar: 'gregory' }
      });
    });

    app.put('/api/me/preferences', (req, res) => {
      const role = readSessionRole(req);
      if (!role) {
        res.status(401).json({ error: 'authentication_required' });
        return;
      }
      const body = req.body ?? {};
      const preferences = {
        language: body.language === 'ar' ? 'ar' : 'en',
        numerals: body.numerals === 'arab' ? 'arab' : 'latn',
        calendar: body.calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
      };
      e2ePreferences.set(role, preferences);
      res.json({ preferences });
    });

    app.get('/api/tenants', (req, res, next) => {
      // Signed sessions must resolve their own workspace through the real API.
      if (req.cookies?.nl_session?.startsWith('v2.')) {
        next();
        return;
      }
      res.json({ success: true, tenants: tenantsDb });
    });

    app.put('/api/tenants/:id', (req, res) => {
      const { id } = req.params;
      const index = tenantsDb.findIndex(t => t.id === id);
      if (index === -1) {
        return res.status(404).json({ success: false, message: 'Tenant not found' });
      }
      tenantsDb[index] = { ...tenantsDb[index], ...req.body };
      if (typeof req.body?.businessType === 'string') {
        backend.sqlite.prepare('UPDATE tenants SET business_type = ? WHERE id = ?')
          .run(req.body.businessType, id);
      }
      if (typeof req.body?.currency === 'string') {
        backend.sqlite.prepare('UPDATE tenants SET currency = ? WHERE id = ?')
          .run(req.body.currency, id);
      }
      res.json({ success: true, tenant: tenantsDb[index] });
    });

    app.get('/api/inventory', (_req, res) => {
      res.json({
        items: INITIAL_STOCK_ITEMS.map(item => ({
          ...item,
          barcode: item.barcode ?? `NL-SKU-${item.id.replace('item-', '')}`,
          sku: item.sku ?? `NL-SKU-${item.id.replace('item-', '')}`
        }))
      });
    });

    app.get('/api/suppliers', (_req, res) => {
      res.json({ suppliers: INITIAL_SUPPLIERS });
    });

    app.get('/api/workforce/employees', (_req, res) => {
      res.json({
        employees: INITIAL_EMPLOYEES.map(employee => ({
          ...employee,
          payType: 'hourly',
          payRateMinor: 1500,
          currency: 'USD'
        }))
      });
    });

    app.get('/api/tenant/entitlements', (_req, res) => {
      res.json({
        entitlements: {
          tenantId: 'nile-flagship',
          planId: 'plan-enterprise',
          planName: 'Multi-Branch & Chain Enterprise',
          status: 'ACTIVE',
          billingStatus: 'active',
          mode: 'full',
          trialStart: null,
          trialEnd: null,
          paidUntil: '2026-12-31',
          daysLeft: 240,
          grandfathered: false,
          entitlements: {
            features: {
              barcode_scanning: true,
              reports: true,
              web_push: true,
              ai_forecast: true,
              waste_audit: true,
              auto_order: true,
              pdf_export: true,
              excel_export: true,
              timesheets: true,
              branch_transfer: true,
              api_access: true
            },
            limits: { max_items: 5000, max_employees: 25, max_branches: 10, max_terminals: 25 }
          },
          usage: { items: 42, employees: 6 }
        }
      });
    });

    app.get('/api/invite/:token', (req, res) => {
      const token = req.params.token;
      if (!token || token.length < 5) {
        res.status(404).json({ error: 'invite_link_invalid' });
        return;
      }
      res.json({
        success: true,
        invite: {
          tenantName: 'Demo Specialty Roastery',
          employeeName: 'New Team Member',
          role: 'staff',
          requiresPinSetup: true,
          expiresAt: new Date(Date.now() + 86400000).toISOString()
        }
      });
    });

    app.post('/api/invite/:token', (_req, res) => {
      res.json({
        success: true,
        user: {
          id: 'emp-invited',
          name: 'New Team Member',
          role: 'staff',
          email: 'staff@example.com'
        },
        tenant: tenantsDb[0]
      });
    });

    app.post('/api/invite/:token/login', (_req, res) => {
      res.json({
        success: true,
        user: {
          id: 'emp-invited',
          name: 'New Team Member',
          role: 'staff',
          email: 'staff@example.com'
        },
        tenant: tenantsDb[0]
      });
    });

    // A minimal worker so the browser never asks the dev server for a file
    // that is not there and complains about its MIME type.
    app.get('/sw.js', (_req, res) => {
      res.type('application/javascript');
      res.send('self.addEventListener("install", () => self.skipWaiting());\nself.addEventListener("activate", () => self.clients.claim());\n');
    });
  }

  // Route ALL other /api/* calls to Cloudflare Functions onRequest
  app.all('/api/*', async (req, res) => {
    try {
      const protocol = req.protocol || 'http';
      const host = req.get('host') || `127.0.0.1:${PORT}`;
      const fullUrl = `${protocol}://${host}${req.originalUrl}`;

      const headers = new Headers();
      for (const [key, val] of Object.entries(req.headers)) {
        if (val !== undefined) {
          if (Array.isArray(val)) {
            for (const v of val) headers.append(key, v);
          } else {
            headers.set(key, val);
          }
        }
      }
      // Ensure origin is set for same-origin security checks
      if (!headers.has('origin')) {
        headers.set('origin', `${protocol}://${host}`);
      }

      if (process.env.E2E_MODE === '1') {
        const shellRole = req.cookies?.nilelink_e2e_session;
        if (shellRole) {
          const backendRole = shellRole === 'employee' ? 'cashier'
            : shellRole === 'platform_admin' ? 'platform'
              : shellRole;
          const { demoSessionCookie } = await import('./scripts/e2e-pos-backend');
          headers.set('cookie', demoSessionCookie(backendRole));
        }
      }

      let body: string | undefined = undefined;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
      }

      const request = new Request(fullUrl, {
        method: req.method,
        headers,
        body: body !== undefined ? body : undefined
      });

      const response = await onRequest({ request, env, params: {} });

      res.status(response.status);
      response.headers.forEach((val, key) => {
        if (key.toLowerCase() !== 'set-cookie') {
          res.setHeader(key, val);
        }
      });

      const setCookie = response.headers.get('set-cookie');
      if (setCookie) {
        // Chromium will not replay a Secure cookie over the plain-HTTP local
        // E2E origin. Only the local dev server may relax that attribute;
        // production responses keep the original session cookie unchanged.
        res.setHeader(
          'Set-Cookie',
          process.env.E2E_MODE === '1' ? setCookie.replace(/;\s*Secure\b/gi, '') : setCookie
        );
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const text = await response.text();
        res.send(text);
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        res.send(buf);
      }
    } catch (err) {
      console.error('Express API Proxy Error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal Server Error' });
    }
  });

  if (!isProd) {
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, 'vite.config.ts'),
      root: __dirname,
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(Number(PORT), '127.0.0.1', () => {
    console.log(`\n🚀 NileLink Stock dev server running at http://127.0.0.1:${PORT}`);
    console.log(`👉 Full API active: /api/auth/login, /api/auth/register, /api/auth/forgot-password, /api/auth/google\n`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
