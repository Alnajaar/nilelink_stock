<?php
declare(strict_types=1);

namespace NileLink\Inventory;

/**
 * Persistence boundary for the inventory endpoints. MySQL is the production
 * implementation; the fixture implementation is only used by local E2E runs.
 */
interface Store
{
    public function isFixture(): bool;

    /** @return array{id: string, businessType: string, status: string, maxItems: int}|null */
    public function tenant(string $tenantId): ?array;

    public function writable(string $tenantId): bool;

    /** @return array<string, mixed>|null */
    public function item(string $tenantId, string $id): ?array;

    /** @return array<string, array<string, mixed>> */
    public function items(string $tenantId): array;

    /** @return array<string, mixed>|null */
    public function findItemByName(string $tenantId, string $name): ?array;

    public function countItems(string $tenantId): int;

    /** @return list<array<string, mixed>> */
    public function categories(string $tenantId): array;

    /** @param array<string, mixed> $category */
    public function saveCategory(string $tenantId, array $category, string $now): void;

    public function deleteCategory(string $tenantId, string $id): void;

    /** @param array<string, mixed> $item */
    public function saveItem(string $tenantId, array $item, string $now): void;

    public function deleteItem(string $tenantId, string $id, string $now): void;

    /**
     * @param array<string, mixed> $filters
     * @return array{rows: list<array<string, mixed>>, total: int}
     */
    public function catalog(string $tenantId, array $filters, int $limit, int $offset): array;

    /** @param array<string, mixed> $row */
    public function appendBatch(string $tenantId, array $row): void;

    /** @param array<string, mixed> $filters @return list<array<string, mixed>> */
    public function batches(string $tenantId, array $filters, int $limit): array;

    /** @param array<string, mixed> $row */
    public function appendVariance(string $tenantId, array $row): void;

    /** @param array<string, mixed> $filters @return list<array<string, mixed>> */
    public function variances(string $tenantId, array $filters, int $limit): array;

    /** @param array<string, mixed> $row */
    public function appendPrice(string $tenantId, array $row): void;

    /** @param array<string, mixed> $filters @return list<array<string, mixed>> */
    public function prices(string $tenantId, array $filters, int $limit): array;

    /** @param array<string, mixed> $details */
    public function appendAudit(string $tenantId, string $actorId, string $action, array $details, string $now): void;

    /** @param array<string, mixed> $payload */
    public function appendEvent(string $tenantId, string $actorId, string $actionType, array $payload, string $occurredAt, string $now): void;

    public function hasOperation(string $tenantId, string $operationId): bool;

    /** @param array<string, mixed> $result */
    public function putOperation(string $tenantId, string $operationId, array $result, string $now): void;

    /** @return list<array<string, mixed>> */
    public function operations(string $tenantId, int $limit): array;

    public function adjustStock(string $tenantId, string $itemId, int $deltaMilli, string $totalField, string $now): bool;

    /** @template T @param callable(): T $callback @return T */
    public function transaction(callable $callback): mixed;
}
