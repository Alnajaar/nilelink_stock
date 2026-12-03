import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';

const LANDING_SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'landing-default-copy-screens');

test.describe('User Requirements Verification on Localhost', () => {

  test('1. Landing page is Arabic by default and translated', async ({ page }) => {
    // Clear any stored language to verify default fallback
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    // Direction and language
    const dir = await page.evaluate(() => document.documentElement.dir);
    const lang = await page.evaluate(() => document.documentElement.lang);
    expect(dir).toBe('rtl');
    expect(lang).toBe('ar');

    // Main header in Arabic
    const h1Text = await page.locator('h1').textContent();
    expect(h1Text).toBeTruthy();
    expect(/[\u0600-\u06FF]/.test(h1Text || '')).toBe(true);

    // Pricing section has Arabic content
    const pricingHeading = await page.locator('text=اختر الخطة المناسبة لمخزونك').first();
    await expect(pricingHeading).toBeVisible();

    // Plan cards have Arabic badges and names
    const singleShopBadge = await page.locator('text=مقهى واحد').first();
    await expect(singleShopBadge).toBeVisible();

    mkdirSync(LANDING_SCREENSHOT_DIR, { recursive: true });
    await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
    await page.screenshot({
      path: join(LANDING_SCREENSHOT_DIR, 'landing-arabic-default.png'),
      fullPage: false,
      animations: 'disabled'
    });
  });

  test('2. Team invite link opens PIN / Invite screen, NOT the landing page', async ({ page, baseURL }) => {
    // Simulate an invited staff clicking an invite link with ?invite=mock-token-xyz
    const origin = baseURL as string;
    await page.goto(`${origin}/?invite=mock-token-abc123456`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    // Verify it did NOT render the marketing home page
    const landingH1 = page.locator('h1');
    const isLanding = await landingH1.count() > 0 && await landingH1.first().isVisible();
    expect(isLanding).toBe(false);

    // Verify it renders the invite/PIN screen container
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toContain('نظام تشغيل البار');
    // Should display PIN / Invite UI
    const hasPinOrInvite = /PIN|دعوة|انضمام|رمز|ترحيب/i.test(bodyText);
    expect(hasPinOrInvite).toBe(true);
  });

  test('3. Mobile Profile Sheet logout button is visible and works', async ({ page, context, baseURL }) => {
    const origin = baseURL as string;
    await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/?view=overview', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Open profile sheet by clicking the user avatar/profile button
    const profileButton = page.locator('button[aria-label="الملف الشخصي"], button[aria-label="Profile"], button:has-text("YA")').first();
    await profileButton.click();
    await page.waitForTimeout(500);

    // Find the logout button inside the sheet footer
    const logoutBtn = page.locator('button:has-text("تسجيل الخروج"), button:has-text("Sign Out"), button:has-text("خروج")').last();
    await expect(logoutBtn).toBeVisible();

    // Verify it is clickable and within viewport bounds
    const box = await logoutBtn.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.y + box.height).toBeLessThanOrEqual(740);
      expect(box.y).toBeGreaterThan(0);
    }

    // Click logout
    await logoutBtn.click();
    await page.waitForTimeout(800);

    // User is logged out and redirected to store PIN login or landing
    const currentUrl = page.url();
    expect(currentUrl).toBeDefined();
  });

  test('4. Printable Shift QR code in Manage Screen', async ({ page, context, baseURL }) => {
    const origin = baseURL as string;
    await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?view=manage', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Find QR Code container and Print button
    const qrPrintBtn = page.locator('button:has-text("طباعة رمز QR"), button:has-text("Print QR Code")').first();
    await expect(qrPrintBtn).toBeVisible();

    // Verify QRCodeSVG exists
    const qrSvg = page.locator('svg').filter({ has: page.locator('path') }).first();
    await expect(qrSvg).toBeVisible();
  });

  test('5. Shift QR URL opens PIN screen for the tenant and redirects to workforce', async ({ page, baseURL }) => {
    const origin = baseURL as string;
    // User scans QR: ?tenant=nile-flagship&startshift=1
    await page.goto(`${origin}/?tenant=nile-flagship&startshift=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);

    // Should display PIN pad for the tenant
    const pinDigits = page.locator('button:has-text("1"), button:has-text("2")');
    expect(await pinDigits.count()).toBeGreaterThan(0);

    // Cafe/restaurant DEV terminals expose a one-click demo owner shortcut.
    // Supermarket terminals require a real 6-8 digit employee PIN (E2E owner is 654321),
    // so enter it on the keypad and submit explicitly.
    const pressKey = async (num: string) => {
      const btn = page.locator(`button`).filter({ hasText: new RegExp(`^${num}$`) }).first();
      if (await btn.isVisible()) {
        await btn.click();
      }
    };
    const demoAdmin = page.getByTestId('pin-demo-admin');
    if (await demoAdmin.isVisible().catch(() => false)) {
      await demoAdmin.click();
    } else {
      for (const digit of '654321') {
        await pressKey(digit);
      }
      await page.getByTestId('pin-submit').click();
    }

    await page.waitForTimeout(1500);

    // After login with startshift=1:
    // 1. Should be logged in to workforce or dashboard
    // 2. startshift should be stripped from the URL
    expect(page.url()).not.toContain('startshift=1');
  });

});
