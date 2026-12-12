import assert from 'node:assert/strict';
import test from 'node:test';
import {
  constantTimeEqual,
  devAuthBypassEnabled,
  generateTotp,
  hashPassword,
  hmacSha256,
  HttpError,
  passwordHashNeedsRehash,
  readJson,
  requireSameOrigin,
  requireSuperAdminMfa,
  superAdminPinConfigured,
  verifyTotp
} from '../functions/api/_lib/security.ts';
import { LicenseManager } from '../src/services/licenseService.ts';

test('password hashes are salted and verify deterministically', async () => {
  const first = await hashPassword('a sufficiently long password');
  const sameSalt = await hashPassword('a sufficiently long password', first.salt);
  const different = await hashPassword('a sufficiently long password');

  assert.equal(first.hash, sameSalt.hash);
  assert.match(first.salt, /^pbkdf2-sha256\$600000\$/);
  assert.equal(passwordHashNeedsRehash(first.salt), false);
  assert.notEqual(first.salt, different.salt);
  assert.notEqual(first.hash, different.hash);

  const legacy = await hashPassword('a sufficiently long password', 'legacy-salt');
  assert.equal(passwordHashNeedsRehash(legacy.salt), true);
  assert.equal(legacy.hash, (await hashPassword('a sufficiently long password', legacy.salt)).hash);
});

test('PIN lookup uses a keyed HMAC digest', async () => {
  const digest = await hmacSha256('server-only-pepper', 'tenant:123456');

  assert.equal(digest, await hmacSha256('server-only-pepper', 'tenant:123456'));
  assert.notEqual(digest, await hmacSha256('different-pepper', 'tenant:123456'));
  assert.notEqual(digest, await hmacSha256('server-only-pepper', 'other-tenant:123456'));
});

const TOTP_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('TOTP verifier accepts the RFC 6238 SHA-1 test vector', async () => {
  assert.equal(await verifyTotp(TOTP_SECRET, '287082', 59_000), true);
  assert.equal(await verifyTotp(TOTP_SECRET, '000000', 59_000), false);
  assert.equal(await generateTotp(TOTP_SECRET, 59_000), '287082');
});

test('Super Admin MFA is required in production and skippable only by local dev', async () => {
  const strict = { BOOTSTRAP_ADMIN_TOTP_SECRET: TOTP_SECRET };
  const now = Date.now();
  const current = await generateTotp(TOTP_SECRET, now);

  await assert.doesNotReject(requireSuperAdminMfa(strict, current));
  await assert.rejects(
    requireSuperAdminMfa(strict, '000000'),
    (error: unknown) => error instanceof HttpError && error.status === 401
  );
  await assert.rejects(
    requireSuperAdminMfa({}, current),
    (error: unknown) => error instanceof HttpError && error.status === 503
  );
  await assert.doesNotReject(requireSuperAdminMfa({
    BOOTSTRAP_ADMIN_TOTP_SECRET: TOTP_SECRET,
    ALLOW_INSECURE_AUTH: '1'
  }, '000000'));
  await assert.rejects(
    requireSuperAdminMfa({
      BOOTSTRAP_ADMIN_TOTP_SECRET: TOTP_SECRET,
      ALLOW_INSECURE_AUTH: '1',
      CF_PAGES: '1'
    }, '000000'),
    (error: unknown) => error instanceof HttpError && error.status === 401
  );
  assert.equal(devAuthBypassEnabled({ ALLOW_INSECURE_AUTH: '1' }), true);
  assert.equal(devAuthBypassEnabled({ ALLOW_INSECURE_AUTH: '1', CF_PAGES: '1' }), false);
  assert.equal(devAuthBypassEnabled({ ALLOW_INSECURE_AUTH: '1', CF_PAGES: 'false' }), false);
  assert.equal(devAuthBypassEnabled({}), false);

  await assert.rejects(
    requireSuperAdminMfa({
      ALLOW_INSECURE_AUTH: '1',
      CF_PAGES: '1',
      BOOTSTRAP_ADMIN_TOTP_SECRET: TOTP_SECRET
    }, '000000'),
    (error: unknown) => error instanceof HttpError && error.status === 401
  );
});

test('Super Admin PIN configuration uses the same 6-8 digit format as login', () => {
  assert.equal(superAdminPinConfigured({ SUPER_ADMIN_PIN: '426850' }), true);
  assert.equal(superAdminPinConfigured({ SUPER_ADMIN_PIN: '12345678' }), true);
  assert.equal(superAdminPinConfigured({ SUPER_ADMIN_PIN: '1234' }), false);
  assert.equal(superAdminPinConfigured({ SUPER_ADMIN_PIN: '12ab56' }), false);
  assert.equal(superAdminPinConfigured({}), false);
});

test('license status follows server tenant state', () => {
  const license = LicenseManager.getLicenseStatus({
    id: 'tenant-1',
    name: 'Cafe',
    adminEmail: 'owner@example.test',
    plan: 'Enterprise',
    planId: 'enterprise',
    paidUntil: '2020-01-01',
    status: 'EXPIRED',
    currency: 'USD',
    created: '2020-01-01'
  });

  assert.equal(license.status, 'expired');
  assert.equal(license.tier, 'Enterprise');
  assert.equal(license.expiryDate, new Date('2020-01-01').toISOString());
});

test('same-origin protection rejects cross-origin mutations', () => {
  assert.doesNotThrow(() => requireSameOrigin(new Request('https://app.example/api/x', {
    method: 'POST',
    headers: { origin: 'https://app.example' }
  })));
  assert.throws(
    () => requireSameOrigin(new Request('https://app.example/api/x', {
      method: 'POST',
      headers: { origin: 'https://attacker.example' }
    })),
    (error: unknown) => error instanceof HttpError && error.status === 403
  );
});

test('bounded JSON reader rejects bodies over the configured limit', async () => {
  await assert.rejects(
    readJson(new Request('https://app.example/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 'too long' })
    }), 4),
    (error: unknown) => error instanceof HttpError && error.status === 413
  );
});

test('constant-time comparison returns false for unequal credentials', () => {
  assert.equal(constantTimeEqual('token', 'token'), true);
  assert.equal(constantTimeEqual('token', 'tokens'), false);
});
