<?php
declare(strict_types=1);

namespace NileLink\Tenant;

/** Identifier helpers that match the Cloudflare `id()` / `ticketNumber()` shapes. */
final class Ids
{
    public static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);

        return sprintf(
            '%s-%s-%s-%s-%s',
            bin2hex(substr($bytes, 0, 4)),
            bin2hex(substr($bytes, 4, 2)),
            bin2hex(substr($bytes, 6, 2)),
            bin2hex(substr($bytes, 8, 2)),
            bin2hex(substr($bytes, 10, 6))
        );
    }

    public static function nonce(int $bytes = 8): string
    {
        return bin2hex(random_bytes(max(4, $bytes)));
    }

    public static function ticketNumber(): string
    {
        return 'NL-' . gmdate('Ymd') . '-' . strtoupper(substr(self::nonce(4), 0, 5));
    }
}
