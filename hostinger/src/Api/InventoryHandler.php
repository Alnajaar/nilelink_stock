<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Db\Connection;
use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Request;
use NileLink\Inventory\Catalog;
use NileLink\Inventory\FixtureStore;
use NileLink\Inventory\MysqlStore;
use NileLink\Inventory\Store;
use NileLink\Inventory\TenantGuard;
use NileLink\Security\HttpError;
use NileLink\Security\SameOrigin;
use PDO;

/** Native PHP port of the inventory catalog, snapshot and sync APIs. */
final class InventoryHandler implements Handler
{
    public static function handles(Request $request): bool
    {
        $path = $request->path;
        if ($path === '/api/inventory' || $path === '/api/sync') {
            return true;
        }
        if ($path === '/api/inventory/categories'
            || preg_match('#^/api/inventory/categories/[a-zA-Z0-9_-]+$#', $path) === 1) {
            return true;
        }
        return preg_match('#^/api/inventory/(catalog/[a-zA-Z0-9-]+|[a-zA-Z0-9_-]+)$#', $path) === 1;
    }

    public static function handle(Request $request): ApiResult
    {
        $method = $request->method;
        if (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            SameOrigin::assert($request);
        }

        $pdo = Connection::isConfigured() ? Connection::connect() : null;
        if ($pdo === null && !self::fixtureMode()) {
            throw new HttpError(503, 'database_not_configured');
        }
        $store = self::store($pdo);
        $user = TenantGuard::requireUser($request, $pdo);
        $path = $request->path;

        if ($path === '/api/sync') {
            return self::sync($request, $store, $pdo, $user, $method);
        }
        if ($path === '/api/inventory') {
            return self::collection($request, $store, $pdo, $user, $method);
        }
        if ($path === '/api/inventory/categories' || str_starts_with($path, '/api/inventory/categories/')) {
            return self::categories($request, $store, $pdo, $user, $method);
        }
        if (str_starts_with($path, '/api/inventory/catalog/')) {
            return self::catalog($request, $store, $pdo, $user, $method);
        }
        return self::item($request, $store, $pdo, $user, $method);
    }

    private static function collection(Request $request, Store $store, ?PDO $pdo, array $user, string $method): ApiResult
    {
        if ($method === 'GET') {
            $tenantId = (string) ($request->query['tenantId'] ?? '');
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view');
            return ApiResult::ok(Catalog::listItems($store, $user, $tenantId));
        }
        if ($method === 'PUT') {
            $body = $request->jsonBody();
            $tenantId = is_string($body['tenantId'] ?? null) ? $body['tenantId'] : '';
            $items = $body['items'] ?? null;
            $operationIds = $body['operationIds'] ?? [];
            if (!is_array($items) || count($items) < 1 || count($items) > 5_000 ||
                !is_array($operationIds) || count($operationIds) > 1_000) {
                throw new HttpError(400, 'tenant_and_items_required');
            }
            foreach ($operationIds as $operationId) {
                if (!is_string($operationId) || preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $operationId) !== 1) {
                    throw new HttpError(400, 'invalid_operation_id');
                }
            }
            if (count(array_unique($operationIds)) !== count($operationIds)) {
                throw new HttpError(400, 'duplicate_operation_id');
            }
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            return ApiResult::ok(Catalog::saveSnapshot($store, $pdo, $user, $tenantId, $items, $operationIds));
        }
        if ($method === 'POST') {
            $body = $request->jsonBody();
            $tenantId = is_string($body['tenantId'] ?? null) ? $body['tenantId'] : '';
            $id = is_string($body['id'] ?? null) ? $body['id'] : '';
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            $payload = Catalog::saveItem($store, $pdo, $user, $tenantId, $id, $body);
            return ApiResult::ok($payload, $payload['created'] ? 201 : 200);
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    private static function categories(Request $request, Store $store, ?PDO $pdo, array $user, string $method): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = (string) ($request->query['tenantId'] ?? '');
        if ($tenantId === '' && isset($body['tenantId']) && is_string($body['tenantId'])) {
            $tenantId = $body['tenantId'];
        }
        $id = $request->path === '/api/inventory/categories'
            ? null
            : substr($request->path, strlen('/api/inventory/categories/'));

        if ($method === 'GET' && $id === null) {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view');
            return ApiResult::ok(Catalog::listCategories($store, $tenantId));
        }
        if ($method === 'POST' || $method === 'PUT' || $method === 'PATCH') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            $payload = Catalog::saveCategory($store, $pdo, $user, $tenantId, $id, $body);
            return ApiResult::ok($payload, 200);
        }
        if ($method === 'DELETE' && $id !== null) {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            return ApiResult::ok(Catalog::deleteCategory($store, $pdo, $user, $tenantId, $id));
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    private static function item(Request $request, Store $store, ?PDO $pdo, array $user, string $method): ApiResult
    {
        $id = substr($request->path, strlen('/api/inventory/'));
        if (preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $id) !== 1) {
            throw new HttpError(404, 'route_not_found');
        }
        $body = $request->jsonBody();
        $tenantId = (string) ($request->query['tenantId'] ?? '');
        if ($tenantId === '' && isset($body['tenantId']) && is_string($body['tenantId'])) {
            $tenantId = $body['tenantId'];
        }

        if ($method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view');
            return ApiResult::ok(Catalog::getItem($store, $user, $tenantId, $id));
        }
        if ($method === 'POST' || $method === 'PUT') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            $payload = Catalog::saveItem($store, $pdo, $user, $tenantId, $id, $body);
            return ApiResult::ok($payload, $payload['created'] ? 201 : 200);
        }
        if ($method === 'DELETE') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true);
            return ApiResult::ok(Catalog::deleteItem($store, $pdo, $user, $tenantId, $id));
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    private static function catalog(Request $request, Store $store, ?PDO $pdo, array $user, string $method): ApiResult
    {
        $action = substr($request->path, strlen('/api/inventory/catalog/'));
        $body = $request->jsonBody();
        $filters = $request->query;
        $tenantId = (string) ($filters['tenantId'] ?? '');
        if ($tenantId === '' && isset($body['tenantId']) && is_string($body['tenantId'])) {
            $tenantId = $body['tenantId'];
        }

        if ($action === 'search' && $method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view', false, true);
            return ApiResult::ok(Catalog::search($store, $pdo, $user, $tenantId, $filters));
        }
        if ($action === 'lookup' && $method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view', false, true);
            return ApiResult::ok(Catalog::lookup($store, $pdo, $user, $tenantId, $filters));
        }
        if ($action === 'bulk' && $method === 'POST') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.catalog', true, true);
            return ApiResult::ok(Catalog::bulk($store, $pdo, $user, $tenantId, $body));
        }
        if ($action === 'receiving' && $method === 'POST') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.in', true, true);
            return ApiResult::ok(Catalog::receiving($store, $pdo, $user, $tenantId, $body));
        }
        if ($action === 'variance' && $method === 'POST') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.count', true, true);
            return ApiResult::ok(Catalog::recordVariance($store, $pdo, $user, $tenantId, $body), 201);
        }
        if ($action === 'variance' && $method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.reports', false, true);
            return ApiResult::ok(Catalog::variances($store, $tenantId, $filters));
        }
        if ($action === 'batches' && $method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view', false, true);
            return ApiResult::ok(Catalog::batches($store, $tenantId, $filters));
        }
        if ($action === 'price-history' && $method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.reports', false, true);
            return ApiResult::ok(Catalog::prices($store, $tenantId, $filters));
        }
        throw new HttpError(404, 'inventory_scale_route_not_found');
    }

    private static function sync(Request $request, Store $store, ?PDO $pdo, array $user, string $method): ApiResult
    {
        $body = $request->jsonBody();
        $filters = $request->query;
        $tenantId = '';
        if ($method === 'POST' && isset($body['cafeId']) && is_string($body['cafeId'])) {
            $tenantId = $body['cafeId'];
        } elseif (isset($filters['tenantId'])) {
            $tenantId = (string) $filters['tenantId'];
        } elseif (isset($body['tenantId']) && is_string($body['tenantId'])) {
            $tenantId = $body['tenantId'];
        }
        if ($method === 'POST') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.take', true);
            return ApiResult::ok(Catalog::sync($store, $pdo, $user, $tenantId, $body));
        }
        if ($method === 'GET') {
            TenantGuard::assertScope($store, $user, $tenantId, 'stock.view');
            return ApiResult::ok(Catalog::operations($store, $tenantId, $filters));
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    private static function store(?PDO $pdo): Store
    {
        if ($pdo !== null) {
            return new MysqlStore($pdo);
        }
        return new FixtureStore(dirname(__DIR__, 2) . '/tests/fixtures/e2e-fixtures.json');
    }

    private static function fixtureMode(): bool
    {
        return \NileLink\Config::devAuthBypassEnabled()
            && \NileLink\Config::get('HOSTINGER_E2E_MODE') === '1';
    }
}
