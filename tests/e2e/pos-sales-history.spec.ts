import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Supermarket POS sales history against the real API.
 *
 * The suite checks the mobile and desktop layouts in both languages, the owner
 * controls, the logged reprint, the PIN-approved refund entry point, and that
 * cafe tenants keep the original stock-replenishment history untouched.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-sales-history-screens');
const CASHIER_PIN = '123456';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    title: /sales history/i,
    reprintLogged: /reprint recorded/i,
    refundComplete: /refund posted/i,
    refundReason: /reason/i,
    noTransactions: /no transactions match/i,
    limited: /only your own sales/i,
    cafeTitle: /shift replenishment/i,
    pinLabel: /cashier pin/i,
    signIn: /sign in/i,
    charge: /charge/i,
    completeSale: /complete sale/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    title: /سجل المبيعات/,
    reprintLogged: /تم تسجيل إعادة الطباعة/,
    refundComplete: /تم نشر الاسترداد/,
    refundReason: /السبب/,
    noTransactions: /لا توجد معاملات/,
    limited: /تظهر مبيعاتك فقط/,
    cafeTitle: /سجل صرف/,
    pinLabel: /رمز أمين الصندوق/,
    signIn: /تسجيل الدخول/,
    charge: /تحصيل المبلغ/,
    completeSale: /إتمام البيع/
  }
] as const;

interface OpenHistoryOptions {
  businessType?: 'supermarket' | 'coffee_shop' | 'restaurant';
  registerOpen?: boolean;
  backOfficeSession?: boolean;
  cookieLabel?: 'manager' | 'cashier';
  role?: 'manager' | 'employee';
}

async function openHistory(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number],
  options: OpenHistoryOptions = {}
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: options.registerOpen !== false }
  });
  expect(reset.ok()).toBeTruthy();

  if (options.backOfficeSession !== false) {
    const label = options.cookieLabel ?? 'manager';
    await context.addCookies([{
      name: 'nl_session',
      value: `dashboard-${label}-e2e-session`,
      url: origin
    }]);
  }
  await context.request.post(`${origin}/api/e2e/session`, {
    data: { role: options.role ?? 'manager' }
  });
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
  await page.goto(`${origin}/?view=history`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
}

async function recordCustomerSale(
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
  await page.getByTestId('pos-customer').fill('Browser Customer');
  await page.getByRole('button', { name: language.completeSale }).click();
  await expect(page.getByTestId('receipt-total')).toContainText('6.78');

  await page.goto(`${origin}/?view=history`, { waitUntil: 'domcontentloaded' });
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

/** Desktop table and mobile cards share test IDs; only one layout is visible. */
function visible(page: Page, testId: string) {
  return page.locator(`[data-testid="${testId}"]:visible`);
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `sales-history-${language.id}-${viewport.id}`;

    test(`${tag}: searches a real sale and logs reprints`, async ({ page, context, baseURL }) => {
      await openHistory(page, context, baseURL, language, viewport);
      await recordCustomerSale(page, baseURL, language);

      await expect(page.getByTestId('pos-sales-history')).toBeVisible();
      await expect(page.getByRole('heading', { name: language.title })).toBeVisible();
      await expect(page.getByTestId('sales-history-export-excel')).toBeVisible();
      await expect(page.getByTestId('sales-history-export-pdf')).toBeVisible();

      await page.getByTestId('sales-history-search').fill('Browser Customer');
      await expect(visible(page, 'sales-history-row')).toHaveCount(1);
      await expect(visible(page, 'sales-history-row')).toContainText('6.78');
      await screenshot(page, `${tag}-results`);

      await visible(page, 'sales-history-reprint').click();
      await expect(page.getByTestId('sales-history-detail')).toBeVisible();
      await expect(page.getByText(language.reprintLogged)).toBeVisible();
      await screenshot(page, `${tag}-detail`);

      // The refund entry point reuses the existing PIN-approved POS flow.
      await page.getByTestId('sales-history-detail-refund').click();
      await page.getByLabel(language.pinLabel).waitFor();
      await page.getByLabel(language.pinLabel).fill(CASHIER_PIN);
      const manualSignIn = page.getByRole('button', { name: language.signIn });
      if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
        await manualSignIn.click().catch(() => undefined);
      }
      await expect(page.getByTestId('refund-manager-pin')).toBeVisible();
      await page.getByLabel(language.refundReason).fill('Browser refund verification');
      await page.locator('[role="dialog"] input[type="number"]').first().fill('1');
      await page.getByTestId('refund-manager-pin').fill('789012');
      await page.getByTestId('submit-refund').click();
      await expect(page.getByText(language.refundComplete)).toBeVisible();
      await screenshot(page, `${tag}-refund-posted`);
    });

    test(`${tag}: shows the empty state and hides owner exports from cashiers`, async ({ page, context, baseURL }) => {
      await openHistory(page, context, baseURL, language, viewport, {
        registerOpen: false,
        cookieLabel: 'cashier',
        role: 'employee'
      });

      await expect(page.getByTestId('pos-sales-history')).toBeVisible();
      await expect(page.getByText(language.limited)).toBeVisible();
      await expect(page.getByTestId('sales-history-export-excel')).toHaveCount(0);
      await expect(page.getByTestId('sales-history-export-pdf')).toHaveCount(0);
      await page.getByTestId('sales-history-search').fill('nothing-matches-this');
      await expect(page.getByTestId('sales-history-empty')).toBeVisible();
      await screenshot(page, `${tag}-cashier-empty`);
    });

    test(`${tag}: cafe tenants keep the stock history screen`, async ({ page, context, baseURL }) => {
      await openHistory(page, context, baseURL, language, viewport, {
        businessType: 'coffee_shop',
        backOfficeSession: false
      });

      await expect(page.getByRole('heading', { name: language.cafeTitle })).toBeVisible();
      await expect(page.getByTestId('pos-sales-history')).toHaveCount(0);
      await screenshot(page, `${tag}-cafe-regression`);
    });

    test(`${tag}: restaurant tenants keep the stock history screen`, async ({ page, context, baseURL }) => {
      await openHistory(page, context, baseURL, language, viewport, {
        businessType: 'restaurant',
        backOfficeSession: false
      });

      await expect(page.getByRole('heading', { name: language.cafeTitle })).toBeVisible();
      await expect(page.getByTestId('pos-sales-history')).toHaveCount(0);
      await screenshot(page, `${tag}-restaurant-regression`);
    });
  }
}
