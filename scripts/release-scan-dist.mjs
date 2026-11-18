import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dist = resolve('dist');
if (!statSync(dist, { throwIfNoEntry: false })?.isDirectory()) {
  console.error('release:scan-dist failed: dist/ does not exist. Run npm run release:build first.');
  process.exit(1);
}

const files = [];
function collect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) collect(path);
    else files.push(path);
  }
}
collect(dist);

const seededPins = ['123456', '789012', '654321', '0000', '1357', '8642', '2468', '426850'];
const checks = [
  ['E2E route', /\/api\/e2e(?:\/|["'`?])/i],
  ['E2E mode', /\bE2E_MODE\b/i],
  ['seeded demo tenant', /Demo Specialty Roastery|Demo Bistro & Coffee|Demo Coffee Roasters|owner@e2e\.test|manager@e2e\.test|cashier@e2e\.test|other@e2e\.test|@e2e\.test/i],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['cloud access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/],
  ['generic API key', /\b(?:sk|rk|pk|api)[-_][A-Za-z0-9_-]{24,}\b/i],
  ['JWT-like token', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['credential assignment', /(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["'][^"' ]{12,}["']/i]
];

const findings = [];
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  const relative = file.slice(dist.length + 1).replaceAll('\\', '/');
  for (const [label, pattern] of checks) {
    if (pattern.test(content)) findings.push({ relative, label });
  }
  for (const pin of seededPins) {
    const literal = new RegExp(`(["'])${pin}\\1`);
    if (literal.test(content)) findings.push({ relative, label: 'exact seeded demo PIN literal' });
  }
}

if (findings.length > 0) {
  console.error(`release:scan-dist failed with ${findings.length} finding(s); matched values are intentionally not printed:`);
  for (const finding of findings) console.error(`  - ${finding.relative}: ${finding.label}`);
  process.exit(1);
}

console.log(`release:scan-dist passed: scanned ${files.length} dist file(s); no E2E markers, seeded demo data/PINs, or secret-looking strings found.`);
