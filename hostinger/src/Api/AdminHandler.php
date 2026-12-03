<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Request;
use NileLink\Security\HttpError;

/**
 * Explicit no-op handler for `/api/admin/*`.
 *
 * The Cloudflare front controller in `functions/api/[[route]].ts` does not
 * define any `/api/admin/*` routes; tenant administration lives under
 * `/api/tenants/{id}` (H2) and platform administration under
 * `/api/superadmin/*` (this handler family). Keeping this class registered in
 * the router documents that gap without inventing endpoints.
 */
final class AdminHandler implements Handler
{
    public static function handles(Request $request): bool
    {
        return false;
    }

    public static function handle(Request $request): ApiResult
    {
        throw new HttpError(404, 'route_not_found');
    }
}
