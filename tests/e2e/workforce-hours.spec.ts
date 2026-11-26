import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Supermarket working hours on the shared workforce screen.
 *
 * The suite checks the mobile and desktop layouts in English and Arabic, the
 * manager schedule and review controls, the employee own-hours view, and that
 * cafe and restaurant tenants keep the original workforce screen without the
 * supermarket-only panel.
 */
const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'workforce-hours-screens');

const VIEWPORTS = [
  { id: '360', width: 360, height: 740 },
  { id: '1280', width: 1280, height: 900 }
] as const;

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    panelTitle: /supermarket working hours/i,
    scheduleTitle: /working schedules/i,
    swapTitle: /shift swaps/i,
    reviewTitle: /missed punches and corrections/i,
    reviewQueue: /time review queue/i,
    myHistory: /my working hours/i,
    auditTitle: /time entry audit trail/i,
    baseTitle: /workforce & time/i,
    addSchedule: /add schedule/i,
    submitReview: /submit review/i,
    approve: /approve/i
  },
  {
    id: 'ar',
    direction: 'rtl',
    panelTitle: /ساعات العمل في السوبر ماركت/,
    scheduleTitle: /جداول العمل/,
    swapTitle: /تبديل الورديات/,
    reviewTitle: /نسيان التسجيل والتصحيحات/,
    reviewQueue: /قائمة مراجعات الدوام/,
    myHistory: /ساعات عملي/,
    auditTitle: /سجل مراجعة تسجيل الدوام/,
    baseTitle: /القوى العاملة والوقت/,
    addSchedule: /إضافة جدول/,
    submitReview: /إرسال المراجعة/,
    approve: /اعتماد/
  }
] as const;

interface OpenWorkforceOptions {
  businessType?: 'supermarket' | 'coffee_shop' | 'restaurant';
  role?: 'owner' | 'manager' | 'employee';
}

async function openWorkforce(
  page: Page,
  context: BrowserContext,
  baseURL: string | undefined,
  language: (typeof LANGUAGES)[number],
  viewport: (typeof VIEWPORTS)[number],
  options: OpenWorkforceOptions = {}
): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const origin = baseURL as string;
  const reset = await context.request.post(`${origin}/api/e2e/pos/reset`);
  expect(reset.ok()).toBeTruthy();
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: options.role ?? 'manager' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
    data: { businessType: options.businessType ?? 'supermarket', currency: 'USD' }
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
  await page.goto(`${origin}/?view=workforce`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('dir', language.direction);
  await expect(page.getByRole('heading', { name: language.baseTitle })).toBeVisible();
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => undefined);
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
    animations: 'disabled',
    timeout: 60_000
  });
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    const tag = `workforce-hours-${language.id}-${viewport.id}`;

    test(`${tag}: manager schedules staff and reviews a missed punch`, async ({ page, context, baseURL }) => {
      await openWorkforce(page, context, baseURL, language, viewport, { role: 'manager' });

      await expect(page.getByTestId('workforce-supermarket-panel')).toBeVisible();
      await expect(page.getByTestId('workforce-schedule-panel')).toBeVisible();
      await expect(page.getByTestId('workforce-time-review-queue')).toBeVisible();
      await expect(page.getByTestId('workforce-audit-trail')).toBeVisible();
      await screenshot(page, `${tag}-manager`);

      await page.getByTestId('workforce-schedule-name').fill('Morning');
      await page.getByTestId('workforce-schedule-start').fill('08:00');
      await page.getByTestId('workforce-schedule-end').fill('16:00');
      await page.getByTestId('workforce-schedule-submit').click();
      await expect(page.getByTestId('workforce-schedule-panel')).toContainText('Morning');
      await expect(page.getByText(language.scheduleTitle)).toBeVisible();
      await screenshot(page, `${tag}-schedule-created`);

      await page.getByTestId('workforce-review-kind').selectOption('missed_clock_in');
      await page.getByTestId('workforce-review-clock-in').fill('2026-11-24T08:00');
      await page.getByTestId('workforce-review-clock-out').fill('2026-11-24T16:00');
      await page.getByTestId('workforce-review-break').fill('30');
      await page.getByTestId('workforce-review-reason').fill('Forgot to scan the staff badge');
      await page.getByTestId('workforce-review-submit').click();
      await expect(page.getByTestId('workforce-time-review-queue')).toContainText('Forgot to scan the staff badge');
      await screenshot(page, `${tag}-review-queued`);

      const approve = page.locator('[data-testid^="workforce-review-approve-"]:visible').first();
      await approve.click();
      await expect(page.getByTestId('workforce-time-review-queue')).toContainText('approved');
      await screenshot(page, `${tag}-review-approved`);
    });

    test(`${tag}: employee sees own hours but no manager controls`, async ({ page, context, baseURL }) => {
      await openWorkforce(page, context, baseURL, language, viewport, { role: 'employee' });

      await expect(page.getByTestId('workforce-supermarket-panel')).toBeVisible();
      await expect(page.getByTestId('workforce-my-hours-history')).toBeVisible();
      await expect(page.getByTestId('workforce-schedule-panel')).toHaveCount(0);
      await expect(page.getByTestId('workforce-audit-trail')).toHaveCount(0);
      await screenshot(page, `${tag}-employee`);
    });
  }

  for (const businessType of ['coffee_shop', 'restaurant'] as const) {
    test(`workforce-hours-${language.id}-${businessType}: keeps the original screen`, async ({ page, context, baseURL }) => {
      await openWorkforce(page, context, baseURL, language, VIEWPORTS[1], { businessType });

      await expect(page.getByRole('heading', { name: language.baseTitle })).toBeVisible();
      await expect(page.getByTestId('workforce-supermarket-panel')).toHaveCount(0);
      await screenshot(page, `workforce-hours-${language.id}-${businessType}`);
    });
  }
}
