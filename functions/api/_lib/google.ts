import { AuthEnv, HttpError } from './security';

export interface GoogleTokenPayload {
  sub: string;       // Google user ID
  email: string;
  email_verified: boolean;
  name: string;
  picture?: string;
  iss: string;
  aud: string;
  exp: number;
  iat: number;
}

interface GoogleJWK {
  kid: string;
  kty: string;
  alg: string;
  n: string;
  e: string;
  use: string;
}

interface GoogleJWKS {
  keys: GoogleJWK[];
}

let cachedKeys: { keys: GoogleJWK[]; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 3600_000; // 1 hour

async function fetchGooglePublicKeys(): Promise<GoogleJWK[]> {
  if (cachedKeys && Date.now() - cachedKeys.fetchedAt < CACHE_TTL_MS) {
    return cachedKeys.keys;
  }
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!response.ok) throw new HttpError(503, 'Could not verify Google credentials. Please try again.');
  const jwks = await response.json() as GoogleJWKS;
  cachedKeys = { keys: jwks.keys, fetchedAt: Date.now() };
  return jwks.keys;
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function verifyGoogleIdToken(credential: string, env: AuthEnv): Promise<GoogleTokenPayload> {
  if (!env.GOOGLE_CLIENT_ID) {
    throw new HttpError(503, 'Google sign-in is not configured.');
  }

  const parts = credential.split('.');
  if (parts.length !== 3) throw new HttpError(400, 'Invalid Google credential.');

  const [headerB64, payloadB64, signatureB64] = parts;
  const headerText = new TextDecoder().decode(base64UrlDecode(headerB64));
  const header = JSON.parse(headerText) as { kid?: string; alg?: string };

  if (!header.kid || header.alg !== 'RS256') {
    throw new HttpError(400, 'Invalid Google credential format.');
  }

  // Fetch Google's public keys and find the matching one
  const keys = await fetchGooglePublicKeys();
  const matchingKey = keys.find(k => k.kid === header.kid);
  if (!matchingKey) {
    // Key might have rotated — force re-fetch
    cachedKeys = null;
    const freshKeys = await fetchGooglePublicKeys();
    const retryKey = freshKeys.find(k => k.kid === header.kid);
    if (!retryKey) throw new HttpError(400, 'Google credential could not be verified.');
    return verifyWithKey(retryKey, headerB64, payloadB64, signatureB64, env.GOOGLE_CLIENT_ID);
  }

  return verifyWithKey(matchingKey, headerB64, payloadB64, signatureB64, env.GOOGLE_CLIENT_ID);
}

async function verifyWithKey(
  jwk: GoogleJWK,
  headerB64: string,
  payloadB64: string,
  signatureB64: string,
  clientId: string
): Promise<GoogleTokenPayload> {
  // Import the RSA public key
  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  // Verify the signature
  const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlDecode(signatureB64);
  const isValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature as unknown as BufferSource,
    signedData as unknown as BufferSource
  );
  if (!isValid) throw new HttpError(400, 'Google credential signature is invalid.');

  // Parse and validate claims
  const payloadText = new TextDecoder().decode(base64UrlDecode(payloadB64));
  const payload = JSON.parse(payloadText) as GoogleTokenPayload;

  if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
    throw new HttpError(400, 'Google credential issuer is invalid.');
  }

  if (payload.aud !== clientId) {
    throw new HttpError(400, 'Google credential audience does not match.');
  }

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp < now) {
    throw new HttpError(400, 'Google credential has expired. Please try again.');
  }

  if (!payload.email_verified) {
    throw new HttpError(400, 'Your Google account email is not verified.');
  }

  return payload;
}
