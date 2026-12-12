import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Back-office supermarket dashboard checks against the real POS API.
 *
 * The Express E2E server seeds both the shell tenant (`nile-flagship`) and the
 * POS ledger, so the dashboard reads real ledger rows through
 * `GET /api/pos/dashboard`. Cafe tenants keep the original dashboard.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-dashboard-screens');
const BACKOFFICE_COOKIE = 'dashboard-manager-e2e-session';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const CASHIER_PIN = '123456';

const LANGUAGES = [
  {
    id: 'en', direction: 'ltr', window: /last 7 days/i, cafeTitle: /live stock dashboard/i,
    pinLabel: /cashier pin/i, signIn: /sign in/i, charge: /charge/i, completeSale: /complete sale/i
  },
  {
    id: 'ar', direction: 'rtl', window: /آخر 7/, cafeTitle: /لوحة المخزون المباشرة/,
    pinLabel: /رمز أمين الصندوق/i, signIn: /تسجيل الدخول/i, charge: /تحصيل المبلغ/i,
    completeSale: /إتمام البيع/i
  }
] as const;

interface OpenOverviewOptions {
  businessType?: 'supermarket' | 'coffee_shop' | 'restaurant';
  registerOpen?: boolean;
  backOfficeSession?: boolean;
}

async function openOverview(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number],
  options: OpenOverviewOptions = {}
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: options.registerOpen !== false }
  });
  expect(reset.ok()).toBeTruthy();

  if (options.backOfficeSession !== false) {
    await context.addCookies([{
      name: 'nl_session',
      value: BACKOFFICE_COOKIE,
      url: origin
    }]);
  }
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'manager' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
    data: { businessType: options.businessType ?? 'supermarket', currency: 'USD' }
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
  await page.goto(`${origin}/?view=overview`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
}

async function recordCashSale(
  page: Page,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number]
): Promise<void> {
  const origin = baseURL as string;
  await page.goto(`${origin}/pos`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(language.pinLabel).waitFor();
  await page.getByLabel(language.pinLabel).fill(CASHIER_PIN);
  const manualSignIn = page.getByRole('button', { name: language.signIn });
  if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
    await manualSignIn.click().catch(() => undefined);
  }
  await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();

  await page.getByRole('button', { name: /Citrus Juice/ }).click();
  await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();
  await page.locator('[data-testid="pos-product"][data-product-id="milk-01"]').click();
  await page.getByRole('button', { name: language.charge }).click();
  await page.getByRole('button', { name: language.completeSale }).click();
  await expect(page.getByTestId('receipt-total')).toContainText('6.78');

  await page.goto(`${origin}/?view=overview`, { waitUntil: 'domcontentloaded' });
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
    const tag = `dashboard-${language.id}-${viewport.id}`;

    test(`${tag}: shows real ledger data in the supermarket dashboard`, async ({ page, context, baseURL }) => {
      await openOverview(page, context, baseURL, language, viewport);

      if (viewport.width === 360) {
        const bulk = await context.request.post(`${baseURL}/api/inventory/catalog/bulk`, {
          headers: { origin: baseURL as string },
          data: { tenantId: 'nile-flagship', ids: ['juice-01'], patch: { minLevel: 600 } }
        });
        expect(bulk.ok()).toBeTruthy();

        await page.goto(`${baseURL}/?view=overview`, { waitUntil: 'domcontentloaded' });
      }

      await recordCashSale(page, baseURL, language);

      await expect(page.getByTestId('pos-dashboard')).toBeVisible();
      await expect(page.getByTestId('pos-dashboard-revenue')).toContainText('6.78');
      await expect(page.getByTestId('pos-dashboard-transactions')).toContainText('1');
      await expect(page.getByText(language.window).first()).toBeVisible();
      await expect(page.getByTestId('pos-dashboard-cash')).toBeVisible();
      if (viewport.width === 360) {
        await expect(page.getByTestId('pos-dashboard-mobile-alerts')).toBeVisible();
        await expect(page.getByTestId('pos-dashboard-mobile-alerts')).toContainText('Citrus Juice');
      }
      // TASK 7 has not shipped; no fake needs-review tile is allowed yet.
      await expect(page.getByTestId('pos-dashboard-pending-review')).toHaveCount(0);
      await screenshot(page, `${tag}-with-data`);

      await page.getByTestId('pos-dashboard-cash').click();
      await expect(page.getByTestId('pos-dashboard-detail')).toBeVisible();
      await expect(page.getByTestId('pos-dashboard-detail-row')).toHaveCount(3);
      await screenshot(page, `${tag}-cash-detail`);
      await page.getByTestId('pos-dashboard-detail').getByRole('button').first().click();

      await page.getByTestId('pos-dashboard-low-stock').click();
      await expect(page.getByTestId('pos-dashboard-detail')).toBeVisible();
      await screenshot(page, `${tag}-stock-detail`);
      await page.getByTestId('pos-dashboard-detail').getByRole('button').first().click();

      await page.getByTestId('pos-dashboard-top-sellers-details').click();
      await expect(page.getByTestId('pos-dashboard-detail')).toBeVisible();
      await screenshot(page, `${tag}-seller-detail`);
    });

    test(`${tag}: shows the empty state when the ledger has no activity`, async ({ page, context, baseURL }) => {
      await openOverview(page, context, baseURL, language, viewport, { registerOpen: false });

      await expect(page.getByTestId('pos-dashboard')).toBeVisible();
      await expect(page.getByTestId('pos-dashboard-revenue')).toContainText('0.00');
      await expect(page.getByTestId('pos-dashboard-empty')).toBeVisible();
      await screenshot(page, `${tag}-empty`);
    });

    test(`${tag}: cafe tenants keep the original dashboard`, async ({ page, context, baseURL }) => {
      await openOverview(page, context, baseURL, language, viewport, {
        businessType: 'coffee_shop',
        backOfficeSession: false
      });

      await expect(page.getByRole('heading', { name: language.cafeTitle })).toBeVisible();
      await expect(page.getByTestId('pos-dashboard')).toHaveCount(0);
      await screenshot(page, `${tag}-cafe-regression`);
    });

    test(`${tag}: restaurant tenants keep the original dashboard`, async ({ page, context, baseURL }) => {
      await openOverview(page, context, baseURL, language, viewport, {
        businessType: 'restaurant',
        backOfficeSession: false
      });

      await expect(page.getByRole('heading', { name: language.cafeTitle })).toBeVisible();
      await expect(page.getByTestId('pos-dashboard')).toHaveCount(0);
      await screenshot(page, `${tag}-restaurant-regression`);
    });
  }
}
