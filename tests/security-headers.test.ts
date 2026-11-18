import assert from 'node:assert/strict';
import test from 'node:test';
import { json } from '../functions/api/_lib/security';

test('JSON API responses include security headers', () => {
  const response = json({ ok: true });

  assert.equal(response.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains; preload');
  assert.equal(response.headers.get('Referrer-Policy'), 'same-origin');
  assert.match(response.headers.get('Content-Security-Policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
});
