import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const steps = [
  ['TypeScript', ['run', 'lint']],
  ['unit and API tests', ['test']],
  ['i18n coverage', ['run', 'check:i18n']],
  ['migration idempotency', ['run', 'check:migrations']],
  ['real workerd HTTP tests', ['run', 'test:http:workerd']],
  ['POS Playwright suite', ['run', 'test:pos:e2e']],
  ['release build', ['run', 'release:build']],
  ['local Pages + D1 route verification', ['run', 'release:verify-local']],
  ['production bundle scan', ['run', 'release:scan-dist']]
];
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error('predeploy must be run through npm so the project npm CLI is available.');
  process.exit(1);
}
const workerdPersist = mkdtempSync(join(tmpdir(), 'nilelink-predeploy-workerd-'));
let failedCode = 0;

try {
  for (let index = 0; index < steps.length; index += 1) {
    const [label, args] = steps[index];
    console.log(`\n=== predeploy ${index + 1}/${steps.length}: ${label} ===`);
    const result = spawnSync(process.execPath, [npmCli, ...args], {
      cwd: resolve('.'),
      stdio: 'inherit',
      env: {
        ...process.env,
        CI: '1',
        POS_D1_PERSIST: workerdPersist
      }
    });
    if (result.error || result.status !== 0) {
      failedCode = result.status || 1;
      console.error(`\npredeploy FAILED at ${label}${result.error ? `: ${result.error.message}` : ` (exit ${result.status ?? 'signal'})`}.`);
      break;
    }
  }
} finally {
  try {
    rmSync(workerdPersist, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  } catch (error) {
    console.error(`predeploy could not clean its isolated local workerd database: ${error.message}`);
    failedCode = failedCode || 1;
  }
}

if (failedCode) process.exit(failedCode);
console.log('\npredeploy PASSED: every required local release check completed successfully.');
