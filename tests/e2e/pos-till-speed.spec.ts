import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * TASK 5 browser coverage for supermarket scanning/till speed.
 * Uses the real POS backend and the real inventory code resolver: no route mocks.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-till-speed-screens');
const CASHIER_PIN = '123456';
const JUICE_TOTAL = '2.63';
const JUICE_AND_MILK_TOTAL = '5.78';
const ARABIC_PRODUCT_ID = 'arabic-juice-01';
const ARABIC_TOTAL = '1.50';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  { id: 'en', direction: 'ltr', pinLabel: /cashier pin/i, signIn: /sign in/i },
  { id: 'ar', direction: 'rtl', pinLabel: /رمز أمين الصندوق/i, signIn: /تسجيل الدخول/i }
] as const;

const FOCUS_VIEWPORTS = [
  { id: '1440', width: 1440, height: 900 },
  { id: '768', width: 768, height: 900 },
  { id: '375', width: 375, height: 812 }
] as const;

async function openPos(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: { id: string; width: number; height: number }
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;

  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: true }
  });
  expect(reset.ok()).toBeTruthy();

  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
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

  await page.goto(`${origin}/pos`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(language.pinLabel).waitFor();
  await page.getByLabel(language.pinLabel).fill(CASHIER_PIN);
  const manualSignIn = page.getByRole('button', { name: language.signIn });
  if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
    await manualSignIn.click().catch(() => undefined);
  }
  await page.getByTestId('pos-product').first().waitFor();
  expect(await page.evaluate(() => document.documentElement.dir)).toBe(language.direction);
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
    const tag = `pos-till-speed-${language.id}-${viewport.id}`;

    test(`${tag}: scans two SKUs without closing the camera`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);

      await page.getByTestId('pos-scan').click();
      const dialog = page.getByTestId('pos-scanner-dialog');
      await dialog.waitFor();
      await expect(dialog.getByTestId('pos-scanner-keep-open')).toBeChecked();

      const started = Date.now();
      await dialog.getByTestId('pos-scanner-code').fill('JUICE-01');
      await dialog.getByTestId('pos-scanner-lookup').click();
      await expect(page.getByTestId('cart-total')).toContainText(JUICE_TOTAL);
      await expect(dialog.getByTestId('pos-scanner-matched')).toBeVisible();

      await dialog.getByTestId('pos-scanner-code').fill('MILK-01');
      await dialog.getByTestId('pos-scanner-lookup').click();
      await expect(page.getByTestId('cart-total')).toContainText(JUICE_AND_MILK_TOTAL);
      const elapsedMs = Date.now() - started;
      console.log(`[${tag}] two scans to cart total: ${elapsedMs} ms`);
      expect(elapsedMs).toBeLessThan(5_000);

      await expect(dialog).toBeVisible();
      await screenshot(page, `${tag}-rapid-scans`);
      await dialog.getByTestId('pos-scanner-done').click();
      await expect(dialog).toHaveCount(0);
      await screenshot(page, `${tag}-cart`);
    });

    test(`${tag}: searches Arabic names and rejects unknown codes safely`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);

      const search = page.getByTestId('pos-search');
      const started = Date.now();
      await search.fill('عصير');
      const juiceTile = page.locator(`[data-testid="pos-product"][data-product-id="${ARABIC_PRODUCT_ID}"]`);
      await expect(juiceTile).toBeVisible();
      const searchMs = Date.now() - started;
      console.log(`[${tag}] Arabic search to visible tile: ${searchMs} ms`);
      expect(searchMs).toBeLessThan(2_000);

      await search.press('Enter');
      await expect(page.getByTestId('cart-total')).toContainText(ARABIC_TOTAL);

      await search.fill('9999999999999');
      await search.press('Enter');
      await expect(page.getByTestId('pos-error')).toBeVisible();
      await expect(page.getByTestId('cart-total')).toContainText(ARABIC_TOTAL);

      await screenshot(page, `${tag}-arabic-search`);
    });
  }
}

for (const viewport of FOCUS_VIEWPORTS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`pos-search-${viewport.id}-${theme}: exposes a computed 3px keyboard focus ring`, async ({
      page,
      context,
      baseURL
    }) => {
      await page.addInitScript(nextTheme => {
        window.localStorage.setItem('nilelink.theme', nextTheme);
      }, theme);
      await openPos(page, context, baseURL, LANGUAGES[0], viewport);

      const search = page.getByTestId('pos-search');
      await expect(search).toBeVisible();
      await page.keyboard.press('Tab');
      await search.focus();

      const focus = await search.evaluate(element => {
        const style = getComputedStyle(element);
        return {
          focusVisible: element.matches(':focus-visible'),
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineColor: style.outlineColor,
          backgroundColor: style.backgroundColor
        };
      });

      expect(focus.focusVisible).toBe(true);
      expect(focus.outlineStyle).toBe('solid');
      expect(focus.outlineWidth).toBe('3px');
      if (theme === 'light') {
        expect(focus.outlineColor).toBe('rgb(180, 83, 9)');
      } else {
        expect(focus.outlineColor).toBe('rgb(251, 191, 36)');
        expect(focus.backgroundColor).toBe('rgb(17, 26, 46)');
      }

      await screenshot(page, `pos-search-${viewport.id}-${theme}-focus`);
    });
  }
}
