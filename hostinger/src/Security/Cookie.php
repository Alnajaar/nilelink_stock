<?php
declare(strict_types=1);

namespace NileLink\Security;

use NileLink\Http\Headers;

final class Cookie
{
    /** @return array<string, string> */
    public static function parse(?string $header): array
    {
        $cookies = [];
        foreach (explode(';', (string) $header) as $part) {
            $pieces = explode('=', trim($part), 2);
            if (count($pieces) !== 2) {
                continue;
            }
            $cookies[$pieces[0]] = urldecode($pieces[1]);
        }
        return $cookies;
    }

    public static function header(
        string $name,
        string $value,
        int $maxAge = 0,
        string $sameSite = 'Strict',
        ?bool $secure = null
    ): string {
        $secure ??= Headers::isHttps();
        $parts = [
            $name . '=' . rawurlencode($value),
            'Path=/',
            'HttpOnly',
            'SameSite=' . $sameSite,
            'Max-Age=' . max(0, $maxAge)
        ];
        if ($secure) {
            $parts[] = 'Secure';
        }
        return implode('; ', $parts);
    }

    public static function clear(string $name): string
    {
        return self::header($name, '', 0);
    }
}
