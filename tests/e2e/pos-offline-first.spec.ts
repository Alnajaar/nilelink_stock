import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Durable supermarket till queue. The POS backend is the real production
 * handler mounted by server.ts; only the browser connection is interrupted.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pos-offline-first-screens');
const CASHIER_PIN = '123456';
const CHARGE = /charge|تحصيل المبلغ/i;
const COMPLETE_SALE = /complete sale|إتمام البيع/i;

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  { id: 'en', direction: 'ltr', pinLabel: /cashier pin/i, signIn: /sign in/i },
  { id: 'ar', direction: 'rtl', pinLabel: /رمز أمين الصندوق/i, signIn: /تسجيل الدخول/i }
] as const;

async function openPos(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number]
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
  await page.getByRole('button', { name: /Citrus Juice/ }).waitFor();
}

async function readDurableOutbox(page: Page): Promise<{ count: number; serialized: string }> {
  return page.evaluate(() => new Promise<{ count: number; serialized: string }>((resolve, reject) => {
    const open = indexedDB.open('BarStockPro_PWA_DB');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('pos_outbox', 'readonly');
      const request = tx.objectStore('pos_outbox').getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const entries = request.result ?? [];
        db.close();
        resolve({ count: entries.length, serialized: JSON.stringify(entries) });
      };
    };
  }));
}

async function readDurableLocalState(
  page: Page
): Promise<{ heldCarts: unknown[]; receipts: Array<{ id: string; status: string; canonicalSaleId?: string }> }> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('BarStockPro_PWA_DB');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('pos_cache', 'readonly');
      const request = tx.objectStore('pos_cache').getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const rows = (request.result ?? []) as Array<{ key: string; value: unknown }>;
        const heldRow = rows.find(row => row.key.startsWith('nilelink.pos.held.'));
        const receiptRow = rows.find(row => row.key.startsWith('nilelink.pos.receipts.'));
        db.close();
        resolve({
          heldCarts: Array.isArray(heldRow?.value) ? heldRow.value : [],
          receipts: Array.isArray(receiptRow?.value)
            ? receiptRow.value as Array<{ id: string; status: string; canonicalSaleId?: string }>
            : []
        });
      };
    };
  }));
}

async function cachedCatalogCount(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('BarStockPro_PWA_DB');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('pos_cache', 'readonly');
      const request = tx.objectStore('pos_cache').count();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const count = request.result;
        db.close();
        resolve(count);
      };
    };
  }));
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `offline-${language.id}-${viewport.id}`;

    test(`${tag}: queues an offline sale durably and drains it on reconnect`, async ({
      page,
      context,
      baseURL
    }) => {
      await openPos(page, context, baseURL, language, viewport);
      expect(await cachedCatalogCount(page)).toBeGreaterThan(0);

      await context.setOffline(true);
      await expect(page.getByTestId('pos-offline-indicator')).toBeVisible();

      await page.getByRole('button', { name: /Citrus Juice/ }).click();
      await page.locator('[data-testid="pos-product"][data-product-id="bread-01"]').click();
      await expect(page.getByTestId('cart-total')).toContainText('3.63');
      await screenshot(page, `${tag}-offline-cart`);

      await page.getByRole('button', { name: CHARGE }).click();
      await page.getByRole('button', { name: COMPLETE_SALE }).click();

      await expect(page.getByTestId('pos-offline-sale')).toHaveCount(1);
      const durable = await readDurableOutbox(page);
      expect(durable.count).toBe(1);
      expect(durable.serialized).toContain('"schemaVersion":1');
      expect(durable.serialized).not.toContain('Bearer ');
      await expect(page.getByTestId('pos-local-receipt')).toHaveCount(1);
      const queuedLocal = await readDurableLocalState(page);
      expect(queuedLocal.receipts.length).toBe(1);
      expect(queuedLocal.receipts[0].status).toBe('pending');
      expect(queuedLocal.receipts[0].canonicalSaleId).toBeUndefined();
      await screenshot(page, `${tag}-queued`);

      const salePosted = page.waitForRequest(
        request => request.url().includes('/api/pos/sales') && request.method() === 'POST',
        { timeout: 20_000 }
      );
      await context.setOffline(false);
      const request = await salePosted;
      const response = await request.response();
      expect(response?.ok()).toBeTruthy();

      await expect(page.getByTestId('pos-offline-sale')).toHaveCount(0);
      expect((await readDurableOutbox(page)).count).toBe(0);
      await expect(page.getByTestId('pos-local-receipt')).toContainText(
        language.id === 'en' ? 'Synced' : 'تمت المزامنة'
      );
      const syncedLocal = await readDurableLocalState(page);
      expect(syncedLocal.receipts.length).toBe(1);
      expect(syncedLocal.receipts[0].status).toBe('synced');
      expect(syncedLocal.receipts[0].canonicalSaleId).toBeTruthy();
      expect(await page.evaluate(() => document.documentElement.dir)).toBe(language.direction);
      await screenshot(page, `${tag}-synced`);
    });

    test(`${tag}: keeps held carts across reload and cashier switch`, async ({
      page,
      context,
      baseURL
    }) => {
      await openPos(page, context, baseURL, language, viewport);
      await page.getByRole('button', { name: /Citrus Juice/ }).click();
      await page.getByTestId('hold-cart').click();
      await expect(page.getByTestId('pos-held-carts')).toBeVisible();

      const stored = await readDurableLocalState(page);
      expect(stored.heldCarts.length).toBe(1);
      expect(JSON.stringify(stored.heldCarts)).not.toContain('overrideToken');
      await screenshot(page, `${tag}-held`);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByLabel(language.pinLabel).fill(CASHIER_PIN);
      const manualSignIn = page.getByRole('button', { name: language.signIn });
      if (await manualSignIn.isVisible().catch(() => false) && await manualSignIn.isEnabled().catch(() => false)) {
        await manualSignIn.click().catch(() => undefined);
      }
      await page.getByTestId('pos-held-carts').waitFor();
      await expect(page.getByTestId('recall-held')).toHaveCount(1);

      await page.getByTestId('recall-held').click();
      await expect(page.getByTestId('pos-held-carts')).toHaveCount(0);
      await expect(page.getByTestId('cart-total')).toBeVisible();
      expect((await readDurableLocalState(page)).heldCarts.length).toBe(0);
      await screenshot(page, `${tag}-recalled`);
    });
  }
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    timeout: 30_000
  });
}
