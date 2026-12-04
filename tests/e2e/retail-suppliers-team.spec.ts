import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * TASK 8: supermarket supplier and team views. The retail search, linked-product
 * counts and cashier PIN copy are gated by the business-type registry. Cafe and
 * restaurant keep their original supplier/team screens in the same run.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'retail-suppliers-team-screens');
const TENANT_ID = 'nile-flagship';
const EMPLOYEE_PIN = '135790';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    addSupplier: /add supplier/i,
    addItem: /add item/i,
    addMember: /add team member/i,
    linkedOne: /1 linked products/i,
    assigned: /assigned products/i,
    cashier: /cashier \(POS, Sales, Count\)/i,
    posHint: /cashiers use this PIN/i,
    cafeSupplierSubtitle: /direct distributor contacts/i,
    cafeTeamSubtitle: /manage team access/i,
    noMatch: /no suppliers match/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    addSupplier: /إضافة مورد/,
    addItem: /إضافة صنف/,
    addMember: /إضافة عضو فريق/,
    linkedOne: /1 أصناف مرتبطة/,
    assigned: /الأصناف المرتبطة/,
    cashier: /أمين صندوق \(نقطة البيع/,
    posHint: /يستخدم أمين الصندوق/,
    cafeSupplierSubtitle: /جهات اتصال الموزعين وشروط الدفع/,
    cafeTeamSubtitle: /إدارة وصول الفريق/,
    noMatch: /لا يوجد موردون يطابقون/
  }
] as const;

type Language = (typeof LANGUAGES)[number];
type Viewport = (typeof VIEWPORTS)[number];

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
  return origin;
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    timeout: 30_000
  });
}

/** Navigate inside the SPA so locally added stock is not replaced by a reload. */
async function openView(page: Page, view: 'manage' | 'suppliers' | 'team'): Promise<void> {
  const width = page.viewportSize()?.width ?? 1280;
  if (width >= 640) {
    await page.getByTestId(`nav-desktop-${view}`).click();
    return;
  }
  const primary = page.getByTestId(`nav-mobile-${view}`);
  if (await primary.isVisible()) {
    await primary.click();
    return;
  }
  await page.getByTestId('nav-more').click();
  await page.getByTestId(`nav-drawer-${view}`).click();
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `retail-team-${language.id}-${viewport.id}`;

    test(`${tag}: supplier links and cashier team access are retail-only`, async ({
      page,
      context,
      baseURL
    }) => {
      const supplierName = `Retail Dairy ${language.id}`;
      const itemName = `Linked Milk ${language.id}`;
      const origin = await prepare(page, context, baseURL, language, viewport);

      // --- retail supplier directory ---------------------------------------
      await page.goto(`${origin}/?view=suppliers`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
      const search = page.getByTestId('retail-supplier-search');
      await expect(search).toBeVisible();

      await page.getByTestId('supplier-add-button').click();
      await page.getByTestId('supplier-name-input').fill(supplierName);
      await page.getByTestId('supplier-category-input').fill('Dairy');
      await page.getByTestId('supplier-submit').click();
      const supplierCard = page.locator('[data-testid^="supplier-card-"]').filter({ hasText: supplierName });
      await expect(supplierCard).toBeVisible();
      await expect(supplierCard).toContainText(language.assigned);

      // Assign stock through the existing add-item flow, then return without a
      // reload so the locally saved catalog stays authoritative in this test.
      await openView(page, 'manage');
      await page.getByRole('button', { name: language.addItem }).first().click();
      await page.getByTestId('add-item-name').fill(itemName);
      await page.getByTestId('add-item-selling-price').fill(language.id === 'ar' ? '3,50' : '3.50');
      await page.getByTestId('add-item-supplier').selectOption({ label: supplierName });
      await page.getByTestId('add-item-submit').click();

      await openView(page, 'suppliers');
      const linkedCard = page.locator('[data-testid^="supplier-card-"]').filter({ hasText: supplierName });
      await expect(linkedCard).toContainText(language.linkedOne);
      await expect(linkedCard).toContainText(itemName);
      await screenshot(page, `${tag}-suppliers`);

      await search.fill(itemName);
      await expect(linkedCard).toBeVisible();
      await expect(page.locator('[data-testid^="supplier-card-"]')).toHaveCount(1);
      await search.fill('no-such-supplier');
      await expect(page.getByText(language.noMatch)).toBeVisible();
      await search.fill('');

      // --- retail team / cashier PINs --------------------------------------
      await openView(page, 'team');
      await page.getByRole('button', { name: language.addMember }).first().click();
      await expect(page.getByTestId('team-pos-access-hint')).toContainText(language.posHint);
      await page.getByTestId('team-name-input').fill(`Cashier ${language.id}`);
      await page.getByTestId('team-pin-input').fill(EMPLOYEE_PIN);
      await expect(page.getByTestId('team-role-select')).toContainText(language.cashier);
      await page.getByTestId('team-role-select').selectOption('cashier');
      await page.locator('input[type="number"]').first().fill('12');
      await page.getByTestId('team-add-submit').click();
      await expect(page.locator('[data-testid^="team-role-"]').filter({ hasText: language.cashier }).last()).toBeVisible();
      await screenshot(page, `${tag}-team`);

      // --- cafe/restaurant regression in the same browser context ----------
      for (const legacyType of ['coffee_shop', 'restaurant'] as const) {
        const label = legacyType === 'coffee_shop' ? 'cafe' : legacyType;
        await context.request.put(`${origin}/api/tenants/${TENANT_ID}`, {
          data: { businessType: legacyType }
        });
        await page.goto(`${origin}/?view=suppliers`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('retail-supplier-search')).toHaveCount(0);
        await expect(page.getByText(language.cafeSupplierSubtitle)).toBeVisible();
        await screenshot(page, `${tag}-${label}-suppliers`);

        await page.goto(`${origin}/?view=team`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('team-pos-access-hint')).toHaveCount(0);
        await expect(page.getByText(language.cafeTeamSubtitle)).toBeVisible();
        await page.getByRole('button', { name: language.addMember }).first().click();
        await expect(page.getByTestId('team-role-select')).not.toContainText(language.cashier);
        await screenshot(page, `${tag}-${label}-team`);
      }
    });
  }
}
