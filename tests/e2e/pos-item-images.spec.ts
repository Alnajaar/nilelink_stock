import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Owner item images and supermarket POS tile sizing. The image shown on the
 * till comes from the real POS catalog; the upload itself exercises the real
 * Manage/Add Item screens. Cafe and restaurant surfaces are gated out.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-item-images-screens');
const CASHIER_PIN = '123456';
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    addItem: /add item/i,
    pinLabel: /cashier pin/i,
    signIn: /sign in/i,
    compact: /compact/i,
    large: /large/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    addItem: /إضافة صنف/,
    pinLabel: /رمز أمين الصندوق/i,
    signIn: /تسجيل الدخول/i,
    compact: /مضغوط/,
    large: /كبير/
  }
] as const;

async function prepare(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number]
): Promise<string> {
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
  return origin;
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    timeout: 30_000
  });
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `item-images-${language.id}-${viewport.id}`;

    test(`${tag}: owner uploads an item image and the advanced till tiles stay sized`, async ({
      page,
      context,
      baseURL
    }) => {
      const origin = await prepare(page, context, baseURL, language, viewport);

      await page.goto(`${origin}/?view=manage`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: language.addItem }).first().click();
      await page.getByTestId('add-item-name').fill(`Photo Item ${language.id}`);
      await page.getByTestId('add-item-selling-price').fill(language.id === 'ar' ? '4,25' : '4.25');
      await page.getByTestId('add-item-image').setInputFiles({
        name: 'item.png',
        mimeType: 'image/png',
        buffer: ONE_PIXEL_PNG
      });
      await expect(page.getByTestId('add-item-image-preview').locator('img')).toBeVisible();
      await screenshot(page, `${tag}-admin-upload`);

      await page.getByTestId('add-item-submit').click();
      await expect(page.locator('img[data-testid^="item-image-"]').first()).toBeVisible();
      await screenshot(page, `${tag}-admin-saved`);

      const savedPriceMinor = await page.evaluate(itemName => {
        const items = JSON.parse(
          window.localStorage.getItem('barstock_v2_nile-flagship_items') || '[]'
        ) as Array<{ name: string; sellPriceMinor?: number }>;
        return items.find(item => item.name === itemName)?.sellPriceMinor ?? null;
      }, `Photo Item ${language.id}`);
      expect(savedPriceMinor).toBe(425);

      await page.goto(`${origin}/pos`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel(language.pinLabel).waitFor();
      await page.getByLabel(language.pinLabel).fill(CASHIER_PIN);
      const manualSignIn = page.getByRole('button', { name: language.signIn });
      if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
        await manualSignIn.click().catch(() => undefined);
      }
      await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();

      const juiceTile = page.locator('[data-testid="pos-product"][data-product-id="juice-01"]');
      const juiceImage = juiceTile.getByTestId('pos-item-image');
      await expect(juiceImage).toBeVisible();
      expect(await juiceImage.getAttribute('src')).toBe('/item-images/citrus.svg');

      const grid = page.getByTestId('pos-product-grid');
      const sizes = await juiceTile.evaluate(element => element.getBoundingClientRect().height);
      expect(sizes).toBeGreaterThanOrEqual(136);

      await page.getByTestId('pos-tile-size-compact').click();
      await expect(page.getByTestId('pos-tile-size-compact')).toHaveAttribute('aria-pressed', 'true');
      expect(await grid.getAttribute('class')).toContain('grid-cols-3');
      await screenshot(page, `${tag}-pos-compact`);

      await page.getByRole('button', { name: language.large }).click();
      await expect(page.getByTestId('pos-tile-size-large')).toHaveAttribute('aria-pressed', 'true');
      expect(await grid.getAttribute('class')).toContain('grid-cols-1');
      const largeHeight = await juiceTile.evaluate(element => element.getBoundingClientRect().height);
      expect(largeHeight).toBeGreaterThanOrEqual(196);
      await expect(juiceImage).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(language.direction);
      await screenshot(page, `${tag}-pos-large`);
    });
  }
}
