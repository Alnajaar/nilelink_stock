<?php
declare(strict_types=1);

namespace NileLink\Inventory;

/**
 * Local E2E-only store. It reads the committed fixtures and keeps mutations in
 * a temporary overlay so fixtures stay immutable. Never selected in production.
 */
final class FixtureStore implements Store
{
    private array $fixtures;
    private array $overlay;
    private string $overlayPath;
    private string $defaultTenant;

    public function __construct(string $fixtureFile)
    {
        $decoded = json_decode((string) @file_get_contents($fixtureFile), true);
        $this->fixtures = is_array($decoded) ? $decoded : [];
        $tenants = $this->fixtures['tenants'] ?? [];
        $first = is_array($tenants) ? reset($tenants) : [];
        $this->defaultTenant = is_array($first) ? (string) ($first['id'] ?? '') : '';
        $this->overlayPath = self::overlayPath($fixtureFile);
        $saved = json_decode((string) @file_get_contents($this->overlayPath), true);
        $this->overlay = is_array($saved) ? $saved : [];
    }

    private static function overlayPath(string $fixtureFile): string
    {
        $key = realpath($fixtureFile) ?: $fixtureFile;
        return sys_get_temp_dir() . DIRECTORY_SEPARATOR
            . 'nilelink-hostinger-e2e-inventory-' . md5(__DIR__ . '|' . $key) . '.json';
    }

    /** Clears local-only mutations so each E2E scenario starts from fixtures. */
    public static function resetOverlay(string $fixtureFile): void
    {
        @unlink(self::overlayPath($fixtureFile));
    }

    public function isFixture(): bool
    {
        return true;
    }

    public function tenant(string $tenantId): ?array
    {
        $base = null;
        foreach ((array) ($this->fixtures['tenants'] ?? []) as $tenant) {
            if (is_array($tenant) && (string) ($tenant['id'] ?? '') === $tenantId) {
                $base = $tenant;
                break;
            }
        }
        $override = $this->overlay['tenants'][$tenantId] ?? [];
        if ($base === null && !is_array($override)) {
            return null;
        }
        $tenant = array_replace(is_array($base) ? $base : [], is_array($override) ? $override : []);
        if (!array_key_exists('businessType', $tenant)) {
            $tenant['businessType'] = 'coffee_shop';
        }
        return [
            'id' => $tenantId,
            'businessType' => (string) $tenant['businessType'],
            'status' => (string) ($tenant['status'] ?? 'ACTIVE'),
            'paidUntil' => isset($tenant['paidUntil']) ? (string) $tenant['paidUntil'] : null,
            'trialEnd' => isset($tenant['trialEnd']) ? (string) $tenant['trialEnd'] : null,
            'maxItems' => $this->planLimit((string) ($tenant['planId'] ?? ''))
        ];
    }

    public function writable(string $tenantId): bool
    {
        $tenant = $this->tenant($tenantId);
        if ($tenant === null) {
            return false;
        }
        $status = strtoupper($tenant['status']);
        if (in_array($status, ['SUSPENDED', 'EXPIRED', 'CANCELED'], true)) {
            return false;
        }
        $horizon = $status === 'TRIAL' ? $tenant['trialEnd'] : $tenant['paidUntil'];
        return $horizon === null || substr($horizon, 0, 10) >= gmdate('Y-m-d');
    }

    public function item(string $tenantId, string $id): ?array
    {
        return $this->items($tenantId)[$id] ?? null;
    }

    public function items(string $tenantId): array
    {
        $items = [];
        if ($tenantId === $this->defaultTenant) {
            foreach ((array) ($this->fixtures['inventory'] ?? []) as $item) {
                if (is_array($item) && isset($item['id'])) {
                    $items[(string) $item['id']] = $item;
                }
            }
        }
        foreach ((array) ($this->overlay['items'][$tenantId] ?? []) as $id => $item) {
            if ($item === null) {
                unset($items[(string) $id]);
            } elseif (is_array($item)) {
                $items[(string) $id] = $item;
            }
        }
        uasort($items, static fn(array $left, array $right): int => strcasecmp(
            (string) ($left['name'] ?? ''),
            (string) ($right['name'] ?? '')
        ));
        return $items;
    }

    public function findItemByName(string $tenantId, string $name): ?array
    {
        foreach ($this->items($tenantId) as $item) {
            if (strcasecmp((string) ($item['name'] ?? ''), $name) === 0) {
                return $item;
            }
        }
        return null;
    }

    public function countItems(string $tenantId): int
    {
        return count($this->items($tenantId));
    }

    /** @return list<array<string, mixed>> */
    public function categories(string $tenantId): array
    {
        $categories = [];
        foreach ((array) ($this->fixtures['categories'] ?? []) as $index => $category) {
            if (is_array($category) && isset($category['id'])) {
                $category['sortOrder'] = (int) ($category['sortOrder'] ?? $index);
                $categories[(string) $category['id']] = $category;
            }
        }
        foreach ((array) ($this->overlay['categories'][$tenantId] ?? []) as $id => $category) {
            if ($category === null) {
                unset($categories[(string) $id]);
            } elseif (is_array($category)) {
                $categories[(string) $id] = $category;
            }
        }
        $categories = array_values($categories);
        usort($categories, static fn(array $left, array $right): int => ((int) ($left['sortOrder'] ?? 0)
            <=> (int) ($right['sortOrder'] ?? 0))
            ?: strcasecmp((string) ($left['name'] ?? ''), (string) ($right['name'] ?? '')));
        return $categories;
    }

    public function saveCategory(string $tenantId, array $category, string $now): void
    {
        $category['updatedAt'] = $now;
        $this->overlay['categories'][$tenantId][(string) $category['id']] = $category;
        $this->persist();
        $this->mirrorCategoriesToPos($tenantId, $now);
    }

    public function deleteCategory(string $tenantId, string $id): void
    {
        $this->overlay['categories'][$tenantId][$id] = null;
        $this->persist();
        $this->mirrorCategoriesToPos($tenantId, Validation::now());
    }

    /**
     * The local router keeps inventory and POS state in separate files. Mirror
     * saved category styling into the POS state so local previews and E2E runs
     * see the same colors and images as production MySQL does.
     */
    private function mirrorCategoriesToPos(string $tenantId, string $now): void
    {
        if (!class_exists(\NileLink\Pos\LocalState::class) || !\NileLink\Pos\LocalState::active()) {
            return;
        }
        $categories = $this->categories($tenantId);
        \NileLink\Pos\LocalState::mutate(static function (array &$state) use ($tenantId, $categories, $now): void {
            $existing = [];
            foreach ((array) ($state['categories'] ?? []) as $row) {
                if (is_array($row) && (string) ($row['tenantId'] ?? '') === $tenantId) {
                    $existing[strtolower((string) ($row['name'] ?? ''))] = $row;
                }
            }
            $merged = [];
            foreach ($categories as $category) {
                $key = strtolower((string) $category['name']);
                $merged[$key] = [
                    'id' => (string) $category['id'],
                    'tenantId' => $tenantId,
                    'name' => (string) $category['name'],
                    'nameAr' => $category['nameAr'] ?? null,
                    'color' => (string) $category['color'],
                    'imageUrl' => $category['imageUrl'] ?? null,
                    'sortOrder' => (int) $category['sortOrder'],
                    'updatedAt' => $now
                ];
            }
            foreach ($existing as $key => $row) {
                if (!isset($merged[$key])) {
                    $merged[$key] = $row;
                }
            }
            $state['categories'] = array_values($merged);
        });
    }

    public function saveItem(string $tenantId, array $item, string $now): void
    {
        $this->overlay['items'][$tenantId][(string) $item['id']] = $item;
        $this->persist();
    }

    public function deleteItem(string $tenantId, string $id, string $now): void
    {
        $this->overlay['items'][$tenantId][$id] = null;
        $this->persist();
    }

    public function catalog(string $tenantId, array $filters, int $limit, int $offset): array
    {
        $rows = [];
        foreach ($this->items($tenantId) as $item) {
            $id = (string) ($item['id'] ?? '');
            $searchParts = [
                (string) ($item['name'] ?? ''), (string) ($item['nameEn'] ?? ''),
                (string) ($item['nameAr'] ?? ''), (string) ($item['sku'] ?? ''),
                (string) ($item['category'] ?? ''), (string) ($item['brand'] ?? ''),
                (string) ($item['barcode'] ?? ''), ...(array) ($item['barcodes'] ?? [])
            ];
            $searchText = Validation::normalizeSearch(implode(' ', $searchParts));
            foreach (Validation::searchTokens((string) ($filters['q'] ?? '')) as $token) {
                if (!str_contains($searchText, $token)) {
                    continue 2;
                }
            }
            foreach (['category' => 'category', 'brand' => 'brand', 'supplierId' => 'supplierId'] as $filter => $field) {
                $value = trim((string) ($filters[$filter] ?? ''));
                if ($value !== '' && strcasecmp((string) ($item[$field] ?? ''), $value) !== 0) {
                    continue 2;
                }
            }
            $archived = ($item['archived'] ?? false) === true;
            if (($filters['archived'] ?? null) !== null && $archived !== ($filters['archived'] === true)) {
                continue;
            }
            $rows[] = [
                'id' => $id,
                'name' => (string) ($item['name'] ?? ''),
                'dataJson' => (string) json_encode($item, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                'stockMilli' => Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock')
            ];
        }
        $sort = $filters['sort'] ?? null;
        usort($rows, static function (array $left, array $right) use ($sort): int {
            if ($sort === 'updated') {
                return strcmp((string) ($right['dataJson'] ?? ''), (string) ($left['dataJson'] ?? ''));
            }
            if ($sort === 'stock') {
                return (int) ($right['stockMilli'] ?? 0) <=> (int) ($left['stockMilli'] ?? 0);
            }
            if ($sort === 'sku') {
                return strcasecmp((string) ($left['sku'] ?? ''), (string) ($right['sku'] ?? ''));
            }
            return strcasecmp((string) ($left['name'] ?? ''), (string) ($right['name'] ?? ''));
        });
        return ['rows' => array_slice($rows, $offset, $limit), 'total' => count($rows)];
    }

    public function appendBatch(string $tenantId, array $row): void
    {
        $this->overlay['batches'][$tenantId][] = $row;
        $this->persist();
    }

    public function batches(string $tenantId, array $filters, int $limit): array
    {
        $rows = [];
        $expiringDays = (int) ($filters['expiringDays'] ?? 0);
        $horizon = $expiringDays > 0 ? gmdate('Y-m-d', time() + $expiringDays * 86400) : '';
        foreach ((array) ($this->overlay['batches'][$tenantId] ?? []) as $row) {
            if (!is_array($row)) {
                continue;
            }
            if (($filters['productId'] ?? '') !== '' && ($row['productId'] ?? '') !== $filters['productId']) {
                continue;
            }
            if ($horizon !== '' && (string) ($row['expiryDate'] ?? '') > $horizon) {
                continue;
            }
            $rows[] = $this->withoutMilli($row, 'quantityMilli', 'quantity');
        }
        usort($rows, static fn(array $a, array $b): int => strcmp(
            (string) ($a['expiryDate'] ?? ''),
            (string) ($b['expiryDate'] ?? '')
        ) ?: strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
        return array_slice($rows, 0, $limit);
    }

    public function appendVariance(string $tenantId, array $row): void
    {
        $this->overlay['variances'][$tenantId][] = $row;
        $this->persist();
    }

    public function variances(string $tenantId, array $filters, int $limit): array
    {
        $rows = [];
        foreach ((array) ($this->overlay['variances'][$tenantId] ?? []) as $row) {
            if (!is_array($row)) {
                continue;
            }
            if (($filters['productId'] ?? '') !== '' && ($row['productId'] ?? '') !== $filters['productId']) {
                continue;
            }
            $createdAt = (string) ($row['createdAt'] ?? '');
            if (($filters['from'] ?? '') !== '' && $createdAt < (string) $filters['from']) {
                continue;
            }
            if (($filters['to'] ?? '') !== '' && $createdAt > ((string) $filters['to'] . 'T23:59:59.999Z')) {
                continue;
            }
            $row = $this->withoutMilli($row, 'systemMilli', 'systemQty');
            $row = $this->withoutMilli($row, 'countedMilli', 'countedQty');
            $rows[] = $this->withoutMilli($row, 'varianceMilli', 'varianceQty');
        }
        usort($rows, static fn(array $a, array $b): int => strcmp(
            (string) ($b['createdAt'] ?? ''),
            (string) ($a['createdAt'] ?? '')
        ));
        return array_slice($rows, 0, $limit);
    }

    public function appendPrice(string $tenantId, array $row): void
    {
        $this->overlay['prices'][$tenantId][] = $row;
        $this->persist();
    }

    public function prices(string $tenantId, array $filters, int $limit): array
    {
        $rows = [];
        foreach ((array) ($this->overlay['prices'][$tenantId] ?? []) as $row) {
            if (!is_array($row)) {
                continue;
            }
            if (($filters['productId'] ?? '') !== '' && ($row['productId'] ?? '') !== $filters['productId']) {
                continue;
            }
            if (($filters['supplierId'] ?? '') !== '' && ($row['supplierId'] ?? '') !== $filters['supplierId']) {
                continue;
            }
            $rows[] = $row;
        }
        usort($rows, static fn(array $a, array $b): int => strcmp(
            (string) ($b['effectiveDate'] ?? ''),
            (string) ($a['effectiveDate'] ?? '')
        ) ?: strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
        return array_slice($rows, 0, $limit);
    }

    public function appendAudit(string $tenantId, string $actorId, string $action, array $details, string $now): void
    {
        $this->overlay['audit'][] = [
            'id' => Validation::id(), 'tenantId' => $tenantId, 'actorId' => $actorId,
            'action' => $action, 'details' => $details, 'createdAt' => $now
        ];
        $this->persist();
    }

    public function appendEvent(string $tenantId, string $actorId, string $actionType, array $payload, string $occurredAt, string $now): void
    {
        $this->overlay['events'][] = [
            'id' => Validation::id(), 'tenantId' => $tenantId, 'actorId' => $actorId,
            'actionType' => $actionType, 'payload' => $payload, 'occurredAt' => $occurredAt, 'createdAt' => $now
        ];
        $this->persist();
    }

    public function hasOperation(string $tenantId, string $operationId): bool
    {
        return isset($this->overlay['operations'][$tenantId][$operationId]);
    }

    public function putOperation(string $tenantId, string $operationId, array $result, string $now): void
    {
        $this->overlay['operations'][$tenantId][$operationId] = $result;
        $this->persist();
    }

    public function operations(string $tenantId, int $limit): array
    {
        $rows = [];
        foreach ((array) ($this->overlay['operations'][$tenantId] ?? []) as $operationId => $result) {
            $rows[] = [
                'operationId' => (string) $operationId,
                'result' => is_array($result) ? $result : [],
                'createdAt' => (string) ($result['createdAt'] ?? '')
            ];
        }
        return array_slice($rows, 0, $limit);
    }

    public function adjustStock(string $tenantId, string $itemId, int $deltaMilli, string $totalField, string $now): bool
    {
        $item = $this->item($tenantId, $itemId);
        if ($item === null) {
            return false;
        }
        $currentMilli = Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock');
        if ($deltaMilli < 0 && $currentMilli + $deltaMilli < 0) {
            return false;
        }
        $item['currentStock'] = Validation::milliToQuantity($currentMilli + $deltaMilli);
        $item[$totalField] = Validation::milliToQuantity(
            Validation::quantityToMilli($item[$totalField] ?? 0, $totalField) + abs($deltaMilli)
        );
        $item['lastUpdated'] = $now;
        return $this->saveItemQuietly($tenantId, $item);
    }

    public function transaction(callable $callback): mixed
    {
        return $callback();
    }

    private function saveItemQuietly(string $tenantId, array $item): bool
    {
        $this->overlay['items'][$tenantId][(string) $item['id']] = $item;
        $this->persist();
        return true;
    }

    private function planLimit(string $planId): int
    {
        foreach ((array) ($this->fixtures['plans'] ?? []) as $plan) {
            if (is_array($plan) && (string) ($plan['id'] ?? '') === $planId) {
                return (int) ($plan['maxItems'] ?? 0);
            }
        }
        return 0;
    }

    private function withoutMilli(array $row, string $milliField, string $outputField): array
    {
        $row[$outputField] = Validation::milliToQuantity($row[$milliField] ?? 0);
        unset($row[$milliField]);
        return $row;
    }

    private function persist(): void
    {
        $directory = dirname($this->overlayPath);
        if (!is_dir($directory)) {
            @mkdir($directory, 0777, true);
        }
        $encoded = json_encode($this->overlay, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        @file_put_contents($this->overlayPath, $encoded, LOCK_EX);
    }
}
