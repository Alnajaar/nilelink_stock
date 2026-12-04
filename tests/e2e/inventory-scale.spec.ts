import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Supermarket inventory scale checks against the real catalog API.
 *
 * The suite covers mobile and desktop layouts in English and Arabic, the
 * paginated/virtualized catalog, server-backed barcode resolution in receiving
 * and counting, and cafe/restaurant regressions that keep the original screens.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'inventory-scale-screens');
const BACKOFFICE_COOKIE = 'dashboard-manager-e2e-session';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 900 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    title: /inventory operations/i,
    catalog: /catalog/i,
    receiving: /receiving/i,
    count: /count/i,
    stockTitle: /master stock levels/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    title: /عمليات المخزون/,
    catalog: /الكتالوج/,
    receiving: /الاستلام/,
    count: /العدّ/,
    stockTitle: /مستويات المخزون الرئيسية/
  }
] as const;

type BusinessType = 'supermarket' | 'coffee_shop' | 'restaurant';

async function openInventory(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number],
  businessType: BusinessType = 'supermarket'
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`);
  expect(reset.ok()).toBeTruthy();
  await context.addCookies([{ name: 'nl_session', value: BACKOFFICE_COOKIE, url: origin }]);
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'manager' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
    data: { businessType, currency: 'USD' }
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
  await page.goto(`${origin}/?view=stock`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    animations: 'disabled',
    timeout: 60_000
  });
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `inventory-scale-${language.id}-${viewport.id}`;

    test(`${tag}: searches the indexed catalog with pagination and virtual rows`, async ({ page, context, baseURL }) => {
      await openInventory(page, context, baseURL, language, viewport);
      await expect(page.getByTestId('inventory-scale-screen')).toBeVisible();
      await expect(page.getByRole('heading', { name: language.title })).toBeVisible();
      await screenshot(page, `${tag}-catalog`);

      // "CITRUS" is unique even after TASK 5 seeds a separate Arabic juice product.
      await page.getByTestId('inventory-scale-search').fill('CITRUS');
      await expect(page.getByTestId('inventory-scale-row')).toHaveCount(1);
      await expect(page.getByTestId('inventory-scale-row')).toContainText('Citrus Juice');
      await expect(page.getByTestId('inventory-scale-results')).toBeVisible();
      await screenshot(page, `${tag}-search`);

      await page.getByTestId('inventory-scale-select-page').check();
      await expect(page.getByTestId('inventory-scale-selected')).toBeVisible();
      await screenshot(page, `${tag}-bulk`);
    });

    test(`${tag}: resolves barcodes in receiving and counting`, async ({ page, context, baseURL }) => {
      await openInventory(page, context, baseURL, language, viewport);

      await page.getByTestId('inventory-scale-tab-receiving').click();
      await expect(page.getByTestId('inventory-scale-receiving')).toBeVisible();
      await page.getByTestId('inventory-scale-receiving-code').fill('JUICE-01');
      await page.getByTestId('inventory-scale-receiving-resolve').click();
      await expect(page.getByTestId('inventory-scale-receiving-selected')).toContainText('Citrus Juice');
      await page.getByTestId('inventory-scale-receiving-qty').fill('12');
      await page.getByTestId('inventory-scale-receiving-batch').fill('BATCH-E2E');
      await page.getByTestId('inventory-scale-receiving-expiry').fill('2027-12-31');
      await page.getByTestId('inventory-scale-receiving-add').click();
      await expect(page.getByTestId('inventory-scale-receiving-line')).toHaveCount(1);
      await screenshot(page, `${tag}-receiving`);

      await page.getByTestId('inventory-scale-tab-count').click();
      await expect(page.getByTestId('inventory-scale-count')).toBeVisible();
      await page.getByTestId('inventory-scale-count-code').fill('JUICE-01');
      await page.getByTestId('inventory-scale-count-resolve').click();
      await expect(page.getByTestId('inventory-scale-count-selected')).toContainText('Citrus Juice');
      await expect(page.getByTestId('inventory-scale-count-system')).toContainText('500');
      await screenshot(page, `${tag}-count`);
    });

    for (const businessType of ['coffee_shop', 'restaurant'] as const) {
      test(`${tag}: ${businessType} keeps the original stock screen`, async ({ page, context, baseURL }) => {
        await openInventory(page, context, baseURL, language, viewport, businessType);
        await expect(page.getByRole('heading', { name: language.stockTitle })).toBeVisible();
        await expect(page.getByTestId('inventory-scale-screen')).toHaveCount(0);
        await screenshot(page, `${tag}-${businessType}-regression`);
      });
    }
  }
}
