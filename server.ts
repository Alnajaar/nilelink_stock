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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Parse JSON bodies
app.use(express.json());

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
  BOOTSTRAP_ADMIN_EMAIL: process.env.BOOTSTRAP_ADMIN_EMAIL || 'dggash15@gmail.com',
  BOOTSTRAP_ADMIN_TOKEN: process.env.BOOTSTRAP_ADMIN_TOKEN || '7e957abb71340b01b688bcfab5b502186afb305f4afb1da2ef2886f682325f54',
  SUPER_ADMIN_PIN: process.env.SUPER_ADMIN_PIN || '426850',
  EMPLOYEE_PIN_PEPPER: process.env.EMPLOYEE_PIN_PEPPER || 'a3ff4533973133d422adffacb0c7dc73a2b900dafc4c2cc80f63bcbe4685b352',
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
  TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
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
    const { createPosBackend } = await import('./scripts/e2e-pos-backend');
    let backend = await createPosBackend();
    // Every browser test starts from the same seed, so a test that closes the
    // register cannot leave the next one on a closed till.
    app.post('/api/e2e/pos/reset', async (req, res) => {
      await backend.close();
      backend = await createPosBackend({ registerOpen: req.body?.registerOpen !== false });
      res.json({ success: true, registerOpen: req.body?.registerOpen !== false });
    });
    app.all('/api/pos/*', async (req, res) => {
      const origin = req.get('origin') || `http://127.0.0.1:${PORT}`;
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) headers.set(name, value.join(', '));
        else if (value !== undefined) headers.set(name, value);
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
    });

    const E2E_COOKIE = 'nilelink_e2e_session';
    const tenantsDb = INITIAL_TENANTS.map(t => ({ ...t }));
    const e2ePreferences = new Map<string, { language: string; numerals: string; calendar: string }>();

    const E2E_USERS: Record<string, { id: string; email: string; name: string; role: string }> = {
      owner: { id: 'e2e-owner', email: 'owner@nilelink.test', name: 'Yousef Al Amri', role: 'owner' },
      manager: { id: 'e2e-manager', email: 'manager@nilelink.test', name: 'Layla Haddad', role: 'manager' },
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

    app.get('/api/auth/me', (req, res) => {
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

    app.get('/api/tenants', (_req, res) => {
      res.json({ success: true, tenants: tenantsDb });
    });

    app.put('/api/tenants/:id', (req, res) => {
      const { id } = req.params;
      const index = tenantsDb.findIndex(t => t.id === id);
      if (index === -1) {
        return res.status(404).json({ success: false, message: 'Tenant not found' });
      }
      tenantsDb[index] = { ...tenantsDb[index], ...req.body };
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
        res.setHeader('Set-Cookie', setCookie);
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
