import { expect, test } from '@playwright/test';

const OWNER_PIN = '654321';
const CASHIER_PIN_LABEL = /cashier pin/i;
const SIGN_IN = /sign in/i;
const CHARGE = /charge/i;
const COMPLETE_SALE = /complete sale/i;

test('POS auto-prints only a new online sale when the owner preference is on', async ({ page, context, baseURL }) => {
  const origin = baseURL as string;
  await page.addInitScript(() => {
    const state = window as unknown as { __printCallCount: number };
    state.__printCallCount = 0;
    window.print = () => {
      state.__printCallCount += 1;
    };
  });

  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: true }
  });
  expect(reset.ok()).toBeTruthy();
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
    data: { businessType: 'supermarket', currency: 'USD' }
  });
  const preferences = await context.request.put(`${origin}/api/me/preferences`, {
    data: { language: 'en', numerals: 'latn', calendar: 'gregory' }
  });
  expect(preferences.ok()).toBeTruthy();
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'nilelink.preferences',
      JSON.stringify({ language: 'en', numerals: 'latn', calendar: 'gregory' })
    );
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/pos`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel(CASHIER_PIN_LABEL).fill(OWNER_PIN);
  const manualSignIn = page.getByRole('button', { name: SIGN_IN });
  if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
    await manualSignIn.click().catch(() => undefined);
  }
  await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();

  await page.getByTestId('open-pos-settings').click();
  const settings = page.getByTestId('pos-settings-panel');
  await expect(settings.getByTestId('settings-auto-print-receipt')).toBeChecked();
  await page.getByTestId('close-pos-settings').click();

  const completeSale = async () => {
    await page.getByRole('button', { name: /Citrus Juice/ }).click();
    await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();
    await page.locator('[data-testid="pos-product"][data-product-id="milk-01"]').click();
    await page.getByRole('button', { name: CHARGE }).click();
    await page.getByRole('button', { name: COMPLETE_SALE }).click();
    await expect(page.getByTestId('receipt-number')).toBeVisible();
  };
  const printCallCount = () => page.evaluate(
    () => (window as unknown as { __printCallCount: number }).__printCallCount
  );
  const settlePrintGuard = async () => {
    await page.evaluate(() => new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await page.waitForTimeout(100);
  };

  await completeSale();
  await expect.poll(printCallCount, { intervals: [50], timeout: 5_000 }).toBe(1);
  await settlePrintGuard();
  expect(await printCallCount()).toBe(1);

  // Selecting an already-saved receipt for viewing must not print it.
  await page.evaluate(() => {
    (window as unknown as { __printCallCount: number }).__printCallCount = 0;
  });
  await page.getByTestId('view-local-receipt').click();
  await expect(page.getByTestId('pos-receipt')).toBeVisible();
  await settlePrintGuard();
  expect(await printCallCount()).toBe(0);

  // The owner can disable auto-print; the next successful online sale stays silent.
  await page.getByTestId('open-pos-settings').click();
  await page.getByTestId('settings-auto-print-receipt').uncheck();
  await page.getByTestId('save-pos-settings').click();
  await expect(page.getByTestId('pos-settings-panel')).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { __printCallCount: number }).__printCallCount = 0;
  });
  await completeSale();
  await settlePrintGuard();
  expect(await printCallCount()).toBe(0);
});
