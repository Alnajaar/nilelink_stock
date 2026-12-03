<?php
declare(strict_types=1);

namespace NileLink\Security;

use NileLink\Config;

final class Pin
{
    public static function pepper(): string
    {
        $pepper = Config::get('EMPLOYEE_PIN_PEPPER');
        if (strlen($pepper) < 32 && !Config::devAuthBypassEnabled()) {
            throw new HttpError(503, 'employee_pin_not_configured');
        }
        return $pepper !== '' ? $pepper : hash('sha256', 'dev-only-pin-pepper');
    }

    public static function lookupHash(string $tenantId, string $pin): string
    {
        return Hmac::sha256(self::pepper(), $tenantId . ':' . $pin);
    }

    /** @return array{hash: string, salt: string} */
    public static function credentials(string $pin, ?string $salt = null): array
    {
        return Password::hash($pin, $salt);
    }
}
