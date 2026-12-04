import { expect, test } from '@playwright/test';

test('supermarket management screens render for owner navigation', async ({ page, context, baseURL }) => {
  const origin = baseURL as string;
  await context.request.post(`${origin}/api/e2e/session`, { data: { role: 'owner' } });
  await context.request.put(`${origin}/api/tenants/nile-flagship`, {
    data: { businessType: 'supermarket', currency: 'USD' }
  });
  await context.request.put(`${origin}/api/me/preferences`, {
    data: { language: 'en', numerals: 'latn', calendar: 'gregory' }
  });
  await page.addInitScript(() => {
    window.localStorage.setItem('nilelink.preferences', JSON.stringify({ language: 'en', numerals: 'latn', calendar: 'gregory' }));
  });

  for (const view of ['customers', 'promotions', 'expenses', 'purchasing', 'reports']) {
    await page.goto(`${origin}/?view=${view}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.management-screen').first()).toBeVisible();
  }
});
