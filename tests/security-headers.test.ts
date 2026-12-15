import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { json, verificationHtmlHeaders } from '../functions/api/_lib/security';

test('JSON API responses include security headers', () => {
  const response = json({ ok: true });

  assert.equal(response.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains; preload');
  assert.equal(response.headers.get('Referrer-Policy'), 'same-origin');
  assert.match(response.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('permissions policy allows the shipped shift geolocation feature', () => {
  const headers = readFileSync('public/_headers', 'utf8');
  const policy = headers.match(/^\s*Permissions-Policy:\s*(.+)$/m)?.[1] ?? '';

  assert.match(policy, /camera=\(self\)/);
  assert.match(policy, /geolocation=\(self\)/, 'the shift QR geofence needs same-origin geolocation');
  assert.match(policy, /microphone=\(\)/);
  assert.match(policy, /payment=\(\)/);
  assert.match(policy, /usb=\(\)/);
});

test('static Content Security Policy permits required font and analytics requests', () => {
  const headers = readFileSync('public/_headers', 'utf8');
  const policy = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1] ?? '';

  assert.match(policy, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
  assert.match(policy, /connect-src[^;]*https:\/\/fonts\.googleapis\.com/);
  assert.match(policy, /connect-src[^;]*https:\/\/fonts\.gstatic\.com/);
  assert.match(policy, /connect-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
});

test('server-rendered verification pages carry the same security headers as JSON', () => {
  const headers = verificationHtmlHeaders();
  const jsonHeaders = json({ ok: true }).headers;

  assert.match(headers['Content-Security-Policy'], /form-action 'self'/);
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(headers['Strict-Transport-Security'], jsonHeaders.get('Strict-Transport-Security'));
  assert.equal(headers['Content-Security-Policy'], jsonHeaders.get('Content-Security-Policy'));
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Referrer-Policy'], 'same-origin');
  assert.equal(headers['Cache-Control'], 'no-store');
});
