/**
 * A real POS backend for local integration and browser tests.
 *
 * It runs the production Cloudflare handler (`onRequest`) against a migrated
 * SQLite database through a D1-compatible shim. Two consumers use it:
 *   - `tests/pos-http.test.ts`, over a loopback HTTP server (real fetch calls);
 *   - `server.ts` in E2E_MODE, mounted at /api/pos so Playwright drives the
 *     real endpoints instead of route mocks.
 *
 * Nothing here is used in production.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { onRequest } from '../functions/api/[[route]]';
import type { D1Database, D1Statement } from '../functions/api/_lib/security';
import { hashPassword, hmacSha256 } from '../functions/api/_lib/security';

class SqliteStatement implements D1Statement {
  private parameters: unknown[] = [];

  constructor(private readonly database: DatabaseSync, private readonly sql: string) {}

  bind(...values: unknown[]): D1Statement {
    this.parameters = values;
    return this;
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
      if (value === null || typeof value === 'string' || typeof value === 'number' ||
          typeof value === 'bigint' || value instanceof Uint8Array) return value;
      if (typeof value === 'boolean') return value ? 1 : 0;
      throw new TypeError('Unsupported SQLite test binding.');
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

export const POS_TENANT_ID = 'nile-flagship';
export const POS_BRANCH_ID = 'nile-flagship';
export const POS_SECOND_BRANCH_ID = 'nile-branch-2';
export const POS_OTHER_TENANT_ID = 'other-tenant';
export const POS_OWNER_PIN = '654321';
export const POS_MANAGER_PIN = '789012';
export const POS_CASHIER_PIN = '123456';
export const POS_CASHIER_B_PIN = '223344';
export const POS_TEAMLEAD_PIN = '567890';
export const POS_EMPLOYEE_PIN_PEPPER = 'e2e-pos-pin-pepper-at-least-32-characters';
export const POS_SESSION_SECRET = 'e2e-pos-session-secret-at-least-32-characters';

/** Deterministic back-office cookies seeded with the demo data. No real secret. */
export function demoSessionCookie(label: string): string {
  return `nl_session=dashboard-${label}-e2e-session`;
}

function demoSessionTokenHash(label: string): string {
  const token = demoSessionCookie(label).slice('nl_session='.length);
  return createHash('sha256').update(token).digest('hex');
}

export interface SeededProduct {
  id: string;
  name: string;
  nameAr?: string;
  sellPriceMinor: number;
  taxRateBps: number;
  taxInclusive?: boolean;
  costMinor: number;
  currentStock: number;
  category: string;
  unit: string;
  imageUrl?: string;
}

export const POS_PRODUCTS: SeededProduct[] = [
  {
    id: 'juice-01', name: 'Citrus Juice', sellPriceMinor: 250, taxRateBps: 500,
    costMinor: 100, currentStock: 500, category: 'Drinks', unit: 'bottle',
    imageUrl: '/item-images/citrus.svg'
  },
  {
    id: 'bread-01', name: 'Sourdough Bread', nameAr: 'خبز العجين المخمر', sellPriceMinor: 100, taxRateBps: 0,
    costMinor: 40, currentStock: 500, category: 'Bakery', unit: 'loaf'
  },
  {
    id: 'milk-01', name: 'Whole Milk', nameAr: 'حليب كامل الدسم', sellPriceMinor: 300, taxRateBps: 500,
    costMinor: 120, currentStock: 500, category: 'Dairy', unit: 'bottle'
  },
  {
    // Arabic search coverage only. The original three keep their labels in AR.
    id: 'arabic-juice-01', name: 'Arabic Juice', nameAr: 'عصير عربي', sellPriceMinor: 150, taxRateBps: 0,
    costMinor: 60, currentStock: 500, category: 'Drinks', unit: 'bottle'
  }
];

export interface PosBackend {
  sqlite: DatabaseSync;
  env: Record<string, unknown>;
  handle(request: Request): Promise<Response>;
  /** Real HTTP call against the seeded backend; used by tests. */
  call(path: string, init?: RequestInit & { token?: string; overrideToken?: string }): Promise<Response>;
  close(): Promise<void>;
  url: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Wrangler applies each D1 migration inside a transaction. Mirror that here so
 * `PRAGMA defer_foreign_keys` behaves the same as it will in production; running
 * migration SQL in autocommit mode would make deferred constraints immediate.
 */
export function applyMigrationSql(sqlite: DatabaseSync, sql: string): void {
  sqlite.exec('BEGIN');
  try {
    sqlite.exec(sql);
    sqlite.exec('COMMIT');
  } catch (error) {
    try {
      sqlite.exec('PRAGMA defer_foreign_keys = OFF;');
    } catch {
      // The failed statement may have left no pragmas to reset.
    }
    try {
      sqlite.exec('ROLLBACK');
    } catch {
      // The transaction may already have been rolled back by SQLite.
    }
    throw error;
  }
}

/** Applies every migration file in order, exactly once per statement. */
export function applyMigrations(sqlite: DatabaseSync): void {
  // Guard against missing columns for migrations that previously used IF NOT EXISTS.
  // 0001_core.sql already includes email_verified etc. in the users table, so those
  // are NOT listed here. Only columns genuinely absent from the initial schema are guarded.
  const guards = [
    // 0005: time_entry compensation columns (not in 0001_core)
    { table: 'time_entries', column: 'pay_type', sql: "ALTER TABLE time_entries ADD COLUMN pay_type TEXT CHECK (pay_type IN ('hourly','salary'));" },
    { table: 'time_entries', column: 'pay_rate_minor', sql: "ALTER TABLE time_entries ADD COLUMN pay_rate_minor INTEGER CHECK (pay_rate_minor IS NULL OR pay_rate_minor >= 0);" },
    { table: 'time_entries', column: 'pay_period', sql: "ALTER TABLE time_entries ADD COLUMN pay_period TEXT;" },
    { table: 'time_entries', column: 'currency', sql: "ALTER TABLE time_entries ADD COLUMN currency TEXT;" },
    // 0008: plan presentation columns (not in 0001_core)
    { table: 'plans', column: 'popular', sql: "ALTER TABLE plans ADD COLUMN popular INTEGER NOT NULL DEFAULT 0;" },
    { table: 'plans', column: 'badge', sql: "ALTER TABLE plans ADD COLUMN badge TEXT;" },
    { table: 'plans', column: 'ideal_for', sql: "ALTER TABLE plans ADD COLUMN ideal_for TEXT;" },
    // 0010: shift overtime columns (not in 0001_core)
    { table: 'time_entries', column: 'overtime_minutes', sql: "ALTER TABLE time_entries ADD COLUMN overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0);" },
    { table: 'time_entries', column: 'overtime_status', sql: "ALTER TABLE time_entries ADD COLUMN overtime_status TEXT NOT NULL DEFAULT 'none' CHECK (overtime_status IN ('none','requested','approved','rejected'));" },
    { table: 'time_entries', column: 'overtime_requested_at', sql: "ALTER TABLE time_entries ADD COLUMN overtime_requested_at TEXT;" },
    { table: 'time_entries', column: 'overtime_reviewed_by', sql: "ALTER TABLE time_entries ADD COLUMN overtime_reviewed_by TEXT;" },
    { table: 'time_entries', column: 'overtime_reviewed_at', sql: "ALTER TABLE time_entries ADD COLUMN overtime_reviewed_at TEXT;" },
    // 0028: supermarket working-hours metadata (not in 0001_core)
    { table: 'time_entries', column: 'clock_source', sql: "ALTER TABLE time_entries ADD COLUMN clock_source TEXT CHECK (clock_source IN ('web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch'));" },
    { table: 'time_entries', column: 'schedule_id', sql: "ALTER TABLE time_entries ADD COLUMN schedule_id TEXT;" },
    { table: 'time_entries', column: 'scheduled_start', sql: "ALTER TABLE time_entries ADD COLUMN scheduled_start TEXT;" },
    { table: 'time_entries', column: 'scheduled_end', sql: "ALTER TABLE time_entries ADD COLUMN scheduled_end TEXT;" },
    { table: 'time_entries', column: 'late_minutes', sql: "ALTER TABLE time_entries ADD COLUMN late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0);" },
    { table: 'time_entries', column: 'early_minutes', sql: "ALTER TABLE time_entries ADD COLUMN early_minutes INTEGER NOT NULL DEFAULT 0 CHECK (early_minutes >= 0);" },
  ];
  for (const g of guards) {
    // Skip if the table does not exist yet (it will be created by a later migration)
    const tableExistsRow = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='${g.table}'`).get() as { name?: string };
    if (!tableExistsRow || !tableExistsRow.name) {
      continue;
    }
    const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM pragma_table_info('${g.table}') WHERE name = '${g.column}'`).get() as { cnt: number };
    if (row.cnt === 0) {
      sqlite.exec(g.sql);
    }
  }
  for (const file of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(`migrations/${file}`, 'utf8');
    try {
      applyMigrationSql(sqlite, sql);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // "duplicate column name" / "already exists" means the guard already added the
      // column before the migration file ran — that is safe to ignore.
      const isAlreadyApplied = /(?:table|index|view|trigger) \w+ already exists|duplicate column name/i.test(msg);
      if (!isAlreadyApplied) throw err;
    }
  }
}


/**
 * The demo dataset the POS tests run against. Used by the in-process backend,
 * by the migration idempotency check and by the real-D1 runner (which seeds the
 * miniflare SQLite file after `wrangler d1 migrations apply`).
 */
export async function seedDemoData(
  sqlite: DatabaseSync,
  options: { registerOpen?: boolean } = {}
): Promise<void> {
  const registerOpen = options.registerOpen !== false;
  const timestamp = nowIso();
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.prepare(
    `UPDATE plans
     SET max_terminals = 3,
         entitlements_json = json_set(entitlements_json, '$.limits.max_terminals', 3)
     WHERE id = 'plan-starter'`
  ).run();

  const tenant = sqlite.prepare(
    `INSERT INTO tenants
       (id, name, admin_email, admin_phone, city, plan_id, status, currency, timezone, business_type,
        created_at, paid_until, organization_id, is_multi_branch)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 'USD', 'UTC', ?, ?, ?, ?, 1)`
  );
  tenant.run(POS_TENANT_ID, 'Demo Supermarket', 'owner@e2e.test', null, null,
    'plan-starter', 'supermarket', timestamp, '2030-01-01', 'org-nile');
  tenant.run(POS_OTHER_TENANT_ID, 'Other Cafe', 'other@e2e.test', null, null,
    'plan-starter', 'coffee_shop', timestamp, '2030-01-01', 'org-other');
  // The post-insert trigger creates the default branch for each tenant.
  sqlite.prepare(
    'INSERT INTO pos_branches (id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)'
  ).run(POS_SECOND_BRANCH_ID, POS_TENANT_ID, 'Second Branch', timestamp);

  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-owner', 'owner@e2e.test', 'Demo Owner', 'owner', POS_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-manager', 'manager@e2e.test', 'Layla Haddad', 'manager', POS_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-cashier', 'cashier@e2e.test', 'Omar Nasser', 'cashier', POS_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-cashier-b', 'cashier-b@e2e.test', 'Nadia Saleh', 'cashier', POS_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-other', 'owner@other.test', 'Other Owner', 'owner', POS_OTHER_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, ?, 1, ?)`
  ).run('user-teamlead', 'teamlead@e2e.test', 'Supervisor Lane', 'teamlead', POS_TENANT_ID, timestamp);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES (?, ?, ?, 'unchanged', 'unchanged', ?, NULL, 1, ?)`
  ).run('user-platform', 'platform@e2e.test', 'Platform Administrator', 'platform_admin', timestamp);

  const session = sqlite.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  );
  for (const [label, userId] of [
    ['owner', 'user-owner'], ['manager', 'user-manager'], ['teamlead', 'user-teamlead'], ['cashier', 'user-cashier'],
    ['platform', 'user-platform'], ['cafe', 'user-other']
  ] as const) {
    session.run(demoSessionTokenHash(label), userId, timestamp, '2999-01-01T00:00:00.000Z');
  }

  const employees: Array<{ id: string; userId: string; name: string; pin: string; role: string }> = [
    { id: 'emp-owner', userId: 'user-owner', name: 'Demo Owner', pin: POS_OWNER_PIN, role: 'admin' },
    { id: 'emp-manager', userId: 'user-manager', name: 'Layla Haddad', pin: POS_MANAGER_PIN, role: 'manager' },
    { id: 'emp-cashier', userId: 'user-cashier', name: 'Omar Nasser', pin: POS_CASHIER_PIN, role: 'cashier' },
    { id: 'emp-cashier-b', userId: 'user-cashier-b', name: 'Nadia Saleh', pin: POS_CASHIER_B_PIN, role: 'cashier' },
    { id: 'emp-teamlead', userId: 'user-teamlead', name: 'Supervisor Lane', pin: POS_TEAMLEAD_PIN, role: 'teamlead' }
  ];
  for (const employee of employees) {
    const hashed = await hashPassword(employee.pin);
    const lookup = await hmacSha256(POS_EMPLOYEE_PIN_PEPPER, `${POS_TENANT_ID}:${employee.pin}`);
    sqlite.prepare(
      `INSERT INTO employees
         (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role,
          pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'hourly', 0, 'monthly', 'USD', 1, ?, ?)`
    ).run(employee.id, POS_TENANT_ID, POS_BRANCH_ID, employee.userId, employee.name,
      hashed.hash, hashed.salt, lookup, employee.role, timestamp, timestamp);
  }

  sqlite.prepare(
    `INSERT INTO pos_settings
       (tenant_id, require_active_shift, allow_negative_stock, refund_manager_limit_minor,
        max_discount_bps, tax_on_discounted_base)
     VALUES (?, 0, 0, 500, 1000, 1)`
  ).run(POS_TENANT_ID);
  sqlite.prepare(
    `INSERT INTO pos_settings
       (tenant_id, require_active_shift, allow_negative_stock, refund_manager_limit_minor,
        max_discount_bps, tax_on_discounted_base)
     VALUES (?, 0, 1, 0, 1000, 1)`
  ).run(POS_OTHER_TENANT_ID);

  sqlite.prepare(
    `INSERT INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at)
     VALUES ('register-front', ?, ?, 'Front Register', 1, 'user-owner', ?)`
  ).run(POS_TENANT_ID, POS_BRANCH_ID, timestamp);
  if (registerOpen) {
    sqlite.prepare(
      `INSERT INTO pos_register_sessions
         (id, tenant_id, branch_id, register_id, opened_by, opened_at, opening_float_minor, blind_count)
       VALUES ('register-session-front', ?, ?, 'register-front', 'user-owner', ?, 10000, 0)`
    ).run(POS_TENANT_ID, POS_BRANCH_ID, timestamp);
  }

  for (const [index, product] of POS_PRODUCTS.entries()) {
    const barcode = `69000000${String(index + 1).padStart(5, '0')}`;
    sqlite.prepare(
      `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(POS_TENANT_ID, product.id, product.name, product.currentStock,
      JSON.stringify({
        nameEn: product.name,
        nameAr: product.nameAr,
        category: product.category,
        unit: product.unit,
        sku: product.id.toUpperCase(),
        barcode,
        barcodes: [barcode],
        sellPriceMinor: product.sellPriceMinor,
        taxRateBps: product.taxRateBps,
        taxInclusive: product.taxInclusive === true,
        ...(product.imageUrl ? { imageUrl: product.imageUrl } : {}),
        costMinor: product.costMinor,
        currentStock: product.currentStock,
        archived: false
      }),
      timestamp);
  }
}

function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk as Buffer));
    request.on('end', () => resolve(chunks.length ? Buffer.concat(chunks) : undefined));
    request.on('error', reject);
  });
}

async function toFetchRequest(request: IncomingMessage, fallbackOrigin: string): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) headers.set(name, value.join(', '));
    else if (value !== undefined) headers.set(name, value);
  }
  const origin = headers.get('origin') || fallbackOrigin;
  const raw = request.method === 'GET' || request.method === 'HEAD' ? undefined : await readBody(request);
  return new Request(`${origin}${request.url ?? '/'}`, {
    method: request.method,
    headers,
    body: raw ? new Uint8Array(raw) : undefined
  });
}

function writeResponse(response: Response, target: ServerResponse): Promise<void> {
  target.statusCode = response.status;
  for (const [name, value] of response.headers.entries()) {
    if (name.toLowerCase() === 'set-cookie') continue;
    target.setHeader(name, value);
  }
  const cookieReader = response.headers as unknown as { getSetCookie?: () => string[] };
  const cookies = cookieReader.getSetCookie?.() ?? [];
  if (cookies.length) target.setHeader('set-cookie', cookies);
  return response.arrayBuffer().then(buffer => {
    target.end(Buffer.from(buffer));
  });
}

export async function createPosBackend(
  options: { registerOpen?: boolean } = {}
): Promise<PosBackend> {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  await seedDemoData(sqlite, options);
  const db = new SqliteD1(sqlite);
  const env: Record<string, unknown> = {
    DB: db,
    EMPLOYEE_PIN_PEPPER: POS_EMPLOYEE_PIN_PEPPER,
    POS_SESSION_SECRET: POS_SESSION_SECRET,
    BOOTSTRAP_ADMIN_EMAIL: 'platform@e2e.test',
    BOOTSTRAP_ADMIN_TOKEN: 'e2e-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site'
  };

  const handle = (request: Request) => onRequest({ request, env, params: {} });

  const server = createServer(async (request, response) => {
    try {
      await writeResponse(await handle(await toFetchRequest(request, 'http://127.0.0.1')), response);
    } catch (error) {
      response.statusCode = 500;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'internal_error' }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    sqlite,
    env,
    handle,
    url: baseUrl,
    async call(path, init = {}) {
      const headers = new Headers(init.headers);
      headers.set('origin', baseUrl);
      if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
      if (init.token) headers.set('authorization', `Bearer ${init.token}`);
      if (init.overrideToken) headers.set('x-pos-manager-override', init.overrideToken);
      return fetch(`${baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body
      });
    },
    async close() {
      await new Promise<void>(resolve => server.close(() => resolve()));
      sqlite.close();
    }
  };
}
