import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

import type { CafeTenant } from '../../src/types/stock';

/**
 * TASK 6: every supermarket tenant role signs in with its own employee PIN.
 * The shell login uses /api/auth/pin and the till uses /api/pos/pin-session.
 * Neither login is bypassed with /api/e2e/session in this spec.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'pin-login-roles-screens');
const TENANT_ID = 'nile-flagship';

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    roleHint: /use your own employee PIN/i,
    posHint: /use your own PIN/i,
    quickSignIn: /quick sign-in/i,
    invalidPin: /that PIN is not correct/i,
    roles: {
      owner: 'Owner',
      manager: 'Manager',
      teamlead: 'Team lead',
      cashier: 'Cashier',
      staff: 'Employee'
    }
  },
  {
    id: 'ar',
    direction: 'rtl',
    roleHint: /استخدم رمز الدخول الخاص بك/i,
    posHint: /استخدم رمزك الخاص/i,
    quickSignIn: /دخول سريع/i,
    invalidPin: /رمز PIN غير صحيح/i,
    roles: {
      owner: 'مالك',
      manager: 'مدير',
      teamlead: 'مشرف فريق',
      cashier: 'أمين الصندوق',
      staff: 'موظف'
    }
  }
] as const;

const ROLES = [
  { id: 'owner', pin: '654321', shellRole: 'admin', labelKey: 'owner' },
  { id: 'manager', pin: '789012', shellRole: 'manager', labelKey: 'manager' },
  { id: 'teamlead', pin: '567890', shellRole: 'teamlead', labelKey: 'teamlead' },
  { id: 'staff', pin: '123456', shellRole: 'staff', labelKey: 'cashier' }
] as const;

type Language = (typeof LANGUAGES)[number];
type Viewport = (typeof VIEWPORTS)[number];
type BusinessType = CafeTenant['businessType'];

function tenantsFor(businessType: BusinessType): CafeTenant[] {
  return [{
    id: TENANT_ID,
    name: 'Supermarket Terminal',
    city: 'Cairo',
    adminEmail: 'owner@e2e.test',
    businessType,
    plan: 'Enterprise',
    planId: 'plan-enterprise',
    paidUntil: '2030-12-31',
    status: 'ACTIVE',
    currency: 'USD',
    created: '2026-01-01'
  }];
}

async function openPinScreen(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: Language,
  viewport: Viewport,
  businessType: BusinessType,
  posRoute: boolean
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;

  // Reset only the POS fixture state; the login under test is not a session stub.
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`, {
    data: { registerOpen: true }
  });
  expect(reset.ok()).toBeTruthy();

  // The built Hostinger app resolves shared links through the tenant API, so
  // seed the requested business type on the server as well as in localStorage.
  const tenant = await context.request.put(`${origin}/api/tenants/${TENANT_ID}`, {
    data: { businessType, currency: 'USD' }
  });
  expect(tenant.ok()).toBeTruthy();

  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.addInitScript(data => {
    window.localStorage.setItem('barstock_v2_tenants', JSON.stringify(data.tenants));
    window.localStorage.setItem('barstock_v2_active_tenant', 'nile-flagship');
    window.localStorage.setItem('nilelink.preferences', JSON.stringify({
      language: data.language,
      numerals: 'latn',
      calendar: 'gregory'
    }));
  }, { tenants: tenantsFor(businessType), language: language.id });

  const target = posRoute
    ? `${origin}/pos?tenant=${TENANT_ID}`
    : `${origin}/?tenant=${TENANT_ID}`;
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
  await expect(page.getByTestId('pin-login-screen')).toBeVisible();
}

async function pressPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin) {
    await page.getByTestId(`pin-digit-${digit}`).click();
  }
  await page.getByTestId('pin-submit').click();
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SCREENSHOT_DIR, `${name}.png`), fullPage: false, timeout: 30_000 });
}

async function computedRgb(
  locator: Locator,
  property: 'color' | 'backgroundColor' | 'borderTopColor' | 'outlineColor' = 'color',
  pseudoElement: string | null = null
): Promise<number[]> {
  return locator.evaluate((element, options) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return [];
    context.fillStyle = getComputedStyle(element, options.pseudoElement)[options.property];
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
  }, { property, pseudoElement });
}

function expectRgbClose(actual: number[], expected: number[], tolerance = 2): void {
  expect(actual).toHaveLength(3);
  for (let index = 0; index < 3; index += 1) {
    expect(
      Math.abs(actual[index] - expected[index]),
      `Expected rgb(${expected.join(', ')}), received rgb(${actual.join(', ')})`
    ).toBeLessThanOrEqual(tolerance);
  }
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `pin-roles-${language.id}-${viewport.id}`;

    for (const role of ROLES) {
      test(`${tag}: ${role.id} signs in on the shell and opens the till`, async ({ page, context, baseURL }) => {
        await openPinScreen(page, context, baseURL, language, viewport, 'supermarket', true);

        await expect(page.getByTestId('pin-role-hint')).toContainText(language.roleHint);
        await expect(page.getByTestId('pos-role-pin-hint')).toHaveCount(0);
        expect(await page.getByTestId('pin-display').locator('div').count()).toBe(8);
        await expect(page.getByText(language.quickSignIn)).toHaveCount(0);
        await screenshot(page, `${tag}-${role.id}-pin`);

        const shellStarted = Date.now();
        await pressPin(page, role.pin);
        await expect(page.getByTestId('store-workspace')).toHaveAttribute('data-user-role', role.shellRole);
        const shellMs = Date.now() - shellStarted;

        // /pos in the URL is honoured after login, so owner and manager also
        // reach the till without changing their normal default dashboard view.
        await expect(page.getByTestId('pos-pin-input')).toBeVisible();
        await expect(page.getByTestId('pos-role-pin-hint')).toContainText(language.posHint);
        await screenshot(page, `${tag}-${role.id}-shell`);

        const tillStarted = Date.now();
        await page.getByTestId('pos-pin-input').fill(role.pin);
        const posManualSignIn = page.getByTestId('pos-login-submit');
        if (await posManualSignIn.isVisible().catch(() => false) && await posManualSignIn.isEnabled().catch(() => false)) {
          await posManualSignIn.click().catch(() => undefined);
        }
        await expect(page.getByTestId('pos-session-role')).toContainText(language.roles[role.labelKey]);
        await expect(page.getByRole('button', { name: /Citrus Juice/ })).toBeVisible();
        const tillMs = Date.now() - tillStarted;

        await screenshot(page, `${tag}-${role.id}-till`);
        console.log(`[${tag}] ${role.id} shell PIN login: ${shellMs} ms; till PIN login: ${tillMs} ms`);
      });
    }

    test(`${tag}: an incorrect supermarket PIN is translated`, async ({ page, context, baseURL }) => {
      await openPinScreen(page, context, baseURL, language, viewport, 'supermarket', false);

      await pressPin(page, '111111');
      await expect(page.getByTestId('pin-error')).toContainText(language.invalidPin);
      await expect(page.getByTestId('pin-login-screen')).toBeVisible();
      await screenshot(page, `${tag}-invalid-pin`);
    });

    for (const businessType of ['coffee_shop', 'restaurant'] as const) {
      test(`${tag}: ${businessType} keeps the cafe quick sign-in`, async ({ page, context, baseURL }) => {
        await openPinScreen(page, context, baseURL, language, viewport, businessType, false);

        await expect(page.getByTestId('pin-role-hint')).toHaveCount(0);
        const demoAdmin = page.getByTestId('pin-demo-admin');
        if (await demoAdmin.count() > 0) {
          // Vite dev build keeps the legacy demo shortcuts.
          await expect(page.getByText(language.quickSignIn)).toBeVisible();
          await demoAdmin.click();
        } else {
          // Production builds hide DEV shortcuts; the seeded owner PIN still
          // exercises the same non-supermarket sign-in path.
          await pressPin(page, '654321');
        }
        await expect(page.getByTestId('store-workspace')).toHaveAttribute('data-user-role', 'admin');
        await screenshot(page, `${tag}-${businessType}-legacy`);
      });
    }
  }
}

test('dark PIN sign-in remains readable and keyboard-accessible on mobile and desktop', async ({
  page,
  context,
  baseURL
}) => {
  for (const viewport of VIEWPORTS) {
    await openPinScreen(page, context, baseURL, LANGUAGES[0], viewport, 'supermarket', false);
    await page.evaluate(() => window.localStorage.setItem('nilelink.theme', 'dark'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/dark/);

    const storeName = page.getByText('Supermarket Terminal', { exact: true }).first();
    await expect(storeName).toBeVisible();
    expectRgbClose(await computedRgb(storeName), [203, 213, 225]);

    const city = page.getByText(/Cairo/);
    await expect(city).toBeVisible();
    expectRgbClose(await computedRgb(city), [148, 163, 184]);

    const pinSubtitle = page.getByText(/NileLink Stock/i).last();
    await expect(pinSubtitle).toBeVisible();
    expectRgbClose(await computedRgb(pinSubtitle), [148, 163, 184]);

    const roleHint = page.getByTestId('pin-role-hint');
    await expect(roleHint).toBeVisible();
    expectRgbClose(await computedRgb(roleHint), [94, 233, 181]);

    const digit = page.getByTestId('pin-digit-1');
    await expect(digit).toBeVisible();
    expectRgbClose(await computedRgb(digit), [255, 255, 255]);
    expect(Math.max(...await computedRgb(digit, 'backgroundColor'))).toBeLessThan(100);

    const clearButton = page.getByTestId('pin-clear');
    await expect(clearButton).toBeVisible();
    expectRgbClose(await computedRgb(clearButton), [148, 163, 184]);
    expect(Math.max(...await computedRgb(clearButton, 'backgroundColor'))).toBeLessThan(100);

    await page.keyboard.press('Tab');
    await digit.focus();
    expect(await digit.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    const focusStyle = await digit.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        outlineColor: style.outlineColor,
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth)
      };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(focusStyle.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(focusStyle.outlineColor).not.toBe('transparent');

    const accessCodePrompt = page.getByRole('button', { name: /Have a Cafe Access Code/i });
    await expect(accessCodePrompt).toBeVisible();
    await accessCodePrompt.click();

    const accessCode = page.getByPlaceholder('e.g. DEMO-ENTERPRISE-01');
    await expect(accessCode).toBeVisible();
    expectRgbClose(await computedRgb(accessCode, 'color'), [255, 255, 255]);
    expectRgbClose(await computedRgb(accessCode, 'color', '::placeholder'), [148, 163, 184]);
    await accessCode.focus();
    expectRgbClose(await computedRgb(accessCode, 'borderTopColor'), [254, 154, 0]);

    const loadCode = page.getByRole('button', { name: 'Load' });
    expectRgbClose(await computedRgb(loadCode), [255, 255, 255]);
    expectRgbClose(await computedRgb(loadCode, 'backgroundColor'), [180, 83, 9]);

    await pressPin(page, '111111');
    const pinError = page.getByTestId('pin-error');
    await expect(pinError).toBeVisible();
    expectRgbClose(await computedRgb(pinError), [255, 100, 103]);
  }
});
