import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Per-tenant category customisation: an owner creates a category with a custom
 * color and image, and the POS category filter plus product tiles pick the
 * styling up from the real catalog API. Covers English desktop and Arabic RTL.
 */

const CASHIER_PIN = '123456';
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

const SCENARIOS = [
  {
    id: 'en',
    direction: 'ltr',
    pinLabel: /cashier pin/i,
    signIn: /sign in/i,
    viewport: { width: 1280, height: 900 }
  },
  {
    id: 'ar',
    direction: 'rtl',
    pinLabel: /رمز أمين الصندوق/i,
    signIn: /تسجيل الدخول/i,
    viewport: { width: 360, height: 800 }
  }
] as const;

async function prepare(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  scenario: (typeof SCENARIOS)[number]
): Promise<string> {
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
    data: { language: scenario.id, numerals: 'latn', calendar: 'gregory' }
  });
  await page.addInitScript(languageId => {
    window.localStorage.setItem(
      'nilelink.preferences',
      JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
    );
  }, scenario.id);
  await page.setViewportSize(scenario.viewport);
  return origin;
}

for (const scenario of SCENARIOS) {
  test(`category-${scenario.id}: owner colours, images and re-uses a POS category`, async ({
    page,
    context,
    baseURL
  }) => {
    const origin = await prepare(page, context, baseURL, scenario);

    await page.goto(`${origin}/?view=stock`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('dir', scenario.direction);
    await expect(page.getByTestId('inventory-scale-screen')).toBeVisible();

    await page.getByTestId('inventory-scale-manage-categories').click();
    await expect(page.getByTestId('category-manager-name')).toBeVisible();

    await page.getByTestId('category-manager-name').fill('Drinks');
    await page.getByTestId('category-manager-name-ar').fill('مشروبات');
    await page.getByRole('button', { name: '#7C3AED' }).click();
    await page.getByTestId('category-manager-image').setInputFiles({
      name: 'drinks.png',
      mimeType: 'image/png',
      buffer: ONE_PIXEL_PNG
    });
    await expect(
      page.getByTestId('category-manager-image').locator('..').locator('img')
    ).toBeVisible();
    await page.getByTestId('category-manager-save').click();

    await expect(page.getByTestId('category-manager-list')).toContainText('Drinks');
    await page.screenshot({
      path: `test-results/category-${scenario.id}-manager.png`,
      fullPage: false
    });

    await page.goto(`${origin}/pos`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel(scenario.pinLabel).waitFor();
    await page.getByLabel(scenario.pinLabel).fill(CASHIER_PIN);
    const manualSignIn = page.getByRole('button', { name: scenario.signIn });
    if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
      await manualSignIn.click().catch(() => undefined);
    }
    await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();

    const drinks = scenario.viewport.width >= 768
      ? page.locator('[data-testid="pos-category-rail"][data-category="Drinks"]')
      : page.locator('[data-testid="pos-category"][data-category="Drinks"]');
    await expect(drinks).toBeVisible();
    await expect(drinks.locator('img')).toBeVisible();
    expect(await drinks.evaluate(element => getComputedStyle(element).borderColor)).toBe(
      'rgb(124, 58, 237)'
    );

    await drinks.click();
    await expect(drinks).toHaveAttribute('aria-pressed', 'true');
    expect(await drinks.evaluate(element => (element as HTMLElement).style.backgroundColor)).toBe(
      'rgb(124, 58, 237)'
    );
    const bakery = scenario.viewport.width >= 768
      ? page.locator('[data-testid="pos-category-rail"][data-category="Bakery"]')
      : page.locator('[data-testid="pos-category"][data-category="Bakery"]');
    await expect(bakery).toBeVisible();
    await page.screenshot({
      path: `test-results/category-${scenario.id}-pos.png`,
      fullPage: false
    });

    const response = await context.request.get(
      `${origin}/api/inventory/categories?tenantId=nile-flagship`
    );
    expect(response.ok()).toBeTruthy();
    const payload = (await response.json()) as {
      categories: Array<{ name: string; color: string; imageUrl?: string }>;
    };
    const saved = payload.categories.find(entry => entry.name === 'Drinks');
    expect(saved?.color).toBe('#7C3AED');
    expect(saved?.imageUrl ?? '').toMatch(/^data:image\//);

    const cleanup = await context.request.post(`${origin}/api/e2e/pos/reset`, {
      data: { registerOpen: true }
    });
    expect(cleanup.ok()).toBeTruthy();
  });
}
