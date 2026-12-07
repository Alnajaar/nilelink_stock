<?php
declare(strict_types=1);

namespace NileLink\Security;

use NileLink\Config;
use NileLink\Http\Request;

final class SameOrigin
{
    public static function assert(Request $request): void
    {
        $origin = $request->header('origin');
        $configuredBaseUrl = Config::get('APP_BASE_URL');
        if ($origin === null || $configuredBaseUrl === '') {
            throw new HttpError(403, 'cors_not_allowed');
        }
        $originParts = parse_url($origin);
        $configuredParts = parse_url($configuredBaseUrl);
        $originKey = self::originKey($originParts, false);
        $configuredKey = self::originKey($configuredParts);
        if ($originKey === null || $configuredKey === null || $originKey !== $configuredKey) {
            throw new HttpError(403, 'cors_not_allowed');
        }
        $fetchSite = $request->header('sec-fetch-site');
        if ($fetchSite !== null && !in_array($fetchSite, ['same-origin', 'none'], true)) {
            throw new HttpError(403, 'cross_site_not_allowed');
        }
    }

    /** @param array<string, mixed>|false $parts */
    private static function originKey(array|false $parts, bool $allowPath = true): ?string
    {
        if (!is_array($parts)
            || !isset($parts['scheme'], $parts['host'])
            || array_key_exists('user', $parts)
            || array_key_exists('pass', $parts)
            || array_key_exists('query', $parts)
            || array_key_exists('fragment', $parts)
            || (!$allowPath && isset($parts['path']) && !in_array($parts['path'], ['', '/'], true))) {
            return null;
        }
        $scheme = strtolower((string) $parts['scheme']);
        if (!in_array($scheme, ['http', 'https'], true)) {
            return null;
        }
        $host = strtolower((string) $parts['host']);
        if ($host === '' || preg_match('/[\s\/\\\\]/', $host)) {
            return null;
        }
        $defaultPort = $scheme === 'https' ? 443 : 80;
        $port = isset($parts['port']) ? (int) $parts['port'] : $defaultPort;
        if ($port < 1 || $port > 65535) {
            return null;
        }
        return $scheme . '://' . $host . ($port === $defaultPort ? '' : ':' . $port);
    }
}
