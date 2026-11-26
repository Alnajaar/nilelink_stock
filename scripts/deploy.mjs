import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const confirmationIndex = args.indexOf('--confirm');
const branch = confirmationIndex >= 0 ? args[confirmationIndex + 1] : '';
if (confirmationIndex < 0 || !branch || branch.startsWith('--') || args.length !== 2) {
  console.error('Refusing to deploy without an explicit confirmation argument.');
  console.error('Usage: npm run deploy -- --confirm <branch>');
  process.exit(2);
}
if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.startsWith('-')) {
  console.error('Refusing to deploy: branch name contains unsupported characters.');
  process.exit(2);
}

const root = resolve('.');
const wranglerConfig = readFileSync(resolve(root, 'wrangler.toml'), 'utf8');
const projectName = wranglerConfig.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
if (!projectName) {
  console.error('Refusing to deploy: could not read the Pages project name from wrangler.toml.');
  process.exit(2);
}

const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
if (status.error || status.status !== 0) {
  console.error('Refusing to deploy: could not verify that the checkout is clean.');
  process.exit(2);
}
if (status.stdout?.trim()) {
  console.error('Refusing to deploy: the checkout has uncommitted or untracked changes.');
  console.error('Commit or remove the changes, then rerun the release gates before deploying.');
  process.exit(2);
}
const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
const commit = head.stdout?.trim() ?? '';
if (head.error || head.status !== 0 || !/^[0-9a-f]{7,40}$/.test(commit)) {
  console.error('Refusing to deploy: could not resolve the HEAD commit for deployment provenance.');
  process.exit(2);
}

const exactCommand = `npx wrangler pages deploy dist --project-name ${projectName} --branch ${branch} --commit-hash ${commit}`;
console.log(`Project root: ${root}`);
console.log(`Confirmed deployment command: ${exactCommand}`);
if (process.env.npm_lifecycle_event !== 'deploy') {
  console.error('Refusing to deploy: invoke through `npm run deploy` so the release gates belong to this command.');
  process.exit(2);
}
console.log('Release gates must have passed; running the confirmed deployment.');

const wrangler = resolve(root, 'node_modules/wrangler/bin/wrangler.js');
const deployed = spawnSync(process.execPath, [
  wrangler, 'pages', 'deploy', 'dist',
  '--project-name', projectName,
  '--branch', branch,
  '--commit-hash', commit
], { cwd: root, stdio: 'inherit', env: { ...process.env, CI: '1' } });
if (deployed.error || deployed.status !== 0) {
  console.error(`Deployment command failed${deployed.error ? `: ${deployed.error.message}` : ` (exit ${deployed.status ?? 'signal'})`}.`);
  process.exit(deployed.status || 1);
}
