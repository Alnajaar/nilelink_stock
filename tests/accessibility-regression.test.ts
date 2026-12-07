import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

function relativeLuminance(hex: string): number {
  const channels = hex.match(/[\da-f]{2}/gi)?.map(channel => Number.parseInt(channel, 16) / 255);
  assert.ok(channels && channels.length === 3);
  const linear = channels.map(channel => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first: string, second: string): number {
  const one = relativeLuminance(first);
  const two = relativeLuminance(second);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

test('profile and mobile navigation drawers have modal keyboard semantics', () => {
  const profile = read('src/components/ProfileSheet.tsx');
  const modalInert = read('src/utils/modalInert.ts');
  assert.match(profile, /role="dialog"/);
  assert.match(profile, /aria-modal="true"/);
  assert.match(profile, /aria-labelledby="profile-sheet-title"/);
  assert.match(profile, /event\.key === 'Escape'/);
  assert.match(profile, /event\.key !== 'Tab'/);
  assert.match(profile, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(profile, /lockBackgroundForModal/);
  assert.match(profile, /unlockBackground/);

  const navigation = read('src/components/Navigation.tsx');
  assert.match(navigation, /createPortal/);
  assert.match(navigation, /document\.body/);
  assert.match(navigation, /role="dialog"/);
  assert.match(navigation, /aria-modal="true"/);
  assert.match(navigation, /aria-expanded=\{showMobileMore\}/);
  assert.match(navigation, /event\.key === 'Escape'/);
  assert.match(navigation, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(navigation, /lockBackgroundForModal/);
  assert.match(navigation, /unlockBackground/);

  assert.match(modalInert, /previousInert/);
  assert.match(modalInert, /previousAttribute/);
  assert.match(modalInert, /\.inert = true/);
  assert.match(modalInert, /current\.previousInert/);
  assert.match(modalInert, /root\.removeAttribute\('inert'\)/);
});

test('POS focus and light retail CTA expose accessible contrast treatments', () => {
  const pos = read('src/components/PosScreen.tsx');
  const css = read('src/index.css');
  assert.match(pos, /className="pos-search /);
  assert.doesNotMatch(pos, /className="pos-search[^"]*\boutline-none\b/);
  assert.match(css, /--focus-ring: #b45309;/);
  assert.match(css, /\.dark \{[\s\S]*?--focus-ring: #fbbf24;/);
  assert.match(css, /:focus-visible \{[\s\S]*?outline: 2px solid var\(--focus-ring\)/);
  assert.match(css, /\.pos-search:focus-visible[\s\S]*?outline: 3px solid var\(--focus-ring\)/);
  assert.match(css, /\[data-business-type='supermarket'\][\s\S]*?--retail-on-accent-hover: #ffffff;/);
  assert.match(css, /\.dark \[data-business-type='supermarket'\][\s\S]*?--retail-on-accent-hover: #1c1403;/);
  assert.match(css, /\.retail-primary:hover[\s\S]*?color: var\(--retail-on-accent-hover\)/);

  assert.ok(contrastRatio('#b45309', '#f8fafc') >= 3);
  assert.ok(contrastRatio('#fbbf24', '#111a2e') >= 3);
  assert.ok(contrastRatio('#d97706', '#1c1403') >= 4.5);
  assert.ok(contrastRatio('#b45309', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#fcd34d', '#1c1403') >= 4.5);
});

test('theme controls synchronize, expose state, and toast announcements are localized', () => {
  const toggle = read('src/components/ThemeToggle.tsx');
  const theme = read('src/hooks/useTheme.ts');
  const toast = read('src/components/Toast.tsx');

  assert.match(toggle, /aria-pressed=\{active\}/);
  assert.match(toggle, /aria-label=\{option\.label\}/);
  assert.match(toggle, /t\('common:switchTheme'\)/);
  assert.match(theme, /THEME_CHANGE_EVENT/);
  assert.match(theme, /window\.addEventListener\('storage'/);
  assert.match(toast, /role=\{type === 'ok' \? 'status' : 'alert'\}/);
  assert.match(toast, /aria-live=\{type === 'ok' \? 'polite' : 'assertive'\}/);
  assert.match(toast, /aria-label=\{t\('common:close'\)\}/);
});

test('first paint theme boot script is CSP-compatible and safe', () => {
  const html = read('index.html');
  assert.match(html, /nilelink\.theme/);
  assert.match(html, /document\.documentElement\.classList\.toggle\('dark'/);
  assert.match(html, /document\.documentElement\.style\.colorScheme/);
  assert.match(html, /catch \(_error\)/);
});
