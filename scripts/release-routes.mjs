import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const auditPath = resolve('docs/RELEASE-AUDIT.md');
const audit = readFileSync(auditPath, 'utf8');
const match = audit.match(/```release-routes\s*\n([\s\S]*?)\n```/);
if (!match) throw new Error(`No release-routes manifest found in ${auditPath}.`);

const manifest = JSON.parse(match[1]);
if (!Array.isArray(manifest.spa) || !Array.isArray(manifest.api)) {
  throw new Error('Release route manifest must contain spa and api arrays.');
}
for (const route of [...manifest.spa, ...manifest.api]) {
  if (typeof route.path !== 'string' || !route.path.startsWith('/')) {
    throw new Error('Every release route must use an absolute path.');
  }
}
for (const route of manifest.api) {
  if (!['GET', 'HEAD'].includes(route.method) ||
      ![200, 401, 403].includes(route.status)) {
    throw new Error(`API release probes must be safe GET/HEAD requests with expected status 200/401/403: ${route.path}`);
  }
}

export default manifest;
