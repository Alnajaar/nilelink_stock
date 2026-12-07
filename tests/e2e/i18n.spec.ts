/**
 * Deterministic localisation E2E coverage.
 *
 * Every screen of the app is visited by every role, in both languages, at
 * every breakpoint. A screen fails when it:
 *   - scrolls horizontally,
 *   - clips text,
 *   - shows the wrong document direction,
 *   - throws in the browser console,
 *   - still shows mostly Latin copy while the interface is in Arabic.
 *
 * The run also drops a screenshot per combination and writes a machine
 * readable coverage file that `scripts/generate-coverage-report.ts` turns into
 * `docs/i18n-coverage.md`.
 */
import { test, expect, type APIRequestContext, type ConsoleMessage, type Page } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VIEW_PERMISSIONS } from '../../shared/permissions';

const ROLES = [
  { id: 'owner', label: 'Owner' },
  { id: 'manager', label: 'Manager' },
  { id: 'employee', label: 'Employee' },
  { id: 'platform_admin', label: 'Platform admin' }
] as const;

const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'ar', label: 'Arabic' }
] as const;

const VIEWPORTS = [
  { id: 'mobile', label: '360x740', width: 360, height: 740 },
  { id: 'tablet', label: '768x1024', width: 768, height: 1024 },
  { id: 'desktop', label: '1280x900', width: 1280, height: 900 }
] as const;

const VIEWS = Object.keys(VIEW_PERMISSIONS) as (keyof typeof VIEW_PERMISSIONS)[];

/** Latin copy that may legitimately stay on an Arabic screen. */
const LATIN_ALLOW_LIST = new Set([
  'nile', 'link', 'nileLink', 'nilelink', 'stock', 'barstock',
  'whatsapp', 'excel', 'csv', 'pdf', 'xlsx', 'sku', 'api', 'ai', 'pin', 'qr',
  'pwa', 'usd', 'eur', 'gbp', 'aed', 'sar', 'egp', 'cairo', 'tajawal',
  'hmac-sha256', 'mrr', 'landing', 'cloudflare',
  'enterprise', 'os', 'saas', 'web', 'push', 'pro', 'starter', 'lifetime',
  'tonight', 'b2b', 'b2c', 'faq', 'url', 'http', 'https', 'com', 'org', 'net',
  'io', 'test', 'example', 'indexeddb', 'localstorage', 'service', 'worker',
  'offline', 'demo', 'mode', 'debug', 'dev',
  'microsoft', 'apple', 'numbers', 'cafiza', 'libreoffice', 'sheets', 'google',
  'hmac', 'sha256', 'en', 'ar', 'core', 'ewma'
]);

const LATIN_ALLOW_PATTERNS = [
  /^NL-[\w-]+$/i,
  /^BSK2?-[\w-]+$/i,
  /^DEMO-[\w-]+$/i,
  /^[\w.+-]+@[\w.-]+\.\w{2,}$/,
  /^\+?[\d\s()-]{7,}$/,
  /^v?\d+(\.\d+)*$/,
  /^\d{4}-\d{2}-\d{2}$/,
  /^[A-Z0-9]{3,}-[A-Z0-9-]+$/
];

/**
 * Every word the English bundle uses. A Latin word that appears on an Arabic
 * screen and is part of this set is untranslated interface copy; a word that
 * is not part of it is the tenant's own data.
 */
const ENGLISH_WORDS = new Set<string>(loadEnglishWords());

function loadEnglishWords(): string[] {
  const dir = join(process.cwd(), 'locales', 'en');
  const words: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    const bundle = JSON.parse(readFileSync(join(dir, entry), 'utf8')) as Record<string, string>;
    for (const value of Object.values(bundle)) {
      for (const word of value.match(/[A-Za-z][A-Za-z0-9'-]{2,}/g) ?? []) {
        words.push(word.toLowerCase());
      }
    }
  }
  return words;
}

/** Screens that show server-side data which is not part of the translation. */
const RATIO_EXEMPT_VIEWS = new Set<string>([]);

/** How many distinct untranslated words a screen may carry before it fails. */
const UNTRANSLATED_WORD_LIMIT = 2;

/**
 * Words that come from the tenant's own data. A cafe names itself and its
 * products, so those words are never translated.
 */
const DATA_WORD_LIMIT = 2;

function wordsOf(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    for (const word of value.match(/[A-Za-z][A-Za-z0-9'-]{2,}/g) ?? []) {
      into.add(word.toLowerCase());
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) wordsOf(entry, into);
    return;
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) wordsOf(entry, into);
  }
}

/** Collects the words of the data the tenant owns. */
async function collectTenantWords(request: APIRequestContext, baseURL: string): Promise<Set<string>> {
  const words = new Set<string>();
  const endpoints = [
    '/api/tenants',
    '/api/inventory',
    '/api/workforce/employees',
    '/api/suppliers',
    '/api/pos/dashboard?tenantId=nile-flagship&branchId=nile-flagship'
  ];
  for (const endpoint of endpoints) {
    const response = await request.get(`${baseURL}${endpoint}`).catch(() => null);
    if (!response || !response.ok()) continue;
    const body = await response.json().catch(() => null);
    if (!body) continue;
    // Only the tenant's own records, never the product catalogue.
    if (endpoint === '/api/tenants') {
      for (const tenant of (body as { tenants?: unknown[] }).tenants ?? []) {
        const record = tenant as Record<string, unknown>;
        for (const key of ['name', 'city', 'adminEmail', 'adminPhone', 'accessCode', 'organizationId', 'plan']) {
          wordsOf(record[key], words);
        }
      }
    } else if (endpoint === '/api/inventory') {
      for (const item of (body as { items?: unknown[] }).items ?? []) {
        const record = item as Record<string, unknown>;
        for (const key of ['name', 'category', 'unit', 'sku', 'barcode']) {
          wordsOf(record[key], words);
        }
      }
    } else if (endpoint === '/api/suppliers') {
      for (const supplier of (body as { suppliers?: unknown[] }).suppliers ?? []) {
        const record = supplier as Record<string, unknown>;
        for (const key of ['name', 'category', 'contactPerson', 'email', 'paymentTerms', 'deliveryDays']) {
          wordsOf(record[key], words);
        }
      }
    } else if (endpoint.startsWith('/api/pos/dashboard')) {
      // POS tiles surface tenant-owned product, register and cashier names.
      const dashboard = (body as { dashboard?: unknown }).dashboard;
      if (dashboard && typeof dashboard === 'object') {
        const record = dashboard as Record<string, unknown>;
        for (const key of [
          'lowStockAlerts', 'expiringSoonAlerts', 'openRegisters',
          'topSellers', 'slowSellers', 'cashierPerformance'
        ]) {
          wordsOf(record[key], words);
        }
      }
    } else {
      for (const employee of (body as { employees?: unknown[] }).employees ?? []) {
        const record = employee as Record<string, unknown>;
        for (const key of ['name', 'email', 'role']) {
          wordsOf(record[key], words);
        }
      }
    }
  }
  return words;
}

interface CoverageEntry {
  view: string;
  role: string;
  language: string;
  viewport: string;
  status: 'pass' | 'fail';
  issues: string[];
  latinWordCount: number | null;
  screenshot: string;
}

const coverage: CoverageEntry[] = [];
const ARTIFACT_DIR = join(process.cwd(), 'test-results', 'i18n');

function isAllowedLatin(token: string): boolean {
  const normalised = token.toLowerCase().replace(/[.,;:!?'"()[\]{}]/g, '');
  if (!normalised) return true;
  if (LATIN_ALLOW_LIST.has(normalised)) return true;
  if (LATIN_ALLOW_PATTERNS.some(pattern => pattern.test(normalised))) return true;
  if (normalised.length <= 2) return true;
  return false;
}

interface PageAudit {
  dir: string;
  lang: string;
  overflow: boolean;
  overflowElements: string[];
  clipped: string[];
  latinWords: string[];
  textLength: number;
}

async function auditPage(page: Page): Promise<PageAudit> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const visible = (element: Element): boolean => {
      const style = window.getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (Number(style.opacity) === 0) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    };

    const clipped: string[] = [];
    const overflowElements: string[] = [];
    const latinWords = new Set<string>();
    let totalLetters = 0;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (parent && visible(parent)) {
        const text = (node.textContent || '').trim();
        if (text) {
          // Email addresses and URLs contain Latin brand/local-part words that
          // are data, not untranslated interface copy.
          const latinSource = text
            .replace(/[\w.+-]+@[\w.-]+\.\w{2,}/g, ' ')
            .replace(/https?:\/\/\S+/g, ' ');
          for (const match of latinSource.matchAll(/[A-Za-z][A-Za-z0-9'-]*/g)) {
            latinWords.add(match[0]);
            totalLetters += match[0].length;
          }
          for (const match of text.matchAll(/[؀-ۿ]/g)) {
            totalLetters += match[0].length;
          }
        }
      }
      node = walker.nextNode();
    }

    for (const element of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      if (!visible(element)) continue;
      const style = window.getComputedStyle(element);
      if (element.children.length === 0) {
        if (style.overflow === 'hidden' || style.overflowX === 'hidden') {
          if (style.textOverflow !== 'ellipsis' && element.scrollWidth > element.clientWidth + 2 && element.clientWidth > 0) {
            const text = (element.textContent || '').trim();
            if (text) clipped.push(`${element.tagName.toLowerCase()}: ${text.slice(0, 60)}`);
          }
        }
      }
      if (element.scrollWidth > element.clientWidth + 2 && element.clientWidth > 0) {
        if (style.overflowX === 'visible' || style.overflow === 'visible') {
          overflowElements.push(`${element.tagName.toLowerCase()}.${element.className?.toString().slice(0, 40) || ''}`);
        }
      }
    }

    return {
      dir: doc.dir,
      lang: doc.lang,
      overflow: doc.scrollWidth > doc.clientWidth + 1,
      overflowElements: overflowElements.slice(0, 5),
      clipped: clipped.slice(0, 5),
      latinWords: [...latinWords],
      textLength: totalLetters
    };
  });
}

/** The platform operator has a console of its own, the other roles the app. */
function viewsFor(role: string): string[] {
  if (role === 'platform_admin') return ['superadmin'];
  return VIEWS;
}

test.describe.configure({ mode: 'serial' });

for (const role of ROLES) {
  for (const language of LANGUAGES) {
    for (const viewport of VIEWPORTS) {
      test(`${role.label} · ${language.label} · ${viewport.label}`, async ({ page, context, baseURL }) => {
        mkdirSync(ARTIFACT_DIR, { recursive: true });
        expect(baseURL, 'the suite needs a base URL').toBeTruthy();
        const origin = baseURL as string;

        const session = await context.request.post(`${origin}/api/e2e/session`, {
          data: { role: role.id }
        });
        expect(session.ok(), `could not open the ${role.label} session`).toBeTruthy();

        const tenantWords = await collectTenantWords(context.request, origin);
        const sessionUser = (await session.json()) as { user?: { name?: string } };
        wordsOf(sessionUser.user?.name, tenantWords);

        const preferences = await context.request.put(`${origin}/api/me/preferences`, {
          data: { language: language.id, numerals: 'latn', calendar: 'gregory' }
        });
        expect(preferences.ok(), 'could not store the interface preferences').toBeTruthy();

        await page.addInitScript(languageId => {
          window.localStorage.setItem(
            'nilelink.preferences',
            JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
          );
        }, language.id);

        await page.setViewportSize({ width: viewport.width, height: viewport.height });

        const pageErrors: string[] = [];
        const consoleErrors: string[] = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        page.on('console', (message: ConsoleMessage) => {
          if (message.type() !== 'error') return;
          const text = message.text();
          if (text.includes('Failed to load resource')) return;
          consoleErrors.push(text);
        });

        const failures: string[] = [];

        for (const view of viewsFor(role.id)) {
          const issues: string[] = [];
          const screenshot = join(ARTIFACT_DIR, `${role.id}-${language.id}-${viewport.id}-${view}.png`);
          const expectedDir = language.id === 'ar' ? 'rtl' : 'ltr';

          const url = role.id === 'platform_admin'
            ? `/?mode=superadmin&view=${view}`
            : `/?view=${view}`;

          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
          await expect(page.locator('html')).toHaveAttribute('dir', expectedDir);
          await expect(page.locator('html')).toHaveAttribute('lang', language.id);
          await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);

          const audit = await auditPage(page);

          if (audit.dir !== expectedDir) {
            issues.push(`document dir is "${audit.dir}", expected "${expectedDir}"`);
          }
          if (audit.lang !== language.id) {
            issues.push(`document lang is "${audit.lang}", expected "${language.id}"`);
          }
          if (audit.overflow) {
            issues.push(`the page scrolls horizontally (${audit.overflowElements.join(', ')})`);
          }
          if (audit.clipped.length) {
            issues.push(`clipped text: ${audit.clipped.join(' | ')}`);
          }
          if (pageErrors.length) {
            issues.push(`uncaught error: ${pageErrors[0]}`);
          }
          if (consoleErrors.length) {
            issues.push(`console error: ${consoleErrors[0]}`);
          }

          const latinWordCount = language.id === 'ar' ? audit.latinWords.length : null;
          if (language.id === 'ar' && !RATIO_EXEMPT_VIEWS.has(view) && audit.textLength > 120) {
            const offenders = audit.latinWords.filter(word => {
              if (isAllowedLatin(word)) return false;
              const normalised = word.toLowerCase();
              if (tenantWords.has(normalised)) return false;
              // A word the English bundle does not know is the tenant's data.
              return ENGLISH_WORDS.has(normalised);
            });
            if (offenders.length > UNTRANSLATED_WORD_LIMIT) {
              issues.push(`untranslated English copy: ${offenders.slice(0, 8).join(', ')}`);
            }
          }

          await page.screenshot({ path: screenshot, fullPage: false });

          coverage.push({
            view,
            role: role.id,
            language: language.id,
            viewport: viewport.id,
            status: issues.length ? 'fail' : 'pass',
            issues,
            latinWordCount,
            screenshot: screenshot.replace(process.cwd(), '.')
          });

          if (issues.length) {
            failures.push(`${view}: ${issues.join(' / ')}`);
          }

          pageErrors.length = 0;
          consoleErrors.length = 0;
        }

        expect(failures, `${role.label} · ${language.label} · ${viewport.label}`).toEqual([]);
      });
    }
  }
}

test('the Arabic interface shows Arabic-Indic numerals when they are switched on', async ({ page, context, baseURL }) => {
  const origin = baseURL as string;
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
  await context.request.put(`${origin}/api/me/preferences`, {
    data: { language: 'ar', numerals: 'arab', calendar: 'islamic-umalqura' }
  });
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'nilelink.preferences',
      JSON.stringify({ language: 'ar', numerals: 'arab', calendar: 'islamic-umalqura' })
    );
  });
  await page.goto('/?view=overview', { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);

  const numerals = await page.evaluate(() => document.documentElement.dataset.numerals);
  const calendar = await page.evaluate(() => document.documentElement.dataset.calendar);
  expect(numerals).toBe('arab');
  expect(calendar).toBe('islamic-umalqura');
});

test.afterAll(() => {
  mkdirSync('test-results', { recursive: true });
  writeFileSync(
    join('test-results', 'i18n-coverage.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), entries: coverage }, null, 2)}\n`
  );
});
