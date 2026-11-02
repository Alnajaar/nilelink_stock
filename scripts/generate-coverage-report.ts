/**
 * Builds the localisation coverage report from the Playwright results.
 *
 * Usage: node --import tsx scripts/generate-coverage-report.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RESULTS = join(ROOT, 'test-results', 'i18n-coverage.json');
const OUTPUT = join(ROOT, 'docs', 'i18n-coverage.md');

interface CoverageEntry {
  view: string;
  role: string;
  language: string;
  viewport: string;
  status: 'pass' | 'fail';
  issues: string[];
  screenshot: string;
}

if (!existsSync(RESULTS)) {
  console.error('No Playwright coverage file found. Run `npm run test:e2e` first.');
  process.exit(1);
}

const payload = JSON.parse(readFileSync(RESULTS, 'utf8')) as {
  generatedAt: string;
  entries: CoverageEntry[];
};
const entries = payload.entries;

const roles = [...new Set(entries.map(entry => entry.role))];
const languages = [...new Set(entries.map(entry => entry.language))];
const viewports = [...new Set(entries.map(entry => entry.viewport))];
const views = [...new Set(entries.map(entry => entry.view))];

const key = (entry: Pick<CoverageEntry, 'view' | 'role' | 'language' | 'viewport'>) =>
  `${entry.role}|${entry.language}|${entry.viewport}|${entry.view}`;
const lookup = new Map(entries.map(entry => [key(entry), entry]));

const total = roles.length * languages.length * viewports.length * views.length;
const passed = entries.filter(entry => entry.status === 'pass').length;
const failed = entries.filter(entry => entry.status === 'fail').length;
const missing = total - entries.length;

const lines: string[] = [];
lines.push('# Localisation coverage report');
lines.push('');
lines.push(`Generated: ${payload.generatedAt}`);
lines.push('');
lines.push('| Metric | Value |');
lines.push('| --- | --- |');
lines.push(`| Screens | ${views.length} |`);
lines.push(`| Roles | ${roles.length} (${roles.join(', ')}) |`);
lines.push(`| Languages | ${languages.length} (${languages.join(', ')}) |`);
lines.push(`| Breakpoints | ${viewports.length} (${viewports.join(', ')}) |`);
lines.push(`| Combinations | ${total} |`);
lines.push(`| Passed | ${passed} |`);
lines.push(`| Failed | ${failed} |`);
lines.push(`| Not run | ${missing} |`);
lines.push(
  `| Coverage | ${total ? ((passed / total) * 100).toFixed(1) : '0.0'}% |`
);
lines.push('');

for (const language of languages) {
  lines.push(`## ${language.toUpperCase()}`);
  lines.push('');
  lines.push(`| Screen | ${roles.map(role => role).join(' | ')} |`);
  lines.push(`| --- | ${roles.map(() => '---').join(' | ')} |`);
  for (const view of views) {
    const cells = roles.map(role => {
      const results = viewports.map(viewport => lookup.get(key({ view, role, language, viewport })));
      if (results.some(result => !result)) return 'n/a';
      if (results.every(result => result!.status === 'pass')) return 'pass';
      return 'fail';
    });
    lines.push(`| ${view} | ${cells.join(' | ')} |`);
  }
  lines.push('');
}

const failures = entries.filter(entry => entry.status === 'fail');
if (failures.length) {
  lines.push('## Failures');
  lines.push('');
  lines.push('| Screen | Role | Language | Viewport | Issue |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const failure of failures) {
    lines.push(
      `| ${failure.view} | ${failure.role} | ${failure.language} | ${failure.viewport} | ${failure.issues.join(' ').replace(/\|/g, '/')} |`
    );
  }
  lines.push('');
}

mkdirSync(join(ROOT, 'docs'), { recursive: true });
writeFileSync(OUTPUT, `${lines.join('\n')}\n`, 'utf8');
console.log(`Coverage report written to ${OUTPUT}`);
console.log(`Passed ${passed}/${total} (${total ? ((passed / total) * 100).toFixed(1) : '0'}%)`);
if (failed || missing) process.exitCode = 1;
