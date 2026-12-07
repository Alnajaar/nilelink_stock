import { expect, test } from '@playwright/test';

test('public landing page exposes metadata and keeps non-production hosts out of search', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' });

  await expect(page).toHaveTitle(/NileLink Stock/i);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /\S+/);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /\S+/);
  await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute('content', /\S+/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://stock.nilelink.app/'
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex,nofollow'
  );

  const robots = await page.request.get('/robots.txt');
  expect(robots.ok()).toBeTruthy();
  expect(await robots.text()).toContain('Sitemap: https://stock.nilelink.app/sitemap.xml');

  const sitemap = await page.request.get('/sitemap.xml');
  expect(sitemap.ok()).toBeTruthy();
  expect(await sitemap.text()).toContain('<loc>https://stock.nilelink.app/</loc>');
});

test('application and receipt entry URLs are not indexable', async ({ page }) => {
  for (const path of ['/?view=take', '/?mode=superadmin', '/?receipt=example']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
  }
});
