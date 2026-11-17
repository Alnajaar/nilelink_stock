import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { POS_EMPLOYEE_PIN_PEPPER } from './e2e-pos-backend';
import { seedLocalAcceptance } from './seed-local-acceptance';
import { LOCAL_ACCEPTANCE_BRANCH_ID, LOCAL_ACCEPTANCE_TENANT_ID } from './seed-local-acceptance';

const root = process.cwd();
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const npmCli = process.env.npm_execpath;
const persist = resolve('.wrangler', 'local-acceptance');
let port = 8788;
const tenantId = LOCAL_ACCEPTANCE_TENANT_ID;
const branchId = LOCAL_ACCEPTANCE_BRANCH_ID;

const bindings = {
  APP_BASE_URL: `http://127.0.0.1:${port}`,
  BOOTSTRAP_ADMIN_EMAIL: 'platform@local.test',
  BOOTSTRAP_ADMIN_TOKEN: 'local-only-bootstrap-token-not-for-any-other-environment',
  BOOTSTRAP_ADMIN_TOTP_SECRET: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  CLOUDFLARE_ACCOUNT_ID: 'local-only-account-placeholder',
  EMPLOYEE_PIN_PEPPER: POS_EMPLOYEE_PIN_PEPPER,
  LICENSE_SIGNING_SECRET: 'local-only-license-signing-secret-not-for-any-other-environment',
  MAIL_FROM: 'NileLink <no-reply@example.invalid>',
  POS_SESSION_SECRET: 'local-only-pos-session-secret-not-for-any-other-environment',
  RESEND_API_KEY: 'local-only-resend-key-not-for-any-other-environment',
  SESSION_TTL_HOURS: '8',
  SUPER_ADMIN_PIN: '246810',
  SUPPORT_EMAIL: 'support@local.test',
  TURNSTILE_SECRET_KEY: 'local-only-turnstile-secret-not-for-any-other-environment',
  TURNSTILE_SITE_KEY: 'local-only-turnstile-site-key'
};

function safeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_API_KEY;
  delete env.CLOUDFLARE_EMAIL;
  return env;
}

function runNode(args: string[], label: string): void {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    env: safeEnvironment()
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status ?? 'signal'})`}.`);
  }
}

function findD1File(directory: string): string | null {
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return null;
  for (const entry of readdirSync(directory)) {
    const candidate = join(directory, entry);
    const info = statSync(candidate);
    if (info.isDirectory()) {
      const found = findD1File(candidate);
      if (found) return found;
    } else if (entry.endsWith('.sqlite') && entry !== 'metadata.sqlite') {
      return candidate;
    }
  }
  return null;
}

function localAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap(entries =>
    (entries ?? [])
      .filter(entry => entry.family === 'IPv4' && !entry.internal && /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(entry.address))
      .map(entry => `http://${entry.address}:${port}`)
  );
}

function reservePort(candidate: number): Promise<number | null> {
  return new Promise(resolvePort => {
    const server = createServer();
    server.once('error', () => resolvePort(null));
    server.listen(candidate, '0.0.0.0', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => resolvePort(null));
        return;
      }
      server.close(error => resolvePort(error ? null : address.port));
    });
  });
}

async function availablePort(): Promise<number> {
  const preferred = Number(process.env.LOCAL_ACCEPTANCE_PORT) || 8788;
  return await reservePort(preferred) ?? await reservePort(0) ?? (() => { throw new Error('Could not reserve a local port.'); })();
}

async function waitForHealthyWorker(worker: ReturnType<typeof spawn>): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (worker.exitCode !== null) throw new Error('Local Pages worker exited before becoming healthy.');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      const health = await response.json() as { status?: string };
      if (response.status === 200 && health.status === 'ready') return;
    } catch {
      // The Pages worker may still be starting.
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 500));
  }
  throw new Error('Local /api/health did not become ready within 120 seconds.');
}

async function main(): Promise<void> {
  if (!existsSync(wrangler) || !npmCli || !existsSync(npmCli)) {
    throw new Error('Install project dependencies and run this command through npm.');
  }
  if (process.argv.slice(2).some(argument => argument !== '--reset')) {
    throw new Error('Only the optional --reset flag is supported.');
  }
  port = await availablePort();
  bindings.APP_BASE_URL = `http://127.0.0.1:${port}`;
  const reset = process.argv.includes('--reset');
  if (reset) {
    if (persist !== resolve(root, '.wrangler', 'local-acceptance')) {
      throw new Error('Refusing to reset a path outside the local acceptance D1 directory.');
    }
    rmSync(persist, { recursive: true, force: true });
  }

  console.log('Local-only mode: no --remote flag, no Cloudflare credentials, and D1 data stays in .wrangler/local-acceptance.');
  runNode([
    wrangler, 'd1', 'migrations', 'apply', 'nilelink-stock-production',
    '--local', '--persist-to', persist
  ], 'Local D1 migrations');

  const databaseFile = findD1File(join(persist, 'v3', 'd1'));
  if (!databaseFile) throw new Error('Wrangler did not create its local D1 SQLite file.');
  await seedLocalAcceptance(databaseFile);

  runNode([npmCli, 'run', 'release:build'], 'Release build');

  const workerArgs = [
    wrangler, 'pages', 'dev', 'dist',
    '--ip', '0.0.0.0',
    '--port', String(port),
    '--persist-to', persist
  ];
  for (const [name, value] of Object.entries(bindings)) workerArgs.push('--binding', `${name}=${value}`);
  const worker = spawn(process.execPath, workerArgs, {
    cwd: root,
    stdio: 'inherit',
    env: safeEnvironment()
  });
  try {
    await waitForHealthyWorker(worker);
    console.log('\nLocal acceptance app is ready:');
    console.log(`  http://localhost:${port}`);
    for (const address of localAddresses()) console.log(`  LAN: ${address}`);
    console.log(`  Tenant: ${tenantId} (supermarket), branch: ${branchId}`);
    console.log('  Owner PIN: 654321');
    console.log('  Manager PIN: 789012');
    console.log('  Cashier PIN: 123456');
    console.log('  Reset local-only data: npm run local:acceptance -- --reset');
    console.log('  Stop the server with Ctrl+C. For camera scanning from a phone, use the HTTPS tunnel instructions in docs/LOCAL-ACCEPTANCE.md.');
    await new Promise<void>(resolveExit => worker.once('exit', () => resolveExit()));
  } finally {
    if (worker.exitCode === null && worker.pid) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f'], { encoding: 'utf8' });
      } else {
        worker.kill('SIGTERM');
      }
    }
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Local acceptance startup failed.');
  process.exitCode = 1;
});