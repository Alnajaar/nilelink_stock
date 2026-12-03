<?php
declare(strict_types=1);

namespace NileLink\Security;

use NileLink\Http\Request;

final class SameOrigin
{
    public static function assert(Request $request): void
    {
        $origin = $request->header('origin');
        $host = $request->header('host');
        if ($origin === null || $host === null) {
            throw new HttpError(403, 'cors_not_allowed');
        }
        $originParts = parse_url($origin);
        $isAllowed = is_array($originParts)
            && isset($originParts['scheme'], $originParts['host'])
            && strcasecmp((string) $originParts['host'], preg_replace('/:\d+$/', '', $host) ?? '') === 0;
        if (!$isAllowed) {
            throw new HttpError(403, 'cors_not_allowed');
        }
        $fetchSite = $request->header('sec-fetch-site');
        if ($fetchSite !== null && !in_array($fetchSite, ['same-origin', 'none'], true)) {
            throw new HttpError(403, 'cross_site_not_allowed');
        }
    }
}
