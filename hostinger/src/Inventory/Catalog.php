<?php
declare(strict_types=1);

namespace NileLink\Inventory;

use NileLink\Cache\CatalogCache;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;
use PDO;

/** Catalog and snapshot operations shared by the legacy and scale endpoints. */
final class Catalog
{
    private const COST_FIELDS = ['unitCost', 'costMinor'];

    /** @return array<string, mixed> */
    public static function listItems(Store $store, array $user, string $tenantId): array
    {
        $items = [];
        foreach ($store->items($tenantId) as $item) {
            $items[] = self::visibleItem($user, $item);
        }
        return ['success' => true, 'items' => $items];
    }

    /** @return array<string, mixed> */
    public static function getItem(Store $store, array $user, string $tenantId, string $id): array
    {
        $item = $store->item($tenantId, $id);
        if ($item === null) {
            throw new HttpError(404, 'catalog_product_not_found');
        }
        return ['success' => true, 'item' => self::visibleItem($user, $item)];
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveItem(Store $store, ?PDO $pdo, array $user, string $tenantId, string $id, array $body): array
    {
        $existing = $store->item($tenantId, $id);
        if ($existing === null) {
            $tenant = $store->tenant($tenantId);
            $maxItems = (int) ($tenant['maxItems'] ?? 0);
            if ($maxItems > 0 && $store->countItems($tenantId) + 1 > $maxItems) {
                throw new HttpError(409, 'item_limit_exceeded');
            }
        }
        $raw = is_array($body['item'] ?? null) ? $body['item'] : $body;
        unset($raw['tenantId'], $raw['operationIds']);
        $item = Validation::inventoryItem($raw, $id, $existing ?? []);
        $now = Validation::now();
        $store->transaction(static function () use ($store, $tenantId, $item, $now): void {
            $store->saveItem($tenantId, $item, $now);
        });
        $store->appendAudit(
            $tenantId,
            (string) ($user['id'] ?? ''),
            $existing === null ? 'inventory.item_created' : 'inventory.item_updated',
            ['id' => $id, 'name' => $item['name']],
            $now
        );
        CatalogCache::invalidate($pdo, $tenantId);
        return [
            'success' => true,
            'created' => $existing === null,
            'item' => self::visibleItem($user, $item)
        ];
    }

    /** @return array<string, mixed> */
    public static function deleteItem(Store $store, ?PDO $pdo, array $user, string $tenantId, string $id): array
    {
        if ($store->item($tenantId, $id) === null) {
            throw new HttpError(404, 'catalog_product_not_found');
        }
        $now = Validation::now();
        $store->transaction(static function () use ($store, $tenantId, $id, $now): void {
            $store->deleteItem($tenantId, $id, $now);
        });
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.item_deleted', ['id' => $id], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'deleted' => true];
    }

    /**
     * @param list<mixed> $rawItems
     * @param list<string> $operationIds
     * @return array<string, mixed>
     */
    public static function saveSnapshot(
        Store $store,
        ?PDO $pdo,
        array $user,
        string $tenantId,
        array $rawItems,
        array $operationIds
    ): array {
        $tenant = $store->tenant($tenantId);
        $items = [];
        $ids = [];
        $names = [];
        foreach ($rawItems as $raw) {
            if (!is_array($raw)) {
                throw new HttpError(400, 'invalid_inventory_item');
            }
            $id = Validation::boundedText($raw['id'] ?? null, 'id', 1, 100);
            $existing = $store->item($tenantId, $id);
            $candidate = array_replace(is_array($existing) ? $existing : [], $raw);
            $item = Validation::inventoryItem($candidate, $id, is_array($existing) ? $existing : []);
            $nameKey = Validation::lower((string) $item['name']);
            if (isset($ids[$id]) || isset($names[$nameKey])) {
                throw new HttpError(400, 'duplicate_item_names');
            }
            $ids[$id] = true;
            $names[$nameKey] = true;
            $items[] = $item;
        }
        $newItems = 0;
        foreach ($items as $item) {
            if ($store->item($tenantId, (string) $item['id']) === null) {
                $newItems++;
            }
        }
        $maxItems = (int) ($tenant['maxItems'] ?? 0);
        if ($maxItems > 0 && $store->countItems($tenantId) + $newItems > $maxItems) {
            throw new HttpError(409, 'item_limit_exceeded');
        }

        $now = Validation::now();
        $store->transaction(static function () use ($store, $tenantId, $items, $operationIds, $now): void {
            foreach ($items as $item) {
                $store->saveItem($tenantId, $item, $now);
            }
            foreach ($operationIds as $operationId) {
                if (!$store->hasOperation($tenantId, $operationId)) {
                    $store->putOperation($tenantId, $operationId, [
                        'operationId' => $operationId,
                        'accepted' => true,
                        'includedInSnapshot' => true
                    ], $now);
                }
            }
        });
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.snapshot_saved', [
            'itemCount' => count($items),
            'includedPendingOperationCount' => count($operationIds)
        ], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'savedCount' => count($items)];
    }

    /**
     * @param array<string, mixed> $filters
     * @return array<string, mixed>
     */
    public static function search(Store $store, ?PDO $pdo, array $user, string $tenantId, array $filters): array
    {
        $page = Validation::intParam($filters, 'page', 1, 1, 100_000);
        $pageSize = Validation::intParam($filters, 'pageSize', 100, 1, 200);
        $queryFilters = self::searchFilters($filters);
        $role = (string) ($user['role'] ?? '');
        $cacheKey = 'search:' . hash('sha256', (string) json_encode([$queryFilters, $page, $pageSize, $role]));
        $cached = CatalogCache::get($pdo, $tenantId, $cacheKey);
        if ($cached !== null) {
            return $cached;
        }

        $started = microtime(true);
        $result = $store->catalog($tenantId, $queryFilters, $pageSize, ($page - 1) * $pageSize);
        $items = [];
        foreach ($result['rows'] as $row) {
            $items[] = self::parseItem($row, $user);
        }
        $payload = [
            'success' => true,
            'items' => $items,
            'total' => $result['total'],
            'page' => $page,
            'pageSize' => $pageSize,
            'queryMs' => round((microtime(true) - $started) * 1000, 2)
        ];
        CatalogCache::put($pdo, $tenantId, $cacheKey, $payload);
        return $payload;
    }

    /**
     * @param array<string, mixed> $filters
     * @return array<string, mixed>
     */
    public static function lookup(Store $store, ?PDO $pdo, array $user, string $tenantId, array $filters): array
    {
        $raw = $filters['q'] ?? $filters['code'] ?? $filters['barcode'] ?? $filters['sku'] ?? '';
        $code = Validation::normalizeCode(is_string($raw) ? $raw : '');
        if ($code === '' || strlen($code) > 160) {
            throw new HttpError(400, 'invalid_field', ['field' => 'q']);
        }
        $cacheKey = 'lookup:' . hash('sha256', $code . '|' . (string) ($user['role'] ?? ''));
        $cached = CatalogCache::get($pdo, $tenantId, $cacheKey);
        if ($cached !== null) {
            return $cached;
        }

        $barcodeMatch = null;
        $skuMatch = null;
        foreach ($store->items($tenantId) as $item) {
            if (($item['archived'] ?? false) === true) {
                continue;
            }
            $codes = [];
            foreach ([$item['barcode'] ?? null, ...(array) ($item['barcodes'] ?? [])] as $value) {
                if (is_string($value) && $value !== '') {
                    $codes[] = ['barcode', Validation::normalizeCode($value)];
                }
            }
            if (isset($item['sku']) && is_string($item['sku']) && $item['sku'] !== '') {
                $codes[] = ['sku', Validation::normalizeCode($item['sku'])];
            }
            foreach ($codes as [$type, $value]) {
                if ($value !== $code) {
                    continue;
                }
                if ($type === 'barcode' && $barcodeMatch === null) {
                    $barcodeMatch = $item;
                }
                if ($type === 'sku' && $skuMatch === null) {
                    $skuMatch = $item;
                }
            }
        }
        $match = $barcodeMatch ?? $skuMatch;
        $payload = [
            'success' => true,
            'item' => $match === null ? null : self::visibleItem($user, $match)
        ];
        CatalogCache::put($pdo, $tenantId, $cacheKey, $payload);
        return $payload;
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function bulk(Store $store, ?PDO $pdo, array $user, string $tenantId, array $body): array
    {
        $ids = $body['ids'] ?? null;
        if (!is_array($ids) || count($ids) < 1 || count($ids) > 200) {
            throw new HttpError(400, 'invalid_field', ['field' => 'ids']);
        }
        foreach ($ids as $id) {
            if (!is_string($id) || preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $id) !== 1) {
                throw new HttpError(400, 'invalid_field', ['field' => 'ids']);
            }
        }
        $patch = $body['patch'] ?? [];
        if (!is_array($patch)) {
            throw new HttpError(400, 'invalid_field', ['field' => 'patch']);
        }
        $clean = [];
        foreach (['minLevel', 'maxLevel'] as $field) {
            if (array_key_exists($field, $patch)) {
                $clean[$field] = Validation::boundedNumber($patch[$field], $field, 0, (float) Validation::MAX_QUANTITY);
            }
        }
        if (array_key_exists('supplierId', $patch)) {
            $supplier = $patch['supplierId'];
            $clean['supplierId'] = $supplier === '' ? '' : Validation::boundedText($supplier, 'supplierId', 1, 100);
        }
        if (array_key_exists('archived', $patch)) {
            $clean['archived'] = Validation::boolean($patch['archived'], 'archived');
        }
        foreach (['sellPriceMinor', 'costMinor', 'taxRateBps'] as $field) {
            if (array_key_exists($field, $patch)) {
                $clean[$field] = Validation::minorAmount($patch[$field], $field);
            }
        }
        if (isset($clean['taxRateBps']) && $clean['taxRateBps'] > 10_000) {
            throw new HttpError(400, 'invalid_field', ['field' => 'taxRateBps']);
        }
        if ($clean === []) {
            throw new HttpError(400, 'invalid_field', ['field' => 'patch']);
        }

        $now = Validation::now();
        $updated = 0;
        $store->transaction(static function () use ($store, $tenantId, $ids, $clean, $now, &$updated): void {
            foreach ($ids as $id) {
                $existing = $store->item($tenantId, $id);
                if ($existing === null) {
                    continue;
                }
                $item = Validation::inventoryItem(array_replace($existing, $clean), $id, $existing);
                $store->saveItem($tenantId, $item, $now);
                $updated++;
            }
        });
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.catalog_bulk_edited', [
            'count' => $updated,
            'fields' => array_keys($clean)
        ], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'updated' => $updated];
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function receiving(Store $store, ?PDO $pdo, array $user, string $tenantId, array $body): array
    {
        $lines = $body['lines'] ?? null;
        if (!is_array($lines) || count($lines) < 1 || count($lines) > 100) {
            throw new HttpError(400, 'invalid_field', ['field' => 'lines']);
        }
        $supplierId = Validation::optionalText($body['supplierId'] ?? null, 'supplierId', 100);
        $invoiceNo = Validation::optionalText($body['invoiceNo'] ?? null, 'invoiceNo', 120);
        $branchId = Validation::optionalText($body['branchId'] ?? null, 'branchId', 100);
        $effectiveDate = gmdate('Y-m-d');
        $now = Validation::now();
        $recorded = 0;

        $store->transaction(static function () use (
            $store, $tenantId, $user, $lines, $supplierId, $invoiceNo, $branchId,
            $effectiveDate, $now, &$recorded
        ): void {
            foreach ($lines as $line) {
                if (!is_array($line)) {
                    throw new HttpError(400, 'invalid_field', ['field' => 'lines']);
                }
                $productId = Validation::boundedText($line['productId'] ?? null, 'productId', 1, 100);
                $quantityMilli = Validation::quantityToMilli($line['quantity'] ?? null, 'quantity', true);
                $batchNumber = Validation::boundedText($line['batchNumber'] ?? null, 'batchNumber', 1, 80);
                $expiryDate = Validation::dateOnly($line['expiryDate'] ?? null, 'expiryDate');
                $item = $store->item($tenantId, $productId);
                if ($item === null) {
                    throw new HttpError(404, 'catalog_product_not_found');
                }
                $store->appendBatch($tenantId, [
                    'id' => Validation::id(),
                    'productId' => $productId,
                    'branchId' => $branchId,
                    'batchNumber' => $batchNumber,
                    'expiryDate' => $expiryDate,
                    'quantityMilli' => $quantityMilli,
                    'supplierId' => $supplierId,
                    'invoiceNo' => $invoiceNo,
                    'recordedBy' => (string) ($user['id'] ?? ''),
                    'createdAt' => $now
                ]);
                $sellPrice = array_key_exists('sellPriceMinor', $line)
                    ? Validation::minorAmount($line['sellPriceMinor'], 'sellPriceMinor')
                    : self::nullableMinor($item['sellPriceMinor'] ?? null);
                $cost = array_key_exists('costMinor', $line)
                    ? Validation::minorAmount($line['costMinor'], 'costMinor')
                    : self::nullableMinor($item['costMinor'] ?? null);
                $store->appendPrice($tenantId, [
                    'id' => Validation::id(),
                    'productId' => $productId,
                    'supplierId' => $supplierId,
                    'sellPriceMinor' => $sellPrice,
                    'costMinor' => $cost,
                    'invoiceNo' => $invoiceNo,
                    'effectiveDate' => $effectiveDate,
                    'recordedBy' => (string) ($user['id'] ?? ''),
                    'createdAt' => $now
                ]);
                $recorded++;
            }
        });
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.receiving_recorded', [
            'count' => $recorded,
            'invoiceNo' => $invoiceNo
        ], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'recorded' => $recorded];
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function recordVariance(Store $store, ?PDO $pdo, array $user, string $tenantId, array $body): array
    {
        $productId = Validation::boundedText($body['productId'] ?? null, 'productId', 1, 100);
        $systemMilli = Validation::quantityToMilli($body['systemQty'] ?? null, 'systemQty');
        $countedMilli = Validation::quantityToMilli($body['countedQty'] ?? null, 'countedQty');
        $varianceMilli = $countedMilli - $systemMilli;
        $countType = in_array($body['countType'] ?? null, ['night', 'week', 'cycle'], true)
            ? (string) $body['countType']
            : 'night';
        $notes = Validation::optionalText($body['notes'] ?? null, 'notes', 500) ?? '';
        $branchId = Validation::optionalText($body['branchId'] ?? null, 'branchId', 100);
        if ($store->item($tenantId, $productId) === null) {
            throw new HttpError(404, 'catalog_product_not_found');
        }
        $now = Validation::now();
        $store->appendVariance($tenantId, [
            'id' => Validation::id(),
            'productId' => $productId,
            'branchId' => $branchId,
            'systemMilli' => $systemMilli,
            'countedMilli' => $countedMilli,
            'varianceMilli' => $varianceMilli,
            'countType' => $countType,
            'notes' => $notes,
            'countedBy' => (string) ($user['id'] ?? ''),
            'createdAt' => $now
        ]);
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.count_variance_recorded', [
            'productId' => $productId,
            'systemQty' => Validation::milliToQuantity($systemMilli),
            'countedQty' => Validation::milliToQuantity($countedMilli)
        ], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'variance' => Validation::milliToQuantity($varianceMilli)];
    }

    /** @param array<string, mixed> $filters @return array<string, mixed> */
    public static function variances(Store $store, string $tenantId, array $filters): array
    {
        $limit = Validation::intParam($filters, 'limit', 100, 1, 200);
        return ['success' => true, 'rows' => $store->variances($tenantId, [
            'productId' => $filters['productId'] ?? '',
            'from' => isset($filters['from']) ? Validation::dateOnly($filters['from'], 'from') : '',
            'to' => isset($filters['to']) ? Validation::dateOnly($filters['to'], 'to') : ''
        ], $limit)];
    }

    /** @param array<string, mixed> $filters @return array<string, mixed> */
    public static function batches(Store $store, string $tenantId, array $filters): array
    {
        $limit = Validation::intParam($filters, 'limit', 100, 1, 200);
        return ['success' => true, 'rows' => $store->batches($tenantId, [
            'productId' => $filters['productId'] ?? '',
            'expiringDays' => Validation::intParam($filters, 'expiringDays', 0, 0, 365)
        ], $limit)];
    }

    /** @param array<string, mixed> $filters @return array<string, mixed> */
    public static function prices(Store $store, string $tenantId, array $filters): array
    {
        $limit = Validation::intParam($filters, 'limit', 100, 1, 200);
        return ['success' => true, 'rows' => $store->prices($tenantId, [
            'productId' => $filters['productId'] ?? '',
            'supplierId' => $filters['supplierId'] ?? ''
        ], $limit)];
    }

    /** @param array<string, mixed> $body @return array<string, mixed> */
    public static function sync(Store $store, ?PDO $pdo, array $user, string $tenantId, array $body): array
    {
        $actions = $body['actions'] ?? null;
        if (!is_array($actions) || count($actions) < 1 || count($actions) > 20) {
            throw new HttpError(400, 'tenant_and_operations_required');
        }
        $now = Validation::now();
        $accepted = [];
        $changed = false;

        $result = $store->transaction(static function () use (
            $store, $pdo, $user, $tenantId, $actions, $now, &$accepted, &$changed
        ): array {
            $seen = [];
            foreach ($actions as $action) {
                if (!is_array($action)) {
                    throw new HttpError(400, 'invalid_sync_operation');
                }
                $operationId = $action['id'] ?? null;
                $actionType = $action['actionType'] ?? null;
                $payload = $action['payload'] ?? null;
                if (!is_string($operationId) || $operationId === '' || strlen($operationId) > 100 ||
                    !is_string($actionType) || !is_array($payload) ||
                    !in_array($actionType, ['STOCK_OUT', 'STOCK_IN', 'WASTE', 'STOCK_COUNT', 'UPDATE_ITEM', 'ADD_ITEM'], true)) {
                    throw new HttpError(400, 'invalid_sync_operation');
                }
                $permission = match ($actionType) {
                    'STOCK_OUT', 'STOCK_COUNT' => 'stock.take',
                    'STOCK_IN' => 'stock.in',
                    'WASTE' => 'stock.waste',
                    default => 'stock.catalog'
                };
                if (!Permissions::can((string) ($user['role'] ?? ''), $permission)) {
                    throw new HttpError(403, 'role_not_allowed');
                }
                $encodedPayload = (string) json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                if (strlen($encodedPayload) > 8192) {
                    throw new HttpError(400, 'payload_too_large');
                }
                $occurredAt = Validation::normalizeTimestamp($action['timestamp'] ?? null, $now);
                $accepted[] = $operationId;
                if (isset($seen[$operationId]) || $store->hasOperation($tenantId, $operationId)) {
                    $seen[$operationId] = true;
                    continue;
                }
                $seen[$operationId] = true;

                if ($actionType === 'UPDATE_ITEM' || $actionType === 'ADD_ITEM') {
                    $rawItem = $payload['item'] ?? null;
                    if (!is_array($rawItem)) {
                        throw new HttpError(400, 'invalid_sync_operation');
                    }
                    $id = Validation::boundedText($rawItem['id'] ?? null, 'id', 1, 100);
                    $existing = $store->item($tenantId, $id);
                    $item = Validation::inventoryItem(array_replace(is_array($existing) ? $existing : [], $rawItem), $id, is_array($existing) ? $existing : []);
                    if ($existing === null) {
                        $tenant = $store->tenant($tenantId);
                        $maxItems = (int) ($tenant['maxItems'] ?? 0);
                        if ($maxItems > 0 && $store->countItems($tenantId) + 1 > $maxItems) {
                            throw new HttpError(409, 'item_limit_exceeded');
                        }
                    }
                    $store->saveItem($tenantId, $item, $now);
                    $changed = true;
                } else {
                    foreach (self::syncMovements($store, $tenantId, $actionType, $payload) as $movement) {
                        [$itemId, $deltaMilli, $totalField] = $movement;
                        $item = $store->item($tenantId, $itemId);
                        $available = $item === null ? 0 : Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock');
                        if (!$store->adjustStock($tenantId, $itemId, $deltaMilli, $totalField, $now)) {
                            throw new HttpError(409, 'insufficient_stock', [
                                'item' => (string) ($item['name'] ?? $itemId),
                                'available' => Validation::milliToQuantity($available),
                                'requested' => Validation::milliToQuantity(abs($deltaMilli))
                            ]);
                        }
                        $changed = true;
                    }
                }
                $store->appendEvent($tenantId, (string) ($user['id'] ?? ''), $actionType, $payload, $occurredAt, $now);
                $store->putOperation($tenantId, $operationId, ['operationId' => $operationId, 'accepted' => true], $now);
            }
            return ['success' => true, 'durable' => true, 'syncedCount' => count($accepted), 'processedAt' => $now];
        });

        foreach ($accepted as $operationId) {
            if (!$store->hasOperation($tenantId, $operationId)) {
                throw new HttpError(409, 'inventory_sync_failed');
            }
        }
        if ($changed) {
            $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.sync_applied', [
                'operationCount' => count($accepted)
            ], $now);
        }
        CatalogCache::invalidate($pdo, $tenantId);
        return $result;
    }

    /** @param array<string, mixed> $filters @return array<string, mixed> */
    public static function operations(Store $store, string $tenantId, array $filters): array
    {
        $limit = Validation::intParam($filters, 'limit', 100, 1, 200);
        return ['success' => true, 'operations' => $store->operations($tenantId, $limit)];
    }

    /** @return array<string, mixed> */
    public static function listCategories(Store $store, string $tenantId): array
    {
        return ['success' => true, 'categories' => $store->categories($tenantId)];
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveCategory(
        Store $store,
        ?PDO $pdo,
        array $user,
        string $tenantId,
        ?string $id,
        array $body
    ): array {
        $category = Validation::category($body, $id);
        foreach ($store->categories($tenantId) as $existing) {
            if ((string) ($existing['id'] ?? '') !== $category['id']
                && Validation::lower(trim((string) ($existing['name'] ?? '')))
                    === Validation::lower($category['name'])) {
                throw new HttpError(409, 'category_name_taken');
            }
        }
        $now = Validation::now();
        $store->saveCategory($tenantId, $category, $now);
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.category_saved', [
            'id' => $category['id'],
            'name' => $category['name']
        ], $now);
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'category' => $category];
    }

    /** @return array<string, mixed> */
    public static function deleteCategory(
        Store $store,
        ?PDO $pdo,
        array $user,
        string $tenantId,
        string $id
    ): array {
        $found = false;
        foreach ($store->categories($tenantId) as $category) {
            if ((string) ($category['id'] ?? '') === $id) {
                $found = true;
                break;
            }
        }
        if (!$found) {
            throw new HttpError(404, 'category_not_found');
        }
        $store->deleteCategory($tenantId, $id);
        $store->appendAudit($tenantId, (string) ($user['id'] ?? ''), 'inventory.category_deleted', [
            'id' => $id
        ], Validation::now());
        CatalogCache::invalidate($pdo, $tenantId);
        return ['success' => true, 'deleted' => true];
    }

    /**
     * @param array<string, mixed> $payload
     * @return list<array{0: string, 1: int, 2: string}>
     */
    private static function syncMovements(Store $store, string $tenantId, string $actionType, array $payload): array
    {
        if ($actionType === 'STOCK_COUNT') {
            $physicalMilli = Validation::quantityToMilli($payload['physicalQty'] ?? null, 'physicalQty');
            $item = self::resolveSyncItem($store, $tenantId, $payload, 'item');
            $currentMilli = Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock');
            $delta = $physicalMilli - $currentMilli;
            if ($delta === 0) {
                return [];
            }
            return [[(string) $item['id'], $delta, $delta > 0 ? 'totalIn' : 'totalWaste']];
        }

        $inputs = [];
        if ($actionType === 'STOCK_OUT') {
            $cart = $payload['cartItems'] ?? null;
            if (!is_array($cart)) {
                throw new HttpError(400, 'invalid_stock_out_operation');
            }
            foreach ($cart as $line) {
                if (!is_array($line)) {
                    throw new HttpError(400, 'invalid_stock_out_item');
                }
                $inputs[] = [$line, 'qty'];
            }
        } else {
            $inputs[] = [$payload, 'qty'];
        }

        $movements = [];
        foreach ($inputs as [$input, $quantityField]) {
            if (!is_array($input)) {
                throw new HttpError(400, 'invalid_sync_operation');
            }
            $quantityMilli = Validation::quantityToMilli($input[$quantityField] ?? null, $quantityField, true);
            $item = self::resolveSyncItem($store, $tenantId, $input, 'item');
            $currentMilli = Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock');
            if ($actionType !== 'STOCK_IN' && $quantityMilli > $currentMilli) {
                throw new HttpError(409, 'insufficient_stock', [
                    'item' => (string) ($item['name'] ?? ''),
                    'available' => Validation::milliToQuantity($currentMilli),
                    'requested' => Validation::milliToQuantity($quantityMilli)
                ]);
            }
            $delta = $actionType === 'STOCK_IN' ? $quantityMilli : -$quantityMilli;
            $totalField = match ($actionType) {
                'STOCK_IN' => 'totalIn',
                'WASTE' => 'totalWaste',
                default => 'totalOut'
            };
            $movements[] = [(string) $item['id'], $delta, $totalField];
        }
        return $movements;
    }

    /** @param array<string, mixed> $input @return array<string, mixed> */
    private static function resolveSyncItem(Store $store, string $tenantId, array $input, string $fallbackField): array
    {
        $id = $input['itemId'] ?? null;
        if (is_string($id) && preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $id) === 1) {
            $item = $store->item($tenantId, $id);
            if ($item === null) {
                throw new HttpError(409, 'item_not_found');
            }
            return $item;
        }
        $nameValue = $input['itemName'] ?? $input['name'] ?? $input[$fallbackField] ?? null;
        $name = Validation::boundedText($nameValue, 'itemName', 1, 160);
        $item = $store->findItemByName($tenantId, $name);
        if ($item === null) {
            throw new HttpError(409, 'item_not_synchronized', ['item' => $name]);
        }
        return $item;
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function parseItem(array $row, array $user): array
    {
        $decoded = json_decode((string) ($row['dataJson'] ?? '{}'), true);
        if (!is_array($decoded)) {
            throw new HttpError(500, 'invalid_catalog_row');
        }
        if (!isset($decoded['id'])) {
            $decoded['id'] = (string) ($row['id'] ?? '');
        }
        if (!isset($decoded['name'])) {
            $decoded['name'] = (string) ($row['name'] ?? '');
        }
        if (array_key_exists('stockMilli', $row)) {
            $decoded['currentStock'] = Validation::milliToQuantity($row['stockMilli']);
        }
        return self::visibleItem($user, $decoded);
    }

    /** @param array<string, mixed> $item @return array<string, mixed> */
    private static function visibleItem(array $user, array $item): array
    {
        if (!Permissions::can((string) ($user['role'] ?? ''), 'pos.cost.view')) {
            foreach (self::COST_FIELDS as $field) {
                unset($item[$field]);
            }
        }
        return $item;
    }

    /** @param array<string, mixed> $filters @return array<string, mixed> */
    private static function searchFilters(array $filters): array
    {
        $archived = null;
        if (($filters['archived'] ?? '') === 'active') {
            $archived = false;
        } elseif (($filters['archived'] ?? '') === 'archived') {
            $archived = true;
        } elseif (array_key_exists('includeArchived', $filters) && !self::flag($filters['includeArchived'])) {
            $archived = false;
        }
        return [
            'q' => (string) ($filters['q'] ?? ''),
            'category' => substr((string) ($filters['category'] ?? ''), 0, 80),
            'brand' => substr((string) ($filters['brand'] ?? ''), 0, 120),
            'supplierId' => substr((string) ($filters['supplierId'] ?? ''), 0, 100),
            'sort' => $filters['sort'] ?? null,
            'archived' => $archived
        ];
    }

    private static function flag(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }
        return in_array(strtolower((string) $value), ['1', 'true', 'yes', 'on'], true);
    }

    private static function nullableMinor(mixed $value): ?int
    {
        if ($value === null || $value === '') {
            return null;
        }
        return Validation::minorAmount($value, 'sellPriceMinor');
    }
}
