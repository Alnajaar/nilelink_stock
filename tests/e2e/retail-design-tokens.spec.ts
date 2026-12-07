import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * TASK 9: retail design-token UX polish.
 *
 * The supermarket workspace carries the token scope; cafe and restaurant never
 * do. The checks below verify that the tokens actually drive the accent and
 * touch targets in both themes, and that legacy tenants keep their own palette.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'retail-design-tokens-screens');
const TENANT_ID = 'nile-flagship';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    apply: /search/i,
    supplierSearch: /search suppliers/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    apply: /بحث/,
    supplierSearch: /ابحث عن مورد/
  }
] as const;

type Language = (typeof LANGUAGES)[number];
type Viewport = (typeof VIEWPORTS)[number];
type Theme = 'light' | 'dark';

async function screenshot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    animations: 'disabled',
    timeout: 60_000
  });
}

async function prepare(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: Language,
  viewport: Viewport
): Promise<string> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: true }
  });
  expect(reset.ok()).toBeTruthy();
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
  await context.request.put(`${origin}/api/tenants/${TENANT_ID}`, {
    data: { businessType: 'supermarket', currency: 'USD' }
  });
  await context.request.put(`${origin}/api/me/preferences`, {
    data: { language: language.id, numerals: 'latn', calendar: 'gregory' }
  });
  await page.addInitScript(languageId => {
    window.localStorage.setItem(
      'nilelink.preferences',
      JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
    );
  }, language.id);
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(`${origin}/?view=history`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
  return origin;
}

async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate(next => window.localStorage.setItem('nilelink.theme', next), theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : new RegExp('^(?!.*dark).*$'));
}

async function minHeight(page: Page, testId: string): Promise<number> {
  return page.getByTestId(testId).evaluate(element => parseFloat(getComputedStyle(element).minHeight));
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `retail-tokens-${language.id}-${viewport.id}`;

    test(`${tag}: retail tokens drive accent, dark mode and touch targets`, async ({
      page,
      context,
      baseURL
    }) => {
      const origin = await prepare(page, context, baseURL, language, viewport);
      const workspace = page.getByTestId('store-workspace');
      await expect(workspace).toHaveAttribute('data-business-type', 'supermarket');

      // Light theme: the brand-600 token is the accent on retail CTAs.
      await setTheme(page, 'light');
      const applyButton = page.getByTestId('sales-history-apply');
      await expect(applyButton).toBeVisible();
      await expect(applyButton).toContainText(language.apply);
      const lightStyle = await applyButton.evaluate(element => getComputedStyle(element));
      expect(lightStyle.backgroundColor).toBe('rgb(217, 119, 6)');
      expect(lightStyle.color).toBe('rgb(28, 20, 3)');
      expect(parseFloat(lightStyle.minHeight)).toBeGreaterThanOrEqual(44);
      await applyButton.hover();
      await page.waitForTimeout(200);
      const lightHoverStyle = await applyButton.evaluate(element => getComputedStyle(element));
      expect(lightHoverStyle.backgroundColor).toBe('rgb(180, 83, 9)');
      expect(lightHoverStyle.color).toBe('rgb(255, 255, 255)');
      const exportStyle = await page.getByTestId('sales-history-export-excel').evaluate(element => getComputedStyle(element));
      expect(exportStyle.backgroundColor).toBe('rgb(217, 119, 6)');
      expect(await minHeight(page, 'sales-history-search')).toBeGreaterThanOrEqual(44);
      await screenshot(page, `${tag}-light`);

      // Dark theme: high-contrast accent and dark-on-light CTA text.
      await setTheme(page, 'dark');
      const darkStyle = await applyButton.evaluate(element => getComputedStyle(element));
      expect(darkStyle.backgroundColor).toBe('rgb(251, 191, 36)');
      expect(darkStyle.color).toBe('rgb(28, 20, 3)');
      await screenshot(page, `${tag}-dark`);

      // Retail-only search control also picks up the token touch target.
      await page.goto(`${origin}/?view=suppliers`, { waitUntil: 'domcontentloaded' });
      const supplierSearch = page.getByTestId('retail-supplier-search');
      await expect(supplierSearch).toBeVisible();
      await expect(supplierSearch).toHaveAttribute('placeholder', language.supplierSearch);
      expect(await minHeight(page, 'retail-supplier-search')).toBeGreaterThanOrEqual(44);

      // Cafe and restaurant keep their own palette and no retail token scope.
      await setTheme(page, 'light');
      for (const legacyType of ['coffee_shop', 'restaurant'] as const) {
        await context.request.put(`${origin}/api/tenants/${TENANT_ID}`, {
          data: { businessType: legacyType }
        });
        await page.goto(`${origin}/?view=overview`, { waitUntil: 'domcontentloaded' });
        expect(await workspace.getAttribute('data-business-type')).toBeNull();
        const accent = await workspace.evaluate(element => getComputedStyle(element).getPropertyValue('--retail-accent').trim());
        expect(accent).toBe('');
        await screenshot(page, `${tag}-${legacyType}`);
      }
    });
  }
}
