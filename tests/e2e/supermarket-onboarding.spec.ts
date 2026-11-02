import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'supermarket-onboarding');
const LANGUAGES = [
  { id: 'en', direction: 'ltr', cta: /Start 14-Day Free Trial/, type: /Supermarket/, namePlaceholder: 'e.g. Market Square', plan: /Continue to Plan Selection/, growthPlan: 'Growth', branch: /Continue to Branch & Operations/, heading: /Set up your store departments/, loadDemo: /Load demo products/ },
  { id: 'ar', direction: 'rtl', cta: /ابدأ تجربة مجانية/, type: /سوبرماركت/, namePlaceholder: 'مثال: سوق المدينة', plan: /المتابعة إلى اختيار الباقة/, growthPlan: 'النمو', branch: /المتابعة إلى الفرع والعمليات/, heading: /إعداد أقسام المتجر/, loadDemo: /تحميل المنتجات التجريبية/ }
] as const;
const VIEWPORTS = [
  { id: 'phone', width: 360, height: 740 },
  { id: 'desktop', width: 1280, height: 900 }
] as const;

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    test(`Supermarket onboarding · ${language.id} · ${viewport.id}`, async ({ page }) => {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(languageId => {
        window.localStorage.setItem(
          'nilelink.preferences',
          JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
        );
      }, language.id);
      await page.goto('/', { waitUntil: 'domcontentloaded' });

      await page.getByRole('button', { name: language.cta }).click();
      await page.getByRole('button', { name: language.type }).click();
      await expect(page.getByRole('heading', { name: language.id === 'en' ? 'Supermarket Setup' : 'إعداد السوبرماركت' })).toBeVisible();
      await page.getByPlaceholder(language.namePlaceholder).fill('Market Square');
      await page.locator('input[type="email"]').fill('owner@marketsquare.test');
      await page.locator('input[type="password"]').fill('TestPassword!123');
      await page.getByRole('button', { name: language.plan }).click();
      await expect(page.locator('h4', { hasText: language.growthPlan }).first()).toBeVisible();
      await page.getByRole('button', { name: language.branch }).click();

      await expect(page.getByRole('heading', { name: language.heading })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
      await expect(page.getByRole('checkbox')).toHaveCount(10);
      await expect(page.getByRole('button', { name: language.loadDemo })).toHaveAttribute('aria-pressed', 'false');
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `supermarket-onboarding-${language.id}-${viewport.id}.png`),
        fullPage: false
      });
    });
  }
}