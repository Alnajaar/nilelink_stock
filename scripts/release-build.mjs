import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const npmCli = process.env.npm_execpath;
if (!npmCli || !existsSync(npmCli)) {
  console.error('release:build must be run through npm so the project npm CLI is available.');
  process.exit(1);
}
const build = spawnSync(process.execPath, [npmCli, 'run', 'build'], {
  cwd: root,
  stdio: 'inherit'
});

if (build.error) {
  console.error(`release:build could not start the production build: ${build.error.message}`);
  process.exit(1);
}
if (build.status !== 0) {
  console.error(`release:build stopped because the production build exited with ${build.status ?? 'a signal'}.`);
  process.exit(build.status || 1);
}

const requiredFiles = [
  'dist/index.html',
  'dist/manifest.json',
  'dist/manifest.ar.json',
  'dist/_headers',
  'dist/_routes.json',
  'dist/sw.js',
  'dist/registerSW.js',
  'functions/api/[[route]].ts'
];
const missing = requiredFiles.filter(file => !existsSync(resolve(root, file)));

const assetDirectory = resolve(root, 'dist/assets');
const assets = existsSync(assetDirectory) ? readdirSync(assetDirectory) : [];
const hashedAssets = assets.filter(file => /[-.][A-Za-z0-9_-]{8}\.(?:js|css)$/i.test(file));
if (!statSync(assetDirectory, { throwIfNoEntry: false })?.isDirectory() || hashedAssets.length === 0) {
  missing.push('dist/assets/<hashed production assets>');
}

const routeConfig = existsSync(resolve(root, 'dist/_routes.json'));
if (routeConfig) {
  try {
    const config = JSON.parse(readFileSync(resolve(root, 'dist/_routes.json'), 'utf8'));
    if (config.version !== 1 || !Array.isArray(config.include) || !config.include.includes('/api/*')) {
      missing.push('dist/_routes.json configured to include /api/*');
    }
  } catch {
    missing.push('valid dist/_routes.json');
  }
}

const workerRegistration = existsSync(resolve(root, 'dist/registerSW.js'))
  ? readFileSync(resolve(root, 'dist/registerSW.js'), 'utf8')
  : '';
if (!workerRegistration.includes("register('/sw.js'") && !workerRegistration.includes('register("/sw.js"')) {
  missing.push('dist/registerSW.js registering /sw.js');
}

if (missing.length > 0) {
  console.error('release:build failed; required Pages output is missing or invalid:');
  for (const item of [...new Set(missing)]) console.error(`  - ${item}`);
  process.exit(1);
}

console.log(`release:build verified ${hashedAssets.length} hashed asset(s), Pages routes, service worker /sw.js, and root functions/.`);
