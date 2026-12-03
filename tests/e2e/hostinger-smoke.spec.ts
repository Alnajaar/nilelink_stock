import { expect, test } from '@playwright/test';
import { PREFERENCES_STORAGE_KEY } from '../../src/i18n/preferences.ts';

const languages = ['en', 'ar'] as const;

for (const language of languages) {
  test(`Hostinger contract: ${language}`, async ({ page }) => {
    const health = await page.request.get('/api/health');
    expect([200, 503]).toContain(health.status());
    expect(health.headers()['content-type']).toContain('application/json');
    expect((await health.json()).status).toBeTruthy();

    const missing = await page.request.get('/api/definitely-not-a-route');
    expect(missing.status()).toBe(404);
    expect(missing.headers()['content-type']).toContain('application/json');
    expect((await missing.json()).error).toBe('route_not_found');

    const preflight = await page.request.fetch('/api/health', { method: 'OPTIONS' });
    expect(preflight.status()).toBe(405);
    expect((await preflight.json()).error).toBe('cors_not_supported');

    const directEntry = await page.request.get('/api.php');
    expect(directEntry.status()).toBe(404);
    expect((await directEntry.json()).error).toBe('route_not_found');

    await page.goto('/?view=take');
    await page.evaluate(
      ({ key, lang }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({ language: lang, numerals: 'latn', calendar: 'gregory' })
        );
      },
      { key: PREFERENCES_STORAGE_KEY, lang: language }
    );
    expect(await page.evaluate((key) => window.localStorage.getItem(key), PREFERENCES_STORAGE_KEY)).toContain(
      `"language":"${language}"`
    );
    await page.reload();
    expect(await page.evaluate((key) => window.localStorage.getItem(key), PREFERENCES_STORAGE_KEY)).toContain(
      `"language":"${language}"`
    );
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(page.locator('html')).toHaveAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');

    const shell = await page.request.get('/');
    expect(shell.status()).toBe(200);
    expect(shell.headers()['content-security-policy']).toContain("default-src 'self'");
    expect(shell.headers()['permissions-policy']).toContain('camera=(self)');
    expect(shell.headers()['permissions-policy']).toContain('geolocation=(self)');

    const serviceWorker = await page.request.get('/sw.js');
    expect(serviceWorker.status()).toBe(200);
    expect(serviceWorker.headers()['service-worker-allowed']).toBe('/');

    const manifest = await page.request.get('/manifest.json');
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()['content-type']).toContain('json');
  });
}
