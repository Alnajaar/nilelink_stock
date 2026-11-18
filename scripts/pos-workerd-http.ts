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
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  POS_EMPLOYEE_PIN_PEPPER,
  POS_SESSION_SECRET,
  seedDemoData
} from './e2e-pos-backend';

const WRANGLER_BIN = resolve('node_modules/wrangler/bin/wrangler.js');
const VITE_BIN = resolve('node_modules/vite/bin/vite.js');
const PERSIST = resolve(process.env.POS_D1_PERSIST ?? '.wrangler/workerd-http');
const DATABASE = 'nilelink-stock-production';
const PORT = Number(process.env.POS_WORKERD_PORT ?? 8788);
const BASE_URL = `http://127.0.0.1:${PORT}`;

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
  } finally {
    stopWorker();
  }
}

void main();
