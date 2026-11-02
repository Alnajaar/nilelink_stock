import manifest from './release-routes.mjs';

const rawUrl = process.argv[2];
if (!rawUrl) {
  console.error('Usage: npm run release:verify-url -- https://your-live-site.example');
  process.exit(2);
}

let baseUrl;
try {
  baseUrl = new URL(rawUrl);
} catch {
  console.error('release:verify-url requires a valid absolute URL.');
  process.exit(2);
}
if (baseUrl.protocol !== 'https:' &&
    !(baseUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(baseUrl.hostname))) {
  console.error('release:verify-url requires HTTPS (HTTP is allowed only for localhost).');
  process.exit(2);
}

baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, '') || '/';
baseUrl.search = '';
baseUrl.hash = '';
let failed = false;

console.log(`Read-only release route verification: ${baseUrl.origin}`);
console.log('\n=== Verify SPA routes ===');
for (const route of manifest.spa) {
  try {
    const response = await fetch(new URL(route.path, baseUrl), { redirect: 'manual' });
    const body = await response.text();
    const isAppShell = response.headers.get('content-type')?.includes('text/html') &&
      body.includes('id="root"');
    const ok = response.status === route.status && isAppShell;
    console.log(`${ok ? 'PASS' : 'FAIL'} GET ${route.path} -> ${response.status}${isAppShell ? ' (SPA)' : ''}`);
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
    const isJson = (response.headers.get('content-type') || '').includes('application/json');
    const body = await response.text();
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
  console.error('\nrelease:verify-url failed: at least one route returned an unexpected status or response type.');
  process.exit(1);
}
console.log('\nrelease:verify-url passed: every manifest SPA and API route returned its expected response.');
