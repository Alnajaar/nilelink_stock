<?php
declare(strict_types=1);

namespace NileLink\Security;

final class Hmac
{
    public static function sha256(string $secret, string $value): string
    {
        return hash_hmac('sha256', $value, $secret);
    }

    public static function sha1(string $secret, string $value): string
    {
        return hash_hmac('sha1', $value, $secret);
    }

    public static function equals(string $left, string $right): bool
    {
        return hash_equals($left, $right);
    }

    public static function secret(string $key, int $minimumLength = 32): string
    {
        $secret = \NileLink\Config::get($key);
        if (strlen($secret) < $minimumLength) {
            if (\NileLink\Config::devAuthBypassEnabled()) {
                return hash('sha256', 'dev-only:' . $key);
            }
            throw new HttpError(503, 'security_not_configured');
        }
        return $secret;
    }
}
