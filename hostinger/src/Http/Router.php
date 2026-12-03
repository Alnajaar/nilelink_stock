<?php
declare(strict_types=1);

namespace NileLink\Http;

use NileLink\Db\Health;
use NileLink\Security\HttpError;
use Throwable;

final class Router
{
    /** @var list<class-string<Handler>> */
    private const HANDLERS = [
        \NileLink\Api\AuthHandler::class,
        \NileLink\Api\PublicHandler::class,
        \NileLink\Api\InventoryHandler::class,
        \NileLink\Api\PosHandler::class,
        \NileLink\Api\WorkforceHandler::class,
        \NileLink\Api\TenantHandler::class,
        \NileLink\Api\SupportHandler::class,
        \NileLink\Api\AdminHandler::class,
        \NileLink\Api\SuperAdminHandler::class
    ];

    public static function dispatch(Request $request): void
    {
        try {
            self::route($request);
        } catch (HttpError $error) {
            Response::json(
                ApiResult::error($error->status, $error->errorCode, $error->values)->payload,
                $error->status
            );
        } catch (Throwable) {
            Response::json(ApiResult::error(500, 'request_failed')->payload, 500);
        }
    }

    private static function route(Request $request): void
    {
        $path = $request->path;

        if (!str_starts_with($path, '/api')) {
            self::notFound();
        }

        if ($path === '/api' || $path === '/api.php' || str_starts_with($path, '/api.php/')) {
            self::notFound();
        }

        if ($request->method === 'OPTIONS') {
            Response::json(ApiResult::error(405, 'cors_not_supported')->payload, 405);
        }

        if ($request->method === 'GET' && $path === '/api/health') {
            $health = Health::snapshot();
            Response::json($health, $health['status'] === 'ready' ? 200 : 503);
        }

        foreach (self::HANDLERS as $handler) {
            if (!class_exists($handler) || !$handler::handles($request)) {
                continue;
            }
            $result = $handler::handle($request);
            Response::json($result->payload, $result->status, $result->headers);
        }

        self::notFound();
    }

    private static function notFound(): never
    {
        Response::json(ApiResult::error(404, 'route_not_found')->payload, 404);
    }
}
