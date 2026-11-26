import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import manifest from './release-routes.mjs';

const root = process.cwd();
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const npmCli = process.env.npm_execpath;
const bindings = {
  POS_SESSION_SECRET: 'local-release-probe-pos-session-not-a-production-secret',
  EMPLOYEE_PIN_PEPPER: 'local-release-probe-employee-pin-not-a-production-secret',
  BOOTSTRAP_ADMIN_EMAIL: 'release-probe@example.invalid',
  BOOTSTRAP_ADMIN_TOKEN: 'local-release-probe-bootstrap-token-not-production',
  BOOTSTRAP_ADMIN_TOTP_SECRET: 'local-release-probe-totp-secret-not-production',
  SUPER_ADMIN_PIN: '582947',
  LICENSE_SIGNING_SECRET: 'local-release-probe-license-signing-not-production',
  MAIL_FROM: 'release-probe@example.invalid',
  RESEND_API_KEY: 'local-release-probe-mail-provider-not-production',
  TURNSTILE_SECRET_KEY: 'local-release-probe-turnstile-secret-not-production',
  TURNSTILE_SITE_KEY: 'local-release-probe-turnstile-site-not-production'
};
const sensitiveBindingValues = Object.values(bindings);

function fail(message, output = '') {
  console.error(`release:verify-local failed: ${message}`);
  const safeOutput = sensitiveBindingValues.reduce(
    (text, value) => text.replaceAll(value, '[redacted local test binding]'),
    output
  );
  if (safeOutput.trim()) console.error(safeOutput.trim());
  process.exitCode = 1;
}

function runNode(args, timeout = 600_000) {
  return spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, CI: '1' }
  });
}

function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a local verification port.'));
        return;
      }
      const { port } = address;
      server.close(error => error ? reject(error) : resolvePort(port));
    });
  });
}

async function waitForWorker(baseUrl, workerOutput) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (workerOutput.exited) return false;
    try {
      const response = await fetch(`${baseUrl}/api/health`, { redirect: 'manual' });
      if (response.status > 0) return true;
    } catch {
      await new Promise(resolveWait => setTimeout(resolveWait, 500));
    }
  }
  return false;
}

async function stopWorker(worker) {
  if (worker.exitCode !== null) return;
  if (process.platform === 'win32' && worker.pid) {
    spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f'], { encoding: 'utf8' });
  } else {
    worker.kill('SIGTERM');
  }
  await Promise.race([
    new Promise(resolveExit => worker.once('exit', resolveExit)),
    new Promise(resolveWait => setTimeout(resolveWait, 5_000))
  ]);
}

async function removePersistDirectory(directory) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
      return;
    } catch (error) {
      if (attempt === 5 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error?.code)) throw error;
      await new Promise(resolveWait => setTimeout(resolveWait, 500));
    }
  }
}

async function main() {
  if (!existsSync(wrangler)) {
    fail('Wrangler is missing; install the locked project dependencies first.');
    return;
  }
  if (!npmCli || !existsSync(npmCli)) {
    fail('npm CLI path is missing; start verification with npm run.');
    return;
  }

  console.log('=== Build and validate the release output ===');
  const build = spawnSync(process.execPath, [npmCli, 'run', 'release:build'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CI: '1' }
  });
  if (build.error || build.status !== 0) {
    fail('release:build could not run or failed.');
    return;
  }

  const persist = mkdtempSync(join(tmpdir(), 'nilelink-release-verify-'));
  let worker;
  let workerLog = '';
  try {
    const migration = runNode([
      wrangler, 'd1', 'migrations', 'apply', 'nilelink-stock-production',
      '--local', '--persist-to', persist
    ]);
    const migrationOutput = `${migration.stdout ?? ''}${migration.stderr ?? ''}`;
    if (migration.error || migration.status !== 0) {
      fail('local D1 migration application failed.', migrationOutput);
      return;
    }
    const migrationFiles = [...migrationOutput.matchAll(/\b\d{4}_[a-z0-9_]+\.sql\b/g)]
      .map(match => match[0]);
    const expectedMigrations = manifest.migrations;
    const appliedMigrations = new Set(migrationFiles);
    if (appliedMigrations.size !== expectedMigrations.length ||
        expectedMigrations.some(file => !appliedMigrations.has(file))) {
      fail(`expected all ${expectedMigrations.length} manifest migrations to apply; Wrangler reported ${appliedMigrations.size}.`,
        migrationOutput);
      return;
    }
    console.log(`Local D1 migrations applied: ${appliedMigrations.size}/${expectedMigrations.length}`);

    const port = await availablePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    worker = spawn(process.execPath, [
      wrangler, 'pages', 'dev', 'dist',
      '--ip', '127.0.0.1',
      '--port', String(port),
      '--persist-to', persist,
      ...Object.entries(bindings).flatMap(([name, value]) => ['--binding', `${name}=${value}`])
    ], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: '1' }
    });
    const outputState = { exited: false };
    worker.stdout?.on('data', chunk => { workerLog += String(chunk); });
    worker.stderr?.on('data', chunk => { workerLog += String(chunk); });
    worker.once('exit', () => { outputState.exited = true; });
    if (!await waitForWorker(baseUrl, outputState)) {
      fail('wrangler pages dev did not become ready against the isolated local D1.', workerLog);
      return;
    }

    console.log('\n=== Verify SPA routes ===');
    let failed = false;
    for (const route of manifest.spa) {
      try {
        const response = await fetch(new URL(route.path, baseUrl), { redirect: 'manual' });
        const body = await response.text();
        const isAppShell = response.headers.get('content-type')?.includes('text/html') &&
          body.includes('id="root"');
        const ok = response.status === route.status && isAppShell;
        console.log(`${ok ? 'PASS' : 'FAIL'} ${route.method ?? 'GET'} ${route.path} -> ${response.status}${isAppShell ? ' (SPA)' : ''}`);
        if (!ok) failed = true;
      } catch {
        console.log(`FAIL GET ${route.path} -> request error`);
        failed = true;
      }
    }

    console.log('\n=== Verify API routes ===');
    for (const route of manifest.api) {
      try {
        const response = await fetch(new URL(route.path, baseUrl), {
          method: route.method,
          redirect: 'manual',
          headers: { Accept: 'application/json' }
        });
        const contentType = response.headers.get('content-type') || '';
        const body = await response.text();
        const isJson = contentType.includes('application/json');
        const isAppShell = body.includes('id="root"') || body.includes('<div id="root"');
        const ok = response.status === route.status && isJson && !isAppShell;
        console.log(`${ok ? 'PASS' : 'FAIL'} ${route.method} ${route.path} -> ${response.status}${isJson ? ' (JSON)' : ' (non-JSON)'}`);
        if (!ok) failed = true;
      } catch {
        console.log(`FAIL ${route.method} ${route.path} -> request error`);
        failed = true;
      }
    }

    if (failed) {
      fail('one or more route checks returned an unexpected status, HTML shell, or non-JSON API response.', workerLog);
      return;
    }
    console.log('\nrelease:verify-local passed: every manifest SPA and API route returned its expected response.');
  } finally {
    if (worker) await stopWorker(worker);
    await removePersistDirectory(persist);
  }
}

main().catch(error => {
  fail(error instanceof Error ? error.message : 'unexpected local verification error.');
});
