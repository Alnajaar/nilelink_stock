<?php
declare(strict_types=1);

namespace NileLink\Tenant;

use NileLink\Security\Hmac;
use NileLink\Security\HttpError;

/**
 * Native-PHP port of functions/api/_lib/billing.ts. License codes remain
 * self-verifying and compatible with the Cloudflare implementation:
 * `NLS1.<base64url(payload)>.<base64url(hmac-sha256)>`.
 */
final class Billing
{
    public static function secret(): string
    {
        try {
            return Hmac::secret('LICENSE_SIGNING_SECRET');
        } catch (HttpError) {
            throw new HttpError(503, 'activation_unavailable');
        }
    }

    public static function hashCode(string $code): string
    {
        return hash('sha256', trim($code));
    }

    /** @return array{code: string, hash: string, hint: string, payload: array<string, mixed>} */
    public static function createCode(string $tenantId, string $planId, int $months, string $expiresAt): array
    {
        $payload = [
            't' => $tenantId,
            'p' => $planId,
            'm' => $months,
            'e' => $expiresAt,
            'n' => substr(str_replace('-', '', Ids::uuid()), 0, 16)
        ];
        $body = self::base64UrlEncode((string) json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES));
        $signature = self::base64UrlEncode(Hmac::sha256(self::secret(), $body));
        $code = 'NLS1.' . $body . '.' . $signature;

        return [
            'code' => $code,
            'hash' => self::hashCode($code),
            'hint' => substr($code, 0, 12),
            'payload' => $payload
        ];
    }

    /** @return array<string, mixed>|null */
    public static function verifyCode(string $secret, string $code): ?array
    {
        $parts = explode('.', trim($code));
        if (count($parts) !== 3 || $parts[0] !== 'NLS1' || $parts[1] === '' || $parts[2] === '') {
            return null;
        }
        $expected = self::base64UrlEncode(Hmac::sha256($secret, $parts[1]));
        if (!Hmac::equals($expected, $parts[2])) {
            return null;
        }
        try {
            $decoded = base64_decode(strtr($parts[1], '-_', '+/') . str_repeat('=', (4 - strlen($parts[1]) % 4) % 4), true);
            if ($decoded === false) {
                return null;
            }
            $payload = json_decode($decoded, true, 32, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return null;
        }
        if (!is_array($payload)) {
            return null;
        }
        $months = $payload['m'] ?? null;
        if (
            !is_string($payload['t'] ?? null) || $payload['t'] === ''
            || !is_string($payload['p'] ?? null) || $payload['p'] === ''
            || !is_int($months) || $months < 1 || $months > 1200
            || !is_string($payload['e'] ?? null)
        ) {
            return null;
        }
        return $payload;
    }

    public static function monthlyMinor(int $priceMinor, string $billingPeriod): int
    {
        return match ($billingPeriod) {
            'quarterly' => intdiv($priceMinor + 1, 3),
            'annual' => intdiv($priceMinor + 6, 12),
            'lifetime' => 0,
            default => $priceMinor
        };
    }

    /**
     * Integer-only term pricing. `term_discounts_json` percentages are
     * converted to basis points so no currency value is ever a float.
     */
    public static function termTotalMinor(int $priceMinor, string $billingPeriod, int $months, int $discountBps): int
    {
        $base = $billingPeriod === 'lifetime' && $months >= 1200
            ? $priceMinor
            : self::monthlyMinor($priceMinor, $billingPeriod) * $months;
        $bps = max(0, min(10000, $discountBps));
        return intdiv($base * (10000 - $bps) + 5000, 10000);
    }

    public static function discountBps(string $rawJson, int $months): int
    {
        $decoded = Rows::object($rawJson);
        $value = $decoded[(string) $months] ?? null;
        if (!is_int($value) && !is_float($value)) {
            return 0;
        }
        if ($value < 0 || $value > 100) {
            return 0;
        }
        return (int) floor($value * 100 + 0.5);
    }

    public static function now(): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function addDays(int $days): string
    {
        return (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))
            ->modify(sprintf('%+d days', $days))
            ->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Whole calendar months with the day clamped to the target month length. */
    public static function extendPaidUntil(?string $current, int $months): string
    {
        $now = new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $start = $now;
        if ($current !== null && $current !== '') {
            try {
                $parsed = new \DateTimeImmutable($current, new \DateTimeZone('UTC'));
                if ($parsed > $now) {
                    $start = $parsed;
                }
            } catch (\Throwable) {
                // Fall back to the current time for unparseable legacy values.
            }
        }

        $day = (int) $start->format('j');
        $first = $start->setDate((int) $start->format('Y'), (int) $start->format('n'), 1);
        $target = $first->modify(sprintf('%+d months', $months));
        $lastDay = (int) $target->format('t');
        $target = $target->setDate((int) $target->format('Y'), (int) $target->format('n'), min($day, $lastDay));

        return $target->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function lifetimeUntil(): string
    {
        return '9999-12-31T00:00:00.000Z';
    }

    private static function base64UrlEncode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }
}
