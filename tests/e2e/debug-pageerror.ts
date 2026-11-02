import { chromium } from '@playwright/test';

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
await context.request.post('http://127.0.0.1:4173/api/e2e/session', { data: { role: 'owner' } });
await context.request.put('http://127.0.0.1:4173/api/me/preferences', {
  data: { language: 'ar', numerals: 'latn', calendar: 'gregory' }
});
await page.addInitScript(() => {
  window.localStorage.setItem(
    'nilelink.preferences',
    JSON.stringify({ language: 'ar', numerals: 'latn', calendar: 'gregory' })
  );
});
await page.goto('http://127.0.0.1:4173/?view=overview', { waitUntil: 'domcontentloaded' });
await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
await page.waitForTimeout(800);

const texts = await page.evaluate(() => {
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = (node.textContent || '').trim();
    if (text && /[A-Za-z]/.test(text)) {
      const parent = node.parentElement;
      out.push(`<${parent?.tagName.toLowerCase()} class="${parent?.className?.toString().slice(0, 50)}"> ${text}`);
    }
    node = walker.nextNode();
  }
  return out;
});
console.log(texts.join('\n'));
await browser.close();
