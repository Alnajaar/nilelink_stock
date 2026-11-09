#!/usr/bin/env node
/**
 * Production build script: runs vite build and reports output.
 */
import { execSync } from 'node:child_process';

console.log('▶ Building production bundle…');
try {
  execSync('npx vite build', { stdio: 'inherit' });
  console.log('\n✔ Production build succeeded.');
} catch {
  console.error('\n✖ Production build failed.');
  process.exit(1);
}
