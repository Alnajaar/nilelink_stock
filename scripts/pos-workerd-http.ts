/**
 * `npm run test:http:workerd`
 *
 * Runs the POS HTTP scenario against the real runtime instead of node:sqlite:
 *
 *   1. wipes `.wrangler/workerd-http` and applies every migration with
 *      `wrangler d1 migrations apply --local`;
 *   2. seeds the miniflare SQLite file the D1 binding uses (same seed the
 *      in-process backend uses, so the two runs are comparable);
 *   3. builds the app and boots `wrangler pages dev dist`;
 *   4. runs `tests/pos-http.test.ts` with POS_HTTP_BASE_URL pointed at the
 *      worker, which makes the shared scenario talk to workerd + D1;
 *   5. stops the worker and reports the test exit code.
 *
 * Database assertions in the scenario go through `wrangler d1 execute --local`
 * against the same persist directory.
 *
 * Every process is started as `node <entry>.js` with an argument array: the
 * workspace path contains a space, and shell quoting through cmd.exe mangled
 * it. wrangler is a pinned devDependency so the run does not depend on npx.
 */
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../functions/api/_lib/security';
import {
  POS_BRANCH_ID,
  POS_CASHIER_PIN,
  POS_EMPLOYEE_PIN_PEPPER,
  POS_MANAGER_PIN,
  POS_SESSION_SECRET,
  POS_TENANT_ID,
  seedDemoData
} from './e2e-pos-backend';

const WRANGLER_BIN = resolve('node_modules/wrangler/bin/wrangler.js');
const VITE_BIN = resolve('node_modules/vite/bin/vite.js');
const PERSIST = resolve(process.env.POS_D1_PERSIST ?? '.wrangler/workerd-http');
const DATABASE = 'nilelink-stock-production';
const PORT = Number(process.env.POS_WORKERD_PORT ?? 8788);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const LOAD_SALES = Math.max(0, Math.floor(Number(process.env.POS_LOAD_SALES ?? 0) || 0));
const LOAD_STOCK = 1_000_000;
const REGISTER_SESSION_ID = 'register-session-front';
const METER_DEVICE_ID = 'meter-device';
const METER_PASSWORD = 'CorrectHorseBatteryStaple1!';

interface MeterTotals {
  rowsRead: number;
  rowsWritten: number;
  statements: number;
}

function emptyTotals(): MeterTotals {
  return { rowsRead: 0, rowsWritten: 0, statements: 0 };
}

function addMeteredResponse(totals: MeterTotals, response: Response): void {
  for (const [header, key] of [
    ['x-d1-rows-read', 'rowsRead'],
    ['x-d1-rows-written', 'rowsWritten'],
    ['x-d1-statements', 'statements']
  ] as const) {
    const value = Number(response.headers.get(header) ?? 0);
    if (!Number.isFinite(value)) throw new Error(`${header} was not numeric`);
    totals[key] += value;
  }
}

function requireMeterHeaders(response: Response, label: string): void {
  if (!response.headers.has('x-d1-rows-written')) {
    throw new Error(`${label} did not return D1 metering headers; check POS_METER_D1`);
  }
}

async function meteredFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('origin', BASE_URL);
  headers.set('connection', 'close');
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return fetch(`${BASE_URL}${path}`, { ...init, headers });
}

async function signIn(pin: string): Promise<{ token: string; response: Response }> {
  const response = await meteredFetch('/api/pos/pin-session', {
    method: 'POST',
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin })
  });
  requireMeterHeaders(response, 'pin-session');
  if (response.status !== 201) {
    throw new Error(`PIN sign-in failed with ${response.status}: ${await response.text()}`);
  }
  return { token: (await response.json() as { token: string }).token, response };
}

function saleBody(sequence: number) {
  return {
    tenantId: POS_TENANT_ID,
    branchId: POS_BRANCH_ID,
    registerSessionId: REGISTER_SESSION_ID,
    saleId: crypto.randomUUID(),
    deviceId: METER_DEVICE_ID,
    deviceSequence: sequence,
    expectedTotalMinor: 678,
    lines: [
      { itemId: 'juice-01', quantityMilli: 1_000 },
      { itemId: 'bread-01', quantityMilli: 1_000 },
      { itemId: 'milk-01', quantityMilli: 1_000 }
    ],
    payments: [{ method: 'cash', amountMinor: 678, tenderedMinor: 1_000 }]
  };
}

async function postMeteredSale(token: string, sequence: number): Promise<Response> {
  return meteredFetch('/api/pos/sales', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(saleBody(sequence))
  });
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

function step(title: string): void {
  console.log(`\n=== ${title}`);
}

function fail(message: string, output = ''): never {
  console.error(`\n✗ ${message}`);
  if (output.trim()) console.error(output.trim());
  process.exit(1);
}

function runNode(
  args: string[],
  timeout = 600_000,
  env: NodeJS.ProcessEnv = process.env
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, args, {
    encoding: 'utf8', cwd: process.cwd(), timeout, env
  });
}

function requireBinaries(): void {
  for (const [label, path] of [['wrangler', WRANGLER_BIN], ['vite', VITE_BIN]] as const) {
    if (!existsSync(path)) {
      fail(`${label} is missing at ${path}. Run \`npm install\` (wrangler is a pinned devDependency).`);
    }
  }
}

function findD1DatabaseFile(directory: string): string | null {
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return null;
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    const info = statSync(full);
    if (info.isDirectory()) {
      const found = findD1DatabaseFile(full);
      if (found) return found;
    } else if (entry.endsWith('.sqlite') && entry !== 'metadata.sqlite') {
      return full;
    }
  }
  return null;
}

async function waitForWorker(deadlineMs: number): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    try {
      const response = await fetch(`${BASE_URL}/api/pos/catalog`, { redirect: 'manual' });
      if (response.status > 0) return response.status;
    } catch {
      // Not listening yet.
    }
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
  return 0;
}

async function main(): Promise<void> {
  requireBinaries();

  step('1/5 Reset the local D1 state');
  rmSync(PERSIST, { recursive: true, force: true });
  console.log(`   cleared ${PERSIST}`);

  step('2/5 Apply every migration to real D1');
  const migrate = runNode([
    WRANGLER_BIN, 'd1', 'migrations', 'apply', DATABASE,
    '--local', '--persist-to', PERSIST
  ]);
  const migrateOutput = `${migrate.stdout ?? ''}${migrate.stderr ?? ''}`;
  if (migrate.status !== 0) fail('migrations failed on a real D1 database', migrateOutput);
  const appliedFiles = new Set(migrateOutput.match(/\d{4}_[a-z0-9_]+\.sql/g) ?? []);
  console.log(`   migrations applied: ${appliedFiles.size}`);

  step('3/5 Seed the demo tenant into the D1 SQLite file');
  const databaseFile = findD1DatabaseFile(join(PERSIST, 'v3', 'd1'));
  if (!databaseFile) fail('no D1 SQLite file was created by the migration step');
  const sqlite = new DatabaseSync(databaseFile);
  try {
    await seedDemoData(sqlite, { registerOpen: true });
    if (LOAD_SALES > 0) {
      sqlite.exec(`
        UPDATE inventory_items
           SET current_stock = ${LOAD_STOCK},
               data_json = json_set(data_json, '$.currentStock', ${LOAD_STOCK})
         WHERE tenant_id = '${POS_TENANT_ID}';
        INSERT INTO time_entries
          (id, tenant_id, employee_id, branch_id, clock_in, clock_out, break_minutes,
           notes, status, created_at, updated_at)
        VALUES ('metering-shift-cashier', '${POS_TENANT_ID}', 'emp-cashier', '${POS_BRANCH_ID}',
                '2000-01-01T00:00:00.000Z', NULL, 0, '', 'open',
                '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
      `);
      const credentials = await hashPassword(METER_PASSWORD);
      sqlite.prepare(
        'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?'
      ).run(credentials.hash, credentials.salt, 'user-owner');
      console.log(`   metering stock set to ${LOAD_STOCK} units/item; cashier shift opened; owner password seeded`);
    }
  } finally {
    sqlite.close();
  }
  console.log(`   seeded ${databaseFile}`);

  step('4/5 Build and boot wrangler pages dev');
  const build = runNode([VITE_BIN, 'build']);
  const buildOutput = `${build.stdout ?? ''}${build.stderr ?? ''}`;
  if (build.status !== 0) fail('vite build failed', buildOutput);
  console.log('   build ok');

  const worker = spawn(process.execPath, [
    WRANGLER_BIN, 'pages', 'dev', 'dist',
    '--port', String(PORT),
    '--persist-to', PERSIST,
    '--binding', `POS_SESSION_SECRET=${POS_SESSION_SECRET}`,
    '--binding', `EMPLOYEE_PIN_PEPPER=${POS_EMPLOYEE_PIN_PEPPER}`,
    '--binding', 'ALLOW_INSECURE_AUTH=1',
    '--binding', 'POS_METER_D1=1',
    '--binding', 'BOOTSTRAP_ADMIN_EMAIL=platform@e2e.test',
    '--binding', 'BOOTSTRAP_ADMIN_TOKEN=e2e-bootstrap-token-that-is-long-enough-32'
  ], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } });

  let workerOutput = '';
  worker.stdout?.on('data', chunk => { workerOutput += String(chunk); });
  worker.stderr?.on('data', chunk => { workerOutput += String(chunk); });

  const stopWorker = () => {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f'], { encoding: 'utf8' });
    } else {
      worker.kill('SIGTERM');
    }
  };

  try {
    const status = await waitForWorker(180_000);
    if (status === 0) fail('the worker never answered on /api/pos/catalog', workerOutput);
    console.log(`   worker answered /api/pos/catalog with ${status}`);

    if (LOAD_SALES > 0) {
      step(`5/5 Measure real D1 meta over ${LOAD_SALES} sales`);

      const cashierSignIn = await signIn(POS_CASHIER_PIN);
      const cashierToken = cashierSignIn.token;
      const login = emptyTotals();
      addMeteredResponse(login, cashierSignIn.response);

      const emailLoginResponse = await meteredFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'owner@e2e.test', password: METER_PASSWORD })
      });
      requireMeterHeaders(emailLoginResponse, 'email login');
      if (emailLoginResponse.status !== 200) {
        throw new Error(`Email login failed with ${emailLoginResponse.status}: ${await emailLoginResponse.text()}`);
      }
      const emailLogin = emptyTotals();
      addMeteredResponse(emailLogin, emailLoginResponse);

      const legacyPinResponse = await meteredFetch('/api/auth/pin', {
        method: 'POST',
        body: JSON.stringify({ tenantId: POS_TENANT_ID, pin: POS_CASHIER_PIN })
      });
      requireMeterHeaders(legacyPinResponse, 'legacy PIN login');
      if (legacyPinResponse.status !== 200) {
        throw new Error(`Legacy PIN login failed with ${legacyPinResponse.status}: ${await legacyPinResponse.text()}`);
      }
      const legacyPinLogin = emptyTotals();
      addMeteredResponse(legacyPinLogin, legacyPinResponse);

      const catalogPath = `/api/pos/catalog?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&registerSessionId=${REGISTER_SESSION_ID}`;
      const catalogHeaders = { authorization: `Bearer ${cashierToken}` };
      const catalogColdResponse = await meteredFetch(catalogPath, { headers: catalogHeaders });
      requireMeterHeaders(catalogColdResponse, 'catalog cold');
      if (catalogColdResponse.status !== 200) {
        throw new Error(`Catalog failed with ${catalogColdResponse.status}: ${await catalogColdResponse.text()}`);
      }
      const catalogCold = emptyTotals();
      addMeteredResponse(catalogCold, catalogColdResponse);

      const catalogWarmResponse = await meteredFetch(catalogPath, { headers: catalogHeaders });
      requireMeterHeaders(catalogWarmResponse, 'catalog warm');
      const catalogWarm = emptyTotals();
      addMeteredResponse(catalogWarm, catalogWarmResponse);

      const firstSaleResponse = await postMeteredSale(cashierToken, 1);
      requireMeterHeaders(firstSaleResponse, 'first sale');
      if (firstSaleResponse.status !== 201) {
        throw new Error(`First sale failed with ${firstSaleResponse.status}: ${await firstSaleResponse.text()}`);
      }
      const firstSale = emptyTotals();
      addMeteredResponse(firstSale, firstSaleResponse);
      const sales = emptyTotals();
      addMeteredResponse(sales, firstSaleResponse);

      for (let sequence = 2; sequence <= LOAD_SALES; sequence += 1) {
        const response = await postMeteredSale(cashierToken, sequence);
        requireMeterHeaders(response, `sale ${sequence}`);
        if (response.status !== 201) {
          throw new Error(`Sale ${sequence} failed with ${response.status}: ${await response.text()}`);
        }
        addMeteredResponse(sales, response);
        if (sequence % 100 === 0) {
          console.log(`   ${sequence}/${LOAD_SALES} sales, ${sales.rowsWritten} rows written, ${sales.rowsRead} rows read`);
        }
      }

      const managerSignIn = await signIn(POS_MANAGER_PIN);
      const managerLogin = emptyTotals();
      addMeteredResponse(managerLogin, managerSignIn.response);
      const date = new Date().toISOString().slice(0, 10);
      const dashboardPath = `/api/pos/dashboard?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&date=${date}`;
      const cashierDashboardResponse = await meteredFetch(dashboardPath, {
        headers: { authorization: `Bearer ${cashierToken}` }
      });
      requireMeterHeaders(cashierDashboardResponse, 'cashier dashboard');
      const cashierDashboard = emptyTotals();
      addMeteredResponse(cashierDashboard, cashierDashboardResponse);

      const managerDashboardResponse = await meteredFetch(dashboardPath, {
        headers: { authorization: `Bearer ${managerSignIn.token}` }
      });
      requireMeterHeaders(managerDashboardResponse, 'manager dashboard');
      const managerDashboard = emptyTotals();
      addMeteredResponse(managerDashboard, managerDashboardResponse);

      const freeWriteBudget = 80_000;
      const report = {
        runtime: 'wrangler pages dev + real D1 (workerd)',
        database: DATABASE,
        sales: LOAD_SALES,
        accounting: 'D1 meta.rows_written / meta.rows_read captured per request by the local metering wrapper',
        pinSignIn: login,
        emailLogin,
        legacyPinLogin,
        catalogCold,
        catalogWarm,
        firstSale,
        allSales: sales,
        rowsWrittenPerSale: rounded(sales.rowsWritten / LOAD_SALES),
        rowsReadPerSale: rounded(sales.rowsRead / LOAD_SALES),
        salesPerDayAtFreeBudget: Math.floor(freeWriteBudget / (sales.rowsWritten / LOAD_SALES)),
        managerSignIn: managerLogin,
        cashierDashboard,
        managerDashboard
      };
      const reportDirectory = resolve(process.env.TEMP || tmpdir(), 'opencode');
      mkdirSync(reportDirectory, { recursive: true });
      const reportPath = join(reportDirectory, 'stocksystem-d1-capacity.json');
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      console.log(JSON.stringify(report, null, 2));
      console.log(`\n✓ D1 capacity report saved to ${reportPath}`);
    } else {
      step('5/5 Run the POS HTTP scenario against workerd + D1');
      const suite = runNode(
        ['--import', 'tsx', '--test', 'tests/pos-http-workerd.test.ts'],
        900_000,
        {
          ...process.env,
          POS_HTTP_BASE_URL: BASE_URL,
          POS_D1_PERSIST: PERSIST,
          POS_D1_DATABASE: DATABASE
        }
      );
      const suiteOutput = `${suite.stdout ?? ''}${suite.stderr ?? ''}`;
      console.log(suiteOutput.trim());
      if (suite.status !== 0) {
        console.error('\n--- worker log (tail) ---');
        console.error(workerOutput.split('\n').slice(-40).join('\n'));
        fail('the POS HTTP scenario failed on workerd + D1');
      }
      console.log('\n✓ POS HTTP scenario passed on wrangler pages dev + real D1');
    }
  } finally {
    stopWorker();
  }
}

void main();
