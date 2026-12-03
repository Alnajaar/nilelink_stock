<?php
declare(strict_types=1);

namespace NileLink\Integration;

use NileLink\Config;
use NileLink\Security\HttpError;
use Throwable;

/** Verifies Google ID tokens against Google's published JWKS. */
final class GoogleVerifier
{
    private const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
    private const CACHE_TTL_SECONDS = 3600;

    /** @var list<array<string, mixed>> */
    private static array $keys = [];
    private static int $fetchedAt = 0;

    /**
     * @return array{sub: string, email: string, name: string, emailVerified: bool}
     */
    public static function verify(string $credential): array
    {
        $clientId = Config::get('GOOGLE_CLIENT_ID');
        if ($clientId === '') {
            throw new HttpError(503, 'Google sign-in is not configured.');
        }

        $parts = explode('.', $credential);
        if (count($parts) !== 3) {
            throw new HttpError(400, 'Invalid Google credential.');
        }
        [$headerB64, $payloadB64, $signatureB64] = $parts;

        $header = self::decodeJson(self::base64UrlDecode($headerB64));
        $kid = (string) ($header['kid'] ?? '');
        if ($kid === '' || ($header['alg'] ?? null) !== 'RS256') {
            throw new HttpError(400, 'Invalid Google credential format.');
        }

        $key = self::findKey($kid);
        if ($key === null) {
            self::$fetchedAt = 0;
            $key = self::findKey($kid);
            if ($key === null) {
                throw new HttpError(400, 'Google credential could not be verified.');
            }
        }

        $publicKey = self::publicKey($key);
        $signature = self::base64UrlDecode($signatureB64);
        $signedData = $headerB64 . '.' . $payloadB64;
        $valid = openssl_verify($signedData, $signature, $publicKey, OPENSSL_ALGO_SHA256);
        if ($valid !== 1) {
            throw new HttpError(400, 'Google credential signature is invalid.');
        }

        $payload = self::decodeJson(self::base64UrlDecode($payloadB64));
        $issuer = (string) ($payload['iss'] ?? '');
        if (!in_array($issuer, ['accounts.google.com', 'https://accounts.google.com'], true)) {
            throw new HttpError(400, 'Google credential issuer is invalid.');
        }
        $audience = $payload['aud'] ?? null;
        $audienceMatches = is_array($audience)
            ? in_array($clientId, $audience, true)
            : is_string($audience) && $audience === $clientId;
        if (!$audienceMatches) {
            throw new HttpError(400, 'Google credential audience does not match.');
        }
        if ((int) ($payload['exp'] ?? 0) < time()) {
            throw new HttpError(400, 'Google credential has expired. Please try again.');
        }
        if (($payload['email_verified'] ?? false) !== true) {
            throw new HttpError(400, 'Your Google account email is not verified.');
        }

        $email = strtolower(trim((string) ($payload['email'] ?? '')));
        if ($email === '') {
            throw new HttpError(400, 'Invalid Google credential.');
        }

        return [
            'sub' => (string) ($payload['sub'] ?? ''),
            'email' => $email,
            'name' => (string) ($payload['name'] ?? ''),
            'emailVerified' => true
        ];
    }

    /** @param array<string, mixed> $key */
    private static function publicKey(array $key): string
    {
        $modulus = (string) ($key['n'] ?? '');
        $exponent = (string) ($key['e'] ?? '');
        if ($modulus === '' || $exponent === '') {
            throw new HttpError(400, 'Google credential could not be verified.');
        }

        $pem = self::jwkToPem($modulus, $exponent);
        $public = openssl_pkey_get_public($pem);
        if ($public === false) {
            throw new HttpError(400, 'Google credential could not be verified.');
        }
        return $pem;
    }

    private static function jwkToPem(string $modulus, string $exponent): string
    {
        $n = self::base64UrlDecode($modulus);
        $e = self::base64UrlDecode($exponent);

        $encodeLength = static function (int $length): string {
            if ($length < 128) {
                return chr($length);
            }
            $bytes = '';
            while ($length > 0) {
                $bytes = chr($length & 0xff) . $bytes;
                $length >>= 8;
            }
            return chr(0x80 | strlen($bytes)) . $bytes;
        };
        $encodeInteger = static function (string $value) use ($encodeLength): string {
            $value = ltrim($value, "\x00");
            if ($value === '') {
                $value = "\x00";
            }
            if (ord($value[0]) & 0x80) {
                $value = "\x00" . $value;
            }
            return "\x02" . $encodeLength(strlen($value)) . $value;
        };

        $rsaKey = $encodeInteger($n) . $encodeInteger($e);
        $sequence = "\x30" . $encodeLength(strlen($rsaKey)) . $rsaKey;
        $algorithm = "\x30\x0d\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00";
        $spki = "\x30" . $encodeLength(strlen($algorithm) + strlen($sequence)) . $algorithm . $sequence;

        return "-----BEGIN PUBLIC KEY-----\n"
            . chunk_split(base64_encode($spki), 64, "\n")
            . "-----END PUBLIC KEY-----\n";
    }

    private static function findKey(string $kid): ?array
    {
        foreach (self::keys() as $key) {
            if ((string) ($key['kid'] ?? '') === $kid) {
                return $key;
            }
        }
        return null;
    }

    /** @return list<array<string, mixed>> */
    private static function keys(): array
    {
        $now = time();
        if (self::$keys !== [] && self::$fetchedAt > 0 && $now - self::$fetchedAt < self::CACHE_TTL_SECONDS) {
            return self::$keys;
        }

        try {
            $response = CurlClient::get(self::CERTS_URL, [], 10);
        } catch (Throwable) {
            throw new HttpError(503, 'Could not verify Google credentials. Please try again.');
        }
        if ($response['status'] < 200 || $response['status'] >= 300) {
            throw new HttpError(503, 'Could not verify Google credentials. Please try again.');
        }

        try {
            $decoded = json_decode($response['body'], true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return [];
        }
        if (!is_array($decoded) || !is_array($decoded['keys'] ?? null)) {
            return [];
        }

        $keys = [];
        foreach ($decoded['keys'] as $key) {
            if (is_array($key) && is_string($key['kid'] ?? null)) {
                $keys[] = $key;
            }
        }
        self::$keys = $keys;
        self::$fetchedAt = $now;
        return $keys;
    }

    /** @return array<string, mixed> */
    private static function decodeJson(string $json): array
    {
        try {
            $decoded = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            throw new HttpError(400, 'Invalid Google credential.');
        }
        return is_array($decoded) ? $decoded : [];
    }

    private static function base64UrlDecode(string $value): string
    {
        $remainder = strlen($value) % 4;
        if ($remainder > 0) {
            $value .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($value, '-_', '+/'), true);
        return $decoded === false ? '' : $decoded;
    }
}
