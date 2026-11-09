#!/usr/bin/env node
/**
 * Pre-release local verification: lint + tests + type-check.
 * Exit code 0 only if everything passes.
 */
import { execSync } from 'node:child_process';

const steps = [
  { label: 'TypeScript type-check', cmd: 'npx tsc --noEmit' },
  { label: 'ESLint check', cmd: 'npx eslint --no-error-on-unmatched-pattern src functions scripts tests --max-warnings 0' },
  { label: 'Unit tests', cmd: 'node --import tsx --test tests/security.test.ts tests/cloudflare-api.test.ts tests/geofence-shift.test.ts' }
];

let failed = false;
for (const { label, cmd } of steps) {
  console.log(`\n▶ ${label}`);
  try {
    execSync(cmd, { stdio: 'inherit' });
    console.log(`  ✔ ${label} passed`);
  } catch {
    console.error(`  ✖ ${label} failed`);
    failed = true;
  }
}

if (failed) {
  console.error('\n✖ Release verification failed. Fix the issues above before deploying.');
  process.exit(1);
}
console.log('\n✔ All local checks passed — ready to build.');
