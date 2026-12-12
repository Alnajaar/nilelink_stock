import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Runs against the real POS backend: server.ts (E2E_MODE) mounts the Cloudflare
 * handler at /api/pos on a migrated SQLite database seeded by
 * scripts/e2e-pos-backend.ts. No POS route mocks are used here.
 *
 * Seeded products: Citrus Juice 2.50 +5%, Sourdough 1.00, Whole Milk 3.00 +5%.
 * Cart total for all three: 6.78. Cashier PIN 123456, manager PIN 789012,
 * refund approval limit 5.00, discount ceiling 10%.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-screens');

const CASHIER_PIN = '123456';
const MANAGER_PIN = '789012';
const OWNER_PIN = '654321';

// Cash control numbers: float 100.00, one 6.78 cash sale, 50.00 in, 20.00 out.
const OPENING_FLOAT = '100.00';
const EXPECTED_AFTER_SALE = '106.78';
const EXPECTED_AFTER_PAY_IN = '156.78';
const EXPECTED_BEFORE_CLOSE = '136.78';

const THREE_PRODUCTS_TOTAL_TEXT = '6.78';
const TEN_PERCENT_TOTAL_TEXT = '6.10';
const TEN_PERCENT_DISCOUNT_TEXT = '0.65';
const OVERRIDE_TOTAL_TEXT = '5.07';
const CHANGE_TEXT = '3.22';
const HOLD_TOTAL_TEXT = '3.63';
const PARTIAL_REFUND_TEXT = '2.63';
const FULL_REFUND_TEXT = '6.78';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  { id: 'en', direction: 'ltr', pinLabel: /cashier pin/i, signIn: /sign in/i },
  { id: 'ar', direction: 'rtl', pinLabel: /رمز أمين الصندوق/i, signIn: /تسجيل الدخول/i }
] as const;

const CHARGE = /charge|تحصيل المبلغ/i;
const SPLIT_PAYMENT = /split payment|تقسيم الدفع/i;
const COMPLETE_SALE = /complete sale|إتمام البيع/i;
const CARD_CONFIRMED = /card terminal payment confirmed|تم تأكيد الدفع عبر جهاز البطاقة/i;
const TENDER_AMOUNT = /tender amount|المبلغ المدفوع/i;
const REASON_LABEL = /^reason$|^السبب$/i;
const REFUND_REASON = /refund reason|السبب/i;
const RECEIPT_PLACEHOLDER = /receipt number|رقم الفاتورة/i;

interface OpenPosOptions {
  /** Cashier PIN to sign in with; defaults to the cashier. */
  pin?: string;
  /** Seed the register open (default) or start from the register setup screen. */
  registerOpen?: boolean;
}

async function openPos(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number],
  options: OpenPosOptions = {}
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const pin = options.pin ?? CASHIER_PIN;

  // A fresh POS backend per test: closing a register must not leak into the
  // next test, and every test starts from the same seeded values.
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: options.registerOpen !== false }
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
  await page.getByLabel(language.pinLabel).fill(pin);
  const manualSignIn = page.getByRole('button', { name: language.signIn });
  if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
    await manualSignIn.click().catch(() => undefined);
  }
  if (options.registerOpen === false) {
    await page.getByTestId('register-name').waitFor();
    return;
  }
  await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();
}

/** Opens a register with a counted float from the register setup screen. */
async function openRegister(page: Page, float: string): Promise<void> {
  await page.getByTestId('register-name').fill('Front Register');
  await page.getByTestId('opening-float').fill(float);
  await page.getByTestId('create-and-open-register').click();
  await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();
}

async function recordCash(page: Page, mode: 'pay_in' | 'pay_out', amount: string, reason: string) {
  await page.getByTestId(`drawer-mode-${mode}`).click();
  await page.getByTestId('drawer-amount').fill(amount);
  await page.getByTestId('drawer-reason').fill(reason);
  await page.getByTestId('record-movement').click();
}

async function addThreeProducts(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Citrus Juice/ }).click();
  await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();
  await page.locator('[data-testid="pos-product"][data-product-id="milk-01"]').click();
}

async function payAndComplete(page: Page, tender?: string): Promise<void> {
  await page.getByRole('button', { name: CHARGE }).click();
  if (tender) await page.getByLabel(TENDER_AMOUNT).first().fill(tender);
  await page.getByRole('button', { name: COMPLETE_SALE }).click();
}

async function saleReceiptNumber(page: Page): Promise<string> {
  const receipt = page.getByTestId('receipt-number');
  await expect(receipt).toBeVisible();
  return (await receipt.innerText()).trim();
}

async function openRefundFor(page: Page, receiptNumber: string) {
  await page.getByTestId('open-refund').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder(RECEIPT_PLACEHOLDER).fill(receiptNumber);
  await dialog.getByTestId('find-sale').click();
  await expect(dialog.getByTestId('refund-amount')).toBeVisible();
  return dialog;
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SCREENSHOT_DIR, `${name}.png`), fullPage: false, timeout: 30_000 });
}

async function expectMobileHeaderLayout(page: Page): Promise<void> {
  const layout = await page.getByTestId('pos-header-controls').evaluate(controls => {
    const header = controls.closest('header');
    const boxes = Array.from(controls.children)
      .filter(element => element.getClientRects().length > 0)
      .map(element => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
    const overlaps: number[][] = [];
    for (let first = 0; first < boxes.length; first += 1) {
      for (let second = first + 1; second < boxes.length; second += 1) {
        const a = boxes[first];
        const b = boxes[second];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push([first, second]);
      }
    }
    return {
      headerClientWidth: header?.clientWidth ?? 0,
      headerScrollWidth: header?.scrollWidth ?? 0,
      outOfBounds: boxes.filter(box => box.left < -1 || box.right > window.innerWidth + 1),
      overlaps
    };
  });

  expect(layout.headerClientWidth).toBeGreaterThan(0);
  expect(layout.headerScrollWidth).toBeLessThanOrEqual(layout.headerClientWidth + 1);
  expect(layout.outOfBounds).toEqual([]);
  expect(layout.overlaps).toEqual([]);
  await expect(page.getByRole('button', { name: /switch cashier|تبديل أمين الصندوق/i })).toBeVisible();
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `pos-${language.id}-${viewport.id}`;

    test(`${tag}: adds three products and shows the exact cart total`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);

      if (viewport.width === 360) await expectMobileHeaderLayout(page);
      await expect(page.getByTestId('empty-ticket')).toBeVisible();
      await addThreeProducts(page);
      await expect(page.getByTestId('cart-total')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
      if (viewport.width === 360) {
        await expect(page.getByTestId('pos-product-grid')).toBeVisible();
        await expect(page.getByTestId('pos-mobile-checkout')).toBeVisible();
        await expect(page.getByTestId('pos-mobile-item-count')).toContainText('3');
        await expect(page.getByTestId('pos-mobile-total')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
        await expect(page.getByTestId('pos-charge')).toHaveCount(1);
        await expect(page.getByTestId('pos-charge')).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(language.direction);
      await screenshot(page, `${tag}-cart`);
      if (viewport.width === 360) {
        await page.getByTestId('pos-charge').click();
        await expect(page.getByRole('heading', { name: /take payment|استلام الدفعة/i })).toBeVisible();
      }
    });

    test(`${tag}: pays cash and shows the change due on the receipt`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);

      await page.getByRole('button', { name: CHARGE }).click();
      await expect(page.getByLabel(TENDER_AMOUNT)).toHaveCount(1);
      await page.getByLabel(TENDER_AMOUNT).first().fill('10.00');
      await expect(page.getByTestId('payment-change')).toContainText(CHANGE_TEXT);
      await screenshot(page, `${tag}-payment-cash`);

      await page.getByRole('button', { name: COMPLETE_SALE }).click();
      await expect(page.getByTestId('receipt-total')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
      await expect(page.getByTestId('change-due')).toContainText(CHANGE_TEXT);
      await page.getByTestId('receipt-total').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-receipt-cash`);
      const receiptNumber = await saleReceiptNumber(page);
      expect(receiptNumber).toMatch(/^[0-9a-f-]{36}$/);
      await expect(page.getByTestId('receipt-qr')).toBeVisible();
      const receiptUrl = new URL(baseURL as string);
      receiptUrl.searchParams.set('receipt', receiptNumber);
      await page.goto(receiptUrl.toString());
      await expect(page.getByTestId('public-receipt')).toContainText('Whole Milk');
      await expect(page.getByTestId('public-receipt')).toContainText('Citrus Juice');
    });

    test(`${tag}: completes a split payment`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);

      await page.getByRole('button', { name: CHARGE }).click();
      await page.getByLabel(TENDER_AMOUNT).first().fill('3.00');
      await page.getByRole('button', { name: SPLIT_PAYMENT }).click();
      await expect(page.getByLabel(TENDER_AMOUNT)).toHaveCount(2);
      await page.getByLabel(TENDER_AMOUNT).nth(1).fill('3.78');
      await page.getByRole('checkbox', { name: CARD_CONFIRMED }).check();
      await screenshot(page, `${tag}-payment-split`);

      await page.getByRole('button', { name: COMPLETE_SALE }).click();
      await expect(page.getByTestId('receipt-total')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
      await page.getByTestId('receipt-total').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-receipt-split`);
    });

    test(`${tag}: holds a cart and recalls it`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);

      await page.getByRole('button', { name: /Citrus Juice/ }).click();
      await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();
      await expect(page.getByTestId('cart-total')).toContainText(HOLD_TOTAL_TEXT);

      await page.getByTestId('hold-cart').click();
      await expect(page.getByTestId('empty-ticket')).toBeVisible();
      await expect(page.getByTestId('recall-held')).toBeVisible();
      await screenshot(page, `${tag}-held`);

      await page.getByTestId('recall-held').click();
      await expect(page.getByTestId('cart-total')).toContainText(HOLD_TOTAL_TEXT);
    });

    test(`${tag}: applies a 10% discount that needs no approval`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);

      await page.getByTestId('cart-discount').click();
      await page.getByTestId('discount-value').fill('10');
      await expect(page.getByTestId('discount-manager-pin')).toHaveCount(0);
      await page.getByLabel(REASON_LABEL).fill('Damaged packaging');
      await page.getByTestId('apply-discount').click();

      await expect(page.getByTestId('cart-total')).toContainText(TEN_PERCENT_TOTAL_TEXT);
      await screenshot(page, `${tag}-discount`);

      await payAndComplete(page);
      await expect(page.getByTestId('receipt-total')).toContainText(TEN_PERCENT_TOTAL_TEXT);
      // Tax on the discounted base: 0.65 off the net, tax 0.25.
      await expect(page.getByTestId('receipt-discount')).toContainText(TEN_PERCENT_DISCOUNT_TEXT);
      await page.getByTestId('receipt-total').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-receipt-discount`);
    });

    test(`${tag}: a 25% discount needs a manager PIN and posts with the override`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);

      await page.getByTestId('cart-discount').click();
      await page.getByTestId('discount-value').fill('25');
      await expect(page.getByTestId('discount-manager-pin')).toBeVisible();
      await page.getByLabel(REASON_LABEL).fill('Manager approved staff purchase');
      await page.getByTestId('discount-manager-pin').fill(MANAGER_PIN);
      await page.getByTestId('apply-discount').click();

      await expect(page.getByTestId('cart-total')).toContainText(OVERRIDE_TOTAL_TEXT);
      await screenshot(page, `${tag}-discount-override`);

      await payAndComplete(page);
      await expect(page.getByTestId('receipt-total')).toContainText(OVERRIDE_TOTAL_TEXT);
      await page.getByTestId('receipt-total').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-receipt-override`);
    });

    test(`${tag}: voids a line with a reason and records who did it`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await page.getByRole('button', { name: /Citrus Juice/ }).click();
      await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();

      await page.getByTitle(/void line|إلغاء السطر/i).first().click();
      await page.getByLabel(REASON_LABEL).fill('Customer changed mind');
      await page.getByTestId('confirm-void').click();

      await expect(page.getByTestId('cart-total')).toContainText('1.00');
      const record = page.getByTestId('voided-lines');
      await expect(record).toContainText('Omar Nasser');
      await expect(record).toContainText('Customer changed mind');
      await screenshot(page, `${tag}-voided-line`);
    });

    test(`${tag}: partial refund restores the line and marks the receipt`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);
      await payAndComplete(page);
      const receiptNumber = await saleReceiptNumber(page);

      const dialog = await openRefundFor(page, receiptNumber);
      await dialog.locator('input[type="number"]').first().fill('1');
      await page.getByLabel(REASON_LABEL).fill('Damaged bottle returned');
      await dialog.locator('input[type="password"]').fill(MANAGER_PIN);
      await dialog.getByTestId('submit-refund').click();

      await expect(page.getByTestId('refund-marker')).toContainText(PARTIAL_REFUND_TEXT);
      await page.getByTestId('refund-marker').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-refund-partial`);
    });

    test(`${tag}: full refund above the approval limit needs the manager PIN`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);
      await payAndComplete(page);
      const receiptNumber = await saleReceiptNumber(page);

      const dialog = await openRefundFor(page, receiptNumber);
      const quantityInputs = dialog.locator('input[type="number"]');
      const count = await quantityInputs.count();
      for (let index = 0; index < count; index += 1) await quantityInputs.nth(index).fill('1');
      await page.getByLabel(REASON_LABEL).fill('Whole order returned');
      await dialog.locator('input[type="password"]').fill(MANAGER_PIN);
      await dialog.getByTestId('submit-refund').click();

      await expect(page.getByTestId('refund-marker')).toContainText(FULL_REFUND_TEXT);
      await page.getByTestId('refund-marker').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-refund-full`);
    });

    test(`${tag}: prints the receipt on 58 mm, 80 mm and A4 and downloads a PDF`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await addThreeProducts(page);
      await payAndComplete(page);
      await expect(page.getByTestId('receipt-total')).toBeVisible();

      for (const paper of ['58mm', '80mm', 'a4']) {
        await page.getByTestId('receipt-paper').selectOption(paper);
        await page.getByTestId('receipt-total').scrollIntoViewIfNeeded();
        await screenshot(page, `${tag}-receipt-paper-${paper}`);
      }

      // Only the receipt survives the print stylesheet.
      await page.emulateMedia({ media: 'print' });
      await expect(page.getByTestId('receipt-total')).toBeVisible();
      await expect(page.getByPlaceholder(/search products|ابحث عن المنتجات أو امسح الباركود/i)).toBeHidden();
      await page.emulateMedia({ media: 'screen' });

      const download = page.waitForEvent('download');
      await page.getByTestId('download-receipt-pdf').click();
      expect((await download).suggestedFilename()).toContain('.pdf');
    });

    test(`${tag}: the cashier PIN session locks the shell to the POS`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await expect(page.getByTestId('nav-settings')).toHaveCount(0);
      await expect(page.getByTestId('nav-plan')).toHaveCount(0);
      // Cashiers never see the owner settings or cash-drawer controls.
      await expect(page.getByTestId('open-pos-settings')).toHaveCount(0);
      await expect(page.getByTestId('open-cash-drawer')).toHaveCount(0);

      // Leaving the POS is refused while the cashier is signed in.
      await page.getByTestId('exit-pos').click();
      await expect(page.getByRole('button', { name: /Citrus Juice/ })).toBeVisible();
      await expect(page.getByTestId('nav-settings')).toHaveCount(0);

      // Signing the cashier out returns to the PIN pad, still without the shell.
      await page.getByRole('button', { name: /switch cashier|تبديل أمين الصندوق/i }).click();
      await page.getByLabel(language.pinLabel).waitFor();
      await expect(page.getByTestId('nav-settings')).toHaveCount(0);
    });

    test(`${tag}: shows the empty cart state`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport);
      await page.getByTestId('cart-total').waitFor();
      await expect(page.getByTestId('empty-ticket')).toBeVisible();
      await expect(page.getByTestId('cart-total')).toContainText('0.00');
      await screenshot(page, `${tag}-empty`);
    });

    test(`${tag}: the owner edits POS settings and the next receipt follows them`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport, { pin: OWNER_PIN });
      await page.getByTestId('open-pos-settings').click();
      const panel = page.getByTestId('pos-settings-panel');
      await expect(panel).toBeVisible();

      // Inline validation mirrors the server: 250% is out of range.
      await panel.getByTestId('settings-max-discount').fill('250');
      await panel.getByTestId('save-pos-settings').click();
      await expect(panel.getByTestId('settings-error-maxDiscount')).toBeVisible();
      await screenshot(page, `${tag}-settings-invalid`);

      await panel.getByTestId('settings-max-discount').fill('15');
      await panel.getByTestId('settings-refund-limit').fill('20');
      await panel.getByTestId('settings-paper-58mm').click();
      await panel.getByTestId('settings-receipt-footer').fill('Thank you for shopping with us');
      await panel.getByTestId('settings-tax-number').fill('VAT-998877');
      await panel.getByTestId('settings-receipt-business-name').fill('Nile Bakery & Cafe');
      await panel.getByTestId('settings-receipt-address').fill('10 River Street');
      await panel.getByTestId('settings-receipt-phone').fill('+201234567890');
      await panel.getByTestId('settings-receipt-email').fill('invoice@example.com');
      await panel.getByTestId('settings-receipt-logo-file').setInputFiles({
        name: 'business-logo.png',
        mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0y8AAAAASUVORK5CYII=', 'base64')
      });
      await expect(panel.getByTestId('settings-receipt-logo-preview')).toBeVisible();

      // Unsaved edits are not thrown away silently.
      await panel.getByTestId('close-pos-settings').click();
      await expect(panel.getByTestId('discard-pos-settings')).toBeVisible();
      await screenshot(page, `${tag}-settings-unsaved`);
      await panel.getByTestId('discard-pos-settings').click();
      await expect(panel).toHaveCount(0);

      await page.getByTestId('open-pos-settings').click();
      await expect(page.getByTestId('settings-max-discount')).toHaveValue('10');
      await page.getByTestId('settings-max-discount').fill('15');
      await page.getByTestId('settings-refund-limit').fill('20');
      await page.getByTestId('settings-paper-58mm').click();
      await page.getByTestId('settings-receipt-footer').fill('Thank you for shopping with us');
      await page.getByTestId('settings-tax-number').fill('VAT-998877');
      await page.getByTestId('settings-receipt-business-name').fill('Nile Bakery & Cafe');
      await page.getByTestId('settings-receipt-address').fill('10 River Street');
      await page.getByTestId('settings-receipt-phone').fill('+201234567890');
      await page.getByTestId('settings-receipt-email').fill('invoice@example.com');
      await page.getByTestId('settings-receipt-logo-file').setInputFiles({
        name: 'business-logo.png',
        mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0y8AAAAASUVORK5CYII=', 'base64')
      });
      await expect(page.getByTestId('settings-receipt-logo-preview')).toBeVisible();
      await page.getByTestId('save-pos-settings').click();
      await expect(panel).toHaveCount(0);
      await expect(page.getByText(/POS settings saved|تم حفظ إعدادات نقطة البيع/)).toBeVisible();

      // Reopening shows the saved values and who changed them.
      await page.getByTestId('open-pos-settings').click();
      await expect(page.getByTestId('settings-max-discount')).toHaveValue('15');
      await expect(page.getByTestId('settings-tax-number')).toHaveValue('VAT-998877');
      await expect(page.getByTestId('settings-receipt-business-name')).toHaveValue('Nile Bakery & Cafe');
      await expect(page.getByTestId('settings-receipt-address')).toHaveValue('10 River Street');
      await expect(page.getByTestId('settings-receipt-phone')).toHaveValue('+201234567890');
      await expect(page.getByTestId('settings-receipt-email')).toHaveValue('invoice@example.com');
      await expect(page.getByTestId('settings-receipt-logo-preview')).toBeVisible();
      await expect(page.getByTestId('settings-last-change')).toContainText('Demo Owner');
      await screenshot(page, `${tag}-settings-saved`);
      await page.getByTestId('close-pos-settings').click();

      // The receipt reads paper, footer and tax number from the tenant settings.
      await addThreeProducts(page);
      await payAndComplete(page);
      await expect(page.getByTestId('receipt-tax-invoice')).toBeVisible();
      await expect(page.getByTestId('receipt-tax-number')).toContainText('VAT-998877');
      await expect(page.getByTestId('receipt-footer')).toContainText('Thank you for shopping with us');
      await expect(page.getByTestId('receipt-business-name')).toContainText('Nile Bakery & Cafe');
      await expect(page.getByTestId('receipt-business-address')).toContainText('10 River Street');
      await expect(page.getByTestId('receipt-business-phone')).toContainText('+201234567890');
      await expect(page.getByTestId('receipt-business-email')).toContainText('invoice@example.com');
      await expect(page.getByTestId('receipt-business-logo')).toBeVisible();
      await expect(page.getByTestId('receipt-paper')).toHaveValue('store');
      await expect(page.getByTestId('receipt-paper')).toContainText('58 mm');
      await page.getByTestId('receipt-footer').scrollIntoViewIfNeeded();
      await screenshot(page, `${tag}-receipt-settings`);
    });

    test(`${tag}: opens a register with a float and records pay in and pay out`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport, {
        pin: MANAGER_PIN,
        registerOpen: false
      });
      await screenshot(page, `${tag}-register-setup`);
      await openRegister(page, OPENING_FLOAT);

      await addThreeProducts(page);
      await payAndComplete(page, '10.00');

      await page.getByTestId('open-cash-drawer').click();
      const drawer = page.getByTestId('cash-drawer-panel');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByTestId('drawer-expected')).toContainText(EXPECTED_AFTER_SALE);
      await expect(drawer.getByTestId('drawer-no-movements')).toBeVisible();
      await screenshot(page, `${tag}-cash-drawer-initial`);

      await recordCash(page, 'pay_in', '50.00', 'Change from the safe');
      await expect(drawer.getByTestId('drawer-expected')).toContainText(EXPECTED_AFTER_PAY_IN);
      await recordCash(page, 'pay_out', '20.00', 'Courier paid from the till');
      await expect(drawer.getByTestId('drawer-expected')).toContainText(EXPECTED_BEFORE_CLOSE);

      const movements = drawer.getByTestId('drawer-movements');
      await expect(movements).toContainText('Change from the safe');
      await expect(movements).toContainText('Courier paid from the till');
      await screenshot(page, `${tag}-cash-drawer-movements`);
      await drawer.getByTestId('close-cash-drawer').click();
    });

    test(`${tag}: closes the register with over, short and exact counts and the Z-report reconciles`, async ({ page, context, baseURL }) => {
      const scenarios = [
        { counted: '140.00', overShort: '3.22', label: /over by|زيادة/i, tag: 'over' },
        { counted: '130.00', overShort: '6.78', label: /short by|عجز/i, tag: 'short' },
        { counted: EXPECTED_BEFORE_CLOSE, overShort: '0.00', label: /counted exactly|مطابق تمامًا/i, tag: 'exact' }
      ];

      for (const scenario of scenarios) {
        await openPos(page, context, baseURL, language, viewport, {
          pin: MANAGER_PIN,
          registerOpen: false
        });
        await openRegister(page, OPENING_FLOAT);
        await addThreeProducts(page);
        await payAndComplete(page, '10.00');

        await page.getByTestId('open-cash-drawer').click();
        await recordCash(page, 'pay_in', '50.00', 'Change from the safe');
        await recordCash(page, 'pay_out', '20.00', 'Courier paid from the till');

        await page.getByTestId('start-close-register').click();
        await page.getByTestId('drawer-counted').fill(scenario.counted);
        await expect(page.getByTestId('drawer-over-short-preview')).toHaveText(scenario.label);
        await screenshot(page, `${tag}-close-${scenario.tag}-counted`);

        await page.getByTestId('confirm-close-register').click();

        // The Z-report is the arithmetic of everything this test did.
        await expect(page.getByTestId('zr-count')).toHaveText('1');
        await expect(page.getByTestId('zr-gross')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
        await expect(page.getByTestId('zr-net')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
        await expect(page.getByTestId('zr-float')).toContainText('100.00');
        await expect(page.getByTestId('zr-sales')).toContainText(THREE_PRODUCTS_TOTAL_TEXT);
        await expect(page.getByTestId('zr-refunds')).toContainText('0.00');
        await expect(page.getByTestId('zr-in')).toContainText('50.00');
        await expect(page.getByTestId('zr-out')).toContainText('20.00');
        await expect(page.getByTestId('zr-expected')).toContainText(EXPECTED_BEFORE_CLOSE);
        await expect(page.getByTestId('zr-counted')).toContainText(scenario.counted);
        await expect(page.getByTestId('zr-overShort')).toContainText(scenario.overShort);
        await expect(page.getByTestId('z-report-sheet')).toContainText(scenario.label);
        await screenshot(page, `${tag}-zreport-${scenario.tag}`);

        if (scenario.tag === 'over') {
          // The report owns the page under print media: the till and the
          // receipt preview are hidden, the report stays.
          await page.evaluate(() => {
            document.documentElement.dataset.printTarget = 'zreport';
          });
          await page.emulateMedia({ media: 'print' });
          await expect(page.getByTestId('z-report-sheet')).toBeVisible();
          await expect(page.getByTestId('zr-gross')).toBeVisible();
          await expect(page.getByPlaceholder(/search products|ابحث عن المنتجات أو امسح الباركود/i)).toBeHidden();
          await expect(page.getByTestId('z-done')).toBeHidden();
          await screenshot(page, `${tag}-zreport-print`);
          await page.emulateMedia({ media: 'screen' });
          await page.evaluate(() => {
            delete document.documentElement.dataset.printTarget;
          });
        }

        await page.getByTestId('z-done').click();
        // A closed register drops the till back to the register setup screen.
        await expect(page.getByTestId('register-name')).toBeVisible();
      }
    });

    test(`${tag}: blind count hides the expected cash in the drawer and the report`, async ({ page, context, baseURL }) => {
      await openPos(page, context, baseURL, language, viewport, {
        pin: MANAGER_PIN,
        registerOpen: false
      });
      await openRegister(page, OPENING_FLOAT);
      await addThreeProducts(page);
      await payAndComplete(page, '10.00');

      await page.getByTestId('open-cash-drawer').click();
      await recordCash(page, 'pay_in', '50.00', 'Change from the safe');
      await recordCash(page, 'pay_out', '20.00', 'Courier paid from the till');
      await page.getByTestId('start-close-register').click();

      await page.getByTestId('drawer-blind-count').check();
      await page.getByTestId('drawer-counted').fill(EXPECTED_BEFORE_CLOSE);
      // With a blind count the drawer must not reveal the expected amount.
      await expect(page.getByTestId('drawer-expected-hidden')).toBeVisible();
      await expect(page.getByTestId('drawer-expected')).toHaveCount(0);
      await expect(page.getByTestId('drawer-over-short-preview')).toHaveCount(0);
      await screenshot(page, `${tag}-blind-count-entry`);

      await page.getByTestId('confirm-close-register').click();

      // The report says the amount was withheld instead of printing 0.00.
      await expect(page.getByTestId('z-report-sheet')).toBeVisible();
      await expect(page.getByTestId('zr-expected')).toHaveText(/hidden until count is confirmed|محجوب حتى تأكيد العدّ/i);
      await expect(page.getByTestId('zr-expected')).not.toContainText('0.00');
      await expect(page.getByTestId('zr-counted')).toContainText(EXPECTED_BEFORE_CLOSE);
      await expect(page.getByTestId('z-report-sheet')).toContainText(/counted exactly|مطابق تمامًا/i);
      await screenshot(page, `${tag}-blind-count-report`);

      await page.getByTestId('z-done').click();
      await expect(page.getByTestId('register-name')).toBeVisible();
    });
  }
}

