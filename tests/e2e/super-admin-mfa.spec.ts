import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Section 1 go-live: the Super Admin sign-in page now collects the TOTP code
 * that the API verifies on setup, login and password change. Check the shipped
 * bilingual form at both supported breakpoints and keep visual evidence.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'super-admin-mfa-screens');

const VIEWPORTS = [
  { id: '360', width: 360, height: 800 },
  { id: '1280', width: 1280, height: 800 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    totpLabel: /authenticator code/i,
    pinLabel: /super admin pin/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    totpLabel: /رمز تطبيق المصادقة/,
    pinLabel: /رمز دخول المشرف العام/
  }
] as const;

type Language = (typeof LANGUAGES)[number];
type Viewport = (typeof VIEWPORTS)[number];

async function prepare(
  page: Page,
  baseURL: string | undefined,
  language: Language,
  viewport: Viewport
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  await page.addInitScript(languageId => {
    window.localStorage.setItem(
      'nilelink.preferences',
      JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
    );
  }, language.id);
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(`${origin}/?mode=superadmin`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `admin-mfa-${language.id}-${viewport.id}`;

    test(`${tag}: Super Admin sign-in collects PIN and authenticator code`, async ({
      page,
      baseURL
    }) => {
      await prepare(page, baseURL, language, viewport);
      await expect(page.getByText(/private platform administration|إدارة المنصة الخاصة/i)).toBeVisible();

      const pin = page.locator('input[autocomplete="off"][inputmode="numeric"]');
      await expect(pin).toBeVisible();
      await expect(pin).toHaveAttribute('pattern', '[0-9]{6,8}');

      const totp = page.locator('input[autocomplete="one-time-code"]');
      await expect(totp).toBeVisible();
      await expect(totp).toHaveAttribute('pattern', '[0-9]{6}');
      await expect(totp).toHaveAttribute('maxlength', '6');
      await expect(totp.locator('xpath=../..')).toContainText(language.totpLabel);
      await expect(page.locator('form')).toContainText(language.pinLabel);

      await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `${tag}.png`),
        fullPage: false,
        animations: 'disabled',
        timeout: 60_000
      });
    });
  }
}
