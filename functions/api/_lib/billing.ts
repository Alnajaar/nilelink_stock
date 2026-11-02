import type { AuthEnv } from './security';

/**
 * Activation-code and subscription-term helpers.
 *
 * Codes are self-verifying: `NLS1.<base64url payload>.<base64url HMAC>`.
 * A SHA-256 hash of the full code is stored in D1, so a leaked database does
 * not expose usable codes. The HMAC also rejects codes forged by guessing a
 * tenant id. Codes are tenant-bound, single-use, time-limited and revocable.
 */

export interface LicensePayload {
  t: string;
  p: string;
  m: number;
  e: string;
  n: string;
}

export interface GeneratedLicenseCode {
  code: string;
  hash: string;
  hint: string;
  payload: LicensePayload;
}

const encoder = new TextEncoder();

const toBase64Url = (input: ArrayBuffer | Uint8Array | string): string => {
  const bytes = typeof input === 'string'
    ? encoder.encode(input)
    : input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (value: string): Uint8Array => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const hmacKey = async (secret: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

const sign = async (secret: string, data: string): Promise<string> =>
  toBase64Url(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(data)));

export const licenseSecret = (env: AuthEnv): string => {
  const secret = (env.LICENSE_SIGNING_SECRET || '').trim();
  if (secret.length < 32) throw new Error('license_signing_secret_not_configured');
  return secret;
};

export const hashCode = async (code: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(code.trim()));
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
};

export const createLicenseCode = async (
  secret: string,
  input: { tenantId: string; planId: string; months: number; expiresAt: string }
): Promise<GeneratedLicenseCode> => {
  const payload: LicensePayload = {
    t: input.tenantId,
    p: input.planId,
    m: input.months,
    e: input.expiresAt,
    n: crypto.randomUUID().replace(/-/g, '').slice(0, 16)
  };
  const body = toBase64Url(JSON.stringify(payload));
  const signature = await sign(secret, body);
  const code = `NLS1.${body}.${signature}`;
  return {
    code,
    hash: await hashCode(code),
    hint: code.slice(0, 12),
    payload
  };
};

export const verifyLicenseCode = async (secret: string, code: string): Promise<LicensePayload | null> => {
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'NLS1') return null;
  const expected = await sign(secret, parts[1]);
  if (expected.length !== parts[2].length) return null;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= expected.charCodeAt(index) ^ parts[2].charCodeAt(index);
  }
  if (diff !== 0) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1]))) as LicensePayload;
    if (!parsed || typeof parsed.t !== 'string' || typeof parsed.p !== 'string') return null;
    if (!Number.isInteger(parsed.m) || parsed.m <= 0 || parsed.m > 1200) return null;
    return parsed;
  } catch {
    return null;
  }
};

/** Adds whole calendar months, clamping the day to the target month length. */
export const addMonths = (from: Date, months: number): Date => {
  const result = new Date(from.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
};

/** Extends from the current paid-until date when it is still in the future. */
export const extendPaidUntil = (current: string | null, months: number, now = new Date()): string => {
  const currentDate = current ? new Date(current) : null;
  const start = currentDate && !Number.isNaN(currentDate.getTime()) && currentDate > now ? currentDate : now;
  return addMonths(start, months).toISOString();
};

export const monthlyMinor = (plan: { priceMinor: number; billingPeriod: string }): number => {
  switch (plan.billingPeriod) {
    case 'quarterly': return Math.round(plan.priceMinor / 3);
    case 'annual': return Math.round(plan.priceMinor / 12);
    case 'lifetime': return 0;
    default: return plan.priceMinor;
  }
};

export const termTotalMinor = (plan: { priceMinor: number; billingPeriod: string }, months: number, discountPercent = 0): number => {
  const base = plan.billingPeriod === 'lifetime' && months >= 1200
    ? plan.priceMinor
    : monthlyMinor(plan) * months;
  return Math.max(0, Math.round(base * (1 - discountPercent / 100)));
};

export const supportEmail = (env: AuthEnv): string => (env.SUPPORT_EMAIL || 'help@nilelink.app').trim();

export const ticketNumber = (): string => {
  const date = new Date();
  const stamp = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 5).toUpperCase();
  return `NL-${stamp}-${random}`;
};
