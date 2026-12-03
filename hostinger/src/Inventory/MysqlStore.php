<?php
declare(strict_types=1);

namespace NileLink\Inventory;

use PDO;
use PDOStatement;

/** Production inventory persistence. All reads and writes are tenant scoped. */
final class MysqlStore implements Store
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    public function isFixture(): bool
    {
        return false;
    }

    public function tenant(string $tenantId): ?array
    {
        $statement = $this->run(
            'SELECT t.id, t.business_type AS businessType, t.status, t.paid_until AS paidUntil,
                    t.trial_end AS trialEnd, COALESCE(p.max_items, 0) AS maxItems
               FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
              WHERE t.id = ?',
            [$tenantId]
        );
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return null;
        }
        return [
            'id' => (string) $row['id'],
            'businessType' => (string) ($row['businessType'] ?? ''),
            'status' => (string) ($row['status'] ?? ''),
            'paidUntil' => isset($row['paidUntil']) ? (string) $row['paidUntil'] : null,
            'trialEnd' => isset($row['trialEnd']) ? (string) $row['trialEnd'] : null,
            'maxItems' => (int) ($row['maxItems'] ?? 0)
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
        $statement = $this->run(
            'SELECT data_json AS dataJson, current_stock_milli AS stockMilli
               FROM inventory_items WHERE tenant_id = ? AND id = ?',
            [$tenantId, $id]
        );
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? $this->decodeItem($row) : null;
    }

    /** @return array<string, array<string, mixed>> */
    public function items(string $tenantId): array
    {
        $statement = $this->run(
            'SELECT id, data_json AS dataJson, current_stock_milli AS stockMilli
               FROM inventory_items WHERE tenant_id = ? ORDER BY name ASC',
            [$tenantId]
        );
        $items = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $item = $this->decodeItem($row);
            $items[(string) $item['id']] = $item;
        }
        return $items;
    }

    public function findItemByName(string $tenantId, string $name): ?array
    {
        $statement = $this->run(
            'SELECT id, data_json AS dataJson, current_stock_milli AS stockMilli
               FROM inventory_items WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1',
            [$tenantId, $name]
        );
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? $this->decodeItem($row) : null;
    }

    public function countItems(string $tenantId): int
    {
        $statement = $this->run('SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?', [$tenantId]);
        return (int) $statement->fetchColumn();
    }

    /** @return list<array<string, mixed>> */
    public function categories(string $tenantId): array
    {
        $statement = $this->run(
            'SELECT id, name, name_ar AS nameAr, color, image_url AS imageUrl,
                    sort_order AS sortOrder, created_at AS createdAt, updated_at AS updatedAt
               FROM inventory_categories WHERE tenant_id = ? ORDER BY sort_order ASC, name ASC',
            [$tenantId]
        );
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $row['sortOrder'] = (int) $row['sortOrder'];
            if ($row['nameAr'] === null) {
                unset($row['nameAr']);
            }
            if ($row['imageUrl'] === null) {
                unset($row['imageUrl']);
            }
            $rows[] = $row;
        }
        return $rows;
    }

    public function saveCategory(string $tenantId, array $category, string $now): void
    {
        $this->run(
            'INSERT INTO inventory_categories
               (tenant_id, id, name, name_ar, color, image_url, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE name = VALUES(name), name_ar = VALUES(name_ar),
               color = VALUES(color), image_url = VALUES(image_url),
               sort_order = VALUES(sort_order), updated_at = VALUES(updated_at)',
            [
                $tenantId, $category['id'], $category['name'],
                $this->nullable($category['nameAr'] ?? null), $category['color'],
                $this->nullable($category['imageUrl'] ?? null), $category['sortOrder'],
                $now, $now
            ]
        );
    }

    public function deleteCategory(string $tenantId, string $id): void
    {
        $this->run('DELETE FROM inventory_categories WHERE tenant_id = ? AND id = ?', [$tenantId, $id]);
    }

    public function saveItem(string $tenantId, array $item, string $now): void
    {
        $id = (string) $item['id'];
        $name = (string) $item['name'];
        $stockMilli = Validation::quantityToMilli($item['currentStock'] ?? 0, 'currentStock');
        $json = (string) json_encode($item, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $archived = ($item['archived'] ?? false) === true ? 1 : 0;
        $supplierId = isset($item['supplierId']) && $item['supplierId'] !== '' ? (string) $item['supplierId'] : null;
        $searchParts = [$name, (string) ($item['nameEn'] ?? ''), (string) ($item['nameAr'] ?? ''),
            (string) ($item['sku'] ?? ''), (string) ($item['category'] ?? ''), (string) ($item['brand'] ?? '')];
        foreach (['barcode', 'barcodes'] as $field) {
            $codes = $field === 'barcode' ? [$item[$field] ?? ''] : (array) ($item[$field] ?? []);
            foreach ($codes as $code) {
                if (is_string($code) && $code !== '') {
                    $searchParts[] = $code;
                }
            }
        }
        $searchText = Validation::normalizeSearch(implode(' ', $searchParts));

        $this->run(
            'INSERT INTO inventory_items (tenant_id, id, name, current_stock_milli, data_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE name = VALUES(name), current_stock_milli = VALUES(current_stock_milli),
               data_json = VALUES(data_json), updated_at = VALUES(updated_at)',
            [$tenantId, $id, $name, $stockMilli, $json, $now]
        );
        $this->run(
            'INSERT INTO inventory_catalog_search
               (tenant_id, product_id, name, name_en, name_ar, sku, category, brand, supplier_id,
                archived, search_text, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE name = VALUES(name), name_en = VALUES(name_en), name_ar = VALUES(name_ar),
               sku = VALUES(sku), category = VALUES(category), brand = VALUES(brand),
               supplier_id = VALUES(supplier_id), archived = VALUES(archived),
               search_text = VALUES(search_text), updated_at = VALUES(updated_at)',
            [
                $tenantId, $id, $name,
                $this->nullable($item['nameEn'] ?? null), $this->nullable($item['nameAr'] ?? null),
                $this->nullable($item['sku'] ?? null), (string) ($item['category'] ?? ''),
                $this->nullable($item['brand'] ?? null), $supplierId, $archived, $searchText, $now
            ]
        );
        $this->run('DELETE FROM inventory_product_codes WHERE tenant_id = ? AND product_id = ?', [$tenantId, $id]);
        $codes = [];
        if (isset($item['sku']) && is_string($item['sku']) && $item['sku'] !== '') {
            $codes[] = ['sku', Validation::normalizeCode($item['sku'])];
        }
        foreach ([$item['barcode'] ?? null, ...(array) ($item['barcodes'] ?? [])] as $code) {
            if (is_string($code) && $code !== '') {
                $codes[] = ['barcode', Validation::normalizeCode($code)];
            }
        }
        $seen = [];
        foreach ($codes as [$type, $code]) {
            $key = $type . ':' . $code;
            if ($code === '' || isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $this->run(
                'INSERT IGNORE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
                 VALUES (?, ?, ?, ?)',
                [$tenantId, $type, $code, $id]
            );
        }
    }

    public function deleteItem(string $tenantId, string $id, string $now): void
    {
        foreach (['inventory_items', 'inventory_catalog_search', 'inventory_product_codes'] as $table) {
            $column = $table === 'inventory_product_codes' ? 'product_id' : ($table === 'inventory_items' ? 'id' : 'product_id');
            $this->run("DELETE FROM {$table} WHERE tenant_id = ? AND {$column} = ?", [$tenantId, $id]);
        }
    }

    public function catalog(string $tenantId, array $filters, int $limit, int $offset): array
    {
        [$where, $binds] = $this->catalogWhere($tenantId, $filters);
        $countStatement = $this->run(
            'SELECT COUNT(*) FROM inventory_catalog_search c WHERE ' . $where,
            $binds
        );
        $total = (int) $countStatement->fetchColumn();
        $order = $this->catalogOrder($filters['sort'] ?? null);
        $statement = $this->run(
            'SELECT c.product_id AS id, c.name, i.data_json AS dataJson, i.current_stock_milli AS stockMilli
               FROM inventory_catalog_search c
               JOIN inventory_items i ON i.tenant_id = c.tenant_id AND i.id = c.product_id
              WHERE ' . $where . ' ORDER BY ' . $order . ' LIMIT ? OFFSET ?',
            [...$binds, $limit, $offset]
        );
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $rows[] = $row;
            }
        }
        return ['rows' => $rows, 'total' => $total];
    }

    public function appendBatch(string $tenantId, array $row): void
    {
        $this->run(
            'INSERT INTO inventory_receiving_batches
               (id, tenant_id, product_id, branch_id, batch_number, expiry_date, quantity_milli,
                supplier_id, invoice_no, recorded_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                $row['id'], $tenantId, $row['productId'], $this->nullable($row['branchId'] ?? null),
                $row['batchNumber'], $row['expiryDate'], $row['quantityMilli'],
                $this->nullable($row['supplierId'] ?? null), $this->nullable($row['invoiceNo'] ?? null),
                $row['recordedBy'], $row['createdAt']
            ]
        );
    }

    public function batches(string $tenantId, array $filters, int $limit): array
    {
        $clauses = ['b.tenant_id = ?'];
        $binds = [$tenantId];
        if (($filters['productId'] ?? '') !== '') {
            $clauses[] = 'b.product_id = ?';
            $binds[] = $filters['productId'];
        }
        $expiringDays = (int) ($filters['expiringDays'] ?? 0);
        if ($expiringDays > 0) {
            $clauses[] = 'b.expiry_date <= DATE_ADD(?, INTERVAL ? DAY)';
            $binds[] = gmdate('Y-m-d');
            $binds[] = $expiringDays;
        }
        $statement = $this->run(
            'SELECT b.id, b.product_id AS productId, COALESCE(i.name, b.product_id) AS productName,
                    b.branch_id AS branchId, b.batch_number AS batchNumber, b.expiry_date AS expiryDate,
                    b.quantity_milli AS quantityMilli, b.supplier_id AS supplierId,
                    b.invoice_no AS invoiceNo, b.recorded_by AS recordedBy, b.created_at AS createdAt
               FROM inventory_receiving_batches b
               LEFT JOIN inventory_items i ON i.tenant_id = b.tenant_id AND i.id = b.product_id
              WHERE ' . implode(' AND ', $clauses) . '
              ORDER BY b.expiry_date ASC, b.created_at DESC LIMIT ?',
            [...$binds, $limit]
        );
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $row['quantity'] = Validation::milliToQuantity($row['quantityMilli']);
            unset($row['quantityMilli']);
            $rows[] = $row;
        }
        return $rows;
    }

    public function appendVariance(string $tenantId, array $row): void
    {
        $this->run(
            'INSERT INTO inventory_count_variance
               (id, tenant_id, branch_id, product_id, system_qty_milli, counted_qty_milli,
                variance_qty_milli, count_type, notes, counted_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                $row['id'], $tenantId, $this->nullable($row['branchId'] ?? null), $row['productId'],
                $row['systemMilli'], $row['countedMilli'], $row['varianceMilli'], $row['countType'],
                $row['notes'], $row['countedBy'], $row['createdAt']
            ]
        );
    }

    public function variances(string $tenantId, array $filters, int $limit): array
    {
        $clauses = ['v.tenant_id = ?'];
        $binds = [$tenantId];
        if (($filters['productId'] ?? '') !== '') {
            $clauses[] = 'v.product_id = ?';
            $binds[] = $filters['productId'];
        }
        if (($filters['from'] ?? '') !== '') {
            $clauses[] = 'v.created_at >= ?';
            $binds[] = $filters['from'];
        }
        if (($filters['to'] ?? '') !== '') {
            $clauses[] = 'v.created_at < ?';
            $binds[] = $filters['to'] . 'T23:59:59.999Z';
        }
        $statement = $this->run(
            'SELECT v.id, v.product_id AS productId, COALESCE(i.name, v.product_id) AS productName,
                    v.system_qty_milli AS systemMilli, v.counted_qty_milli AS countedMilli,
                    v.variance_qty_milli AS varianceMilli, v.count_type AS countType, v.notes,
                    v.counted_by AS countedBy, v.created_at AS createdAt
               FROM inventory_count_variance v
               LEFT JOIN inventory_items i ON i.tenant_id = v.tenant_id AND i.id = v.product_id
              WHERE ' . implode(' AND ', $clauses) . '
              ORDER BY v.created_at DESC LIMIT ?',
            [...$binds, $limit]
        );
        return $this->quantityRows($statement, ['systemMilli' => 'systemQty', 'countedMilli' => 'countedQty', 'varianceMilli' => 'varianceQty']);
    }

    public function appendPrice(string $tenantId, array $row): void
    {
        $this->run(
            'INSERT INTO inventory_price_history
               (id, tenant_id, product_id, supplier_id, sell_price_minor, cost_minor, invoice_no,
                effective_date, recorded_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                $row['id'], $tenantId, $row['productId'], $this->nullable($row['supplierId'] ?? null),
                $row['sellPriceMinor'], $row['costMinor'], $this->nullable($row['invoiceNo'] ?? null),
                $row['effectiveDate'], $row['recordedBy'], $row['createdAt']
            ]
        );
    }

    public function prices(string $tenantId, array $filters, int $limit): array
    {
        $clauses = ['h.tenant_id = ?'];
        $binds = [$tenantId];
        foreach (['productId', 'supplierId'] as $field) {
            if (($filters[$field] ?? '') !== '') {
                $clauses[] = 'h.' . ($field === 'productId' ? 'product_id' : 'supplier_id') . ' = ?';
                $binds[] = $filters[$field];
            }
        }
        $statement = $this->run(
            'SELECT h.id, h.product_id AS productId, COALESCE(i.name, h.product_id) AS productName,
                    h.supplier_id AS supplierId, h.sell_price_minor AS sellPriceMinor,
                    h.cost_minor AS costMinor, h.invoice_no AS invoiceNo,
                    h.effective_date AS effectiveDate, h.recorded_by AS recordedBy, h.created_at AS createdAt
               FROM inventory_price_history h
               LEFT JOIN inventory_items i ON i.tenant_id = h.tenant_id AND i.id = h.product_id
              WHERE ' . implode(' AND ', $clauses) . '
              ORDER BY h.effective_date DESC, h.created_at DESC LIMIT ?',
            [...$binds, $limit]
        );
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $row['sellPriceMinor'] = $row['sellPriceMinor'] === null ? null : (int) $row['sellPriceMinor'];
            $row['costMinor'] = $row['costMinor'] === null ? null : (int) $row['costMinor'];
            $rows[] = $row;
        }
        return $rows;
    }

    public function appendAudit(string $tenantId, string $actorId, string $action, array $details, string $now): void
    {
        $this->run(
            'INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, \'inventory\', ?, ?, ?)',
            [
                Validation::id(), $tenantId, $actorId, $action, $tenantId,
                (string) json_encode($details, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                $now
            ]
        );
    }

    public function appendEvent(string $tenantId, string $actorId, string $actionType, array $payload, string $occurredAt, string $now): void
    {
        $this->run(
            'INSERT INTO inventory_events (id, tenant_id, actor_id, action_type, payload_json, occurred_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)',
            [
                Validation::id(), $tenantId, $actorId, $actionType,
                (string) json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                $occurredAt, $now
            ]
        );
    }

    public function hasOperation(string $tenantId, string $operationId): bool
    {
        $statement = $this->run(
            'SELECT 1 FROM sync_operations WHERE tenant_id = ? AND operation_id = ?',
            [$tenantId, $operationId]
        );
        return $statement->fetchColumn() !== false;
    }

    public function putOperation(string $tenantId, string $operationId, array $result, string $now): void
    {
        $this->run(
            'INSERT INTO sync_operations (tenant_id, operation_id, result_json, created_at)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE result_json = VALUES(result_json)',
            [
                $tenantId, $operationId,
                (string) json_encode($result, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                $now
            ]
        );
    }

    public function operations(string $tenantId, int $limit): array
    {
        $statement = $this->run(
            'SELECT operation_id AS operationId, result_json AS resultJson, created_at AS createdAt
               FROM sync_operations WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
            [$tenantId, $limit]
        );
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $decoded = json_decode((string) ($row['resultJson'] ?? '{}'), true);
            $rows[] = [
                'operationId' => (string) $row['operationId'],
                'result' => is_array($decoded) ? $decoded : [],
                'createdAt' => (string) $row['createdAt']
            ];
        }
        return $rows;
    }

    public function adjustStock(string $tenantId, string $itemId, int $deltaMilli, string $totalField, string $now): bool
    {
        if (!in_array($totalField, ['totalIn', 'totalOut', 'totalWaste'], true)) {
            throw new \InvalidArgumentException('Invalid stock total field.');
        }
        // Lock the row so concurrent sync operations cannot lose an update and
        // so the JSON payload is derived from one consistent snapshot.
        $statement = $this->run(
            'SELECT current_stock_milli AS stockMilli, data_json AS dataJson
               FROM inventory_items WHERE tenant_id = ? AND id = ? FOR UPDATE',
            [$tenantId, $itemId]
        );
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return false;
        }
        $newMilli = (int) $row['stockMilli'] + $deltaMilli;
        if ($newMilli < 0) {
            return false;
        }
        $decoded = json_decode((string) $row['dataJson'], true);
        $item = is_array($decoded) ? $decoded : [];
        $item['currentStock'] = Validation::milliToQuantity($newMilli);
        $item[$totalField] = Validation::milliToQuantity(
            Validation::quantityToMilli($item[$totalField] ?? 0, $totalField) + abs($deltaMilli)
        );
        $item['lastUpdated'] = $now;
        $json = (string) json_encode($item, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $update = $this->run(
            'UPDATE inventory_items SET current_stock_milli = ?, data_json = ?, updated_at = ?
              WHERE tenant_id = ? AND id = ?',
            [$newMilli, $json, $now, $tenantId, $itemId]
        );
        return $update->rowCount() > 0;
    }

    public function transaction(callable $callback): mixed
    {
        if ($this->pdo->inTransaction()) {
            return $callback();
        }
        $this->pdo->beginTransaction();
        try {
            $result = $callback();
            $this->pdo->commit();
            return $result;
        } catch (\Throwable $error) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $error;
        }
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private function decodeItem(array $row): array
    {
        $decoded = json_decode((string) ($row['dataJson'] ?? '{}'), true);
        $item = is_array($decoded) ? $decoded : [];
        $item['id'] = (string) ($row['id'] ?? $item['id'] ?? '');
        $item['currentStock'] = Validation::milliToQuantity($row['stockMilli'] ?? 0);
        return $item;
    }

    /** @param array<string, mixed> $filters @return array{0: string, 1: list<mixed>} */
    private function catalogWhere(string $tenantId, array $filters): array
    {
        $clauses = ['c.tenant_id = ?'];
        $binds = [$tenantId];
        foreach (Validation::searchTokens((string) ($filters['q'] ?? '')) as $token) {
            $clauses[] = 'c.search_text LIKE ?';
            $binds[] = '%' . $token . '%';
        }
        foreach (['category' => 'c.category', 'brand' => 'c.brand', 'supplierId' => 'c.supplier_id'] as $field => $column) {
            $value = trim((string) ($filters[$field] ?? ''));
            if ($value !== '') {
                $clauses[] = 'LOWER(' . $column . ') = LOWER(?)';
                $binds[] = substr($value, 0, $field === 'category' ? 80 : 120);
            }
        }
        $archived = $filters['archived'] ?? null;
        if ($archived !== null) {
            $clauses[] = 'c.archived = ?';
            $binds[] = $archived === true ? 1 : 0;
        }
        return [implode(' AND ', $clauses), $binds];
    }

    private function catalogOrder(mixed $sort): string
    {
        return match ($sort) {
            'updated' => 'c.updated_at DESC, c.name ASC',
            'stock' => "CAST(JSON_EXTRACT(i.data_json, '$.currentStock') AS DECIMAL(20,3)) DESC, c.name ASC",
            'sku' => 'c.sku ASC, c.name ASC',
            default => 'c.name ASC'
        };
    }

    /** @param list<array<string, mixed>> $rows @return list<array<string, mixed>> */
    private function quantityRows(PDOStatement $statement, array $fields): array
    {
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            foreach ($fields as $milliField => $outputField) {
                $row[$outputField] = Validation::milliToQuantity($row[$milliField]);
                unset($row[$milliField]);
            }
            $rows[] = $row;
        }
        return $rows;
    }

    private function nullable(mixed $value): ?string
    {
        return $value === null || $value === '' ? null : (string) $value;
    }

    /** @param list<mixed> $params */
    private function run(string $sql, array $params): PDOStatement
    {
        $statement = $this->pdo->prepare($sql);
        foreach (array_values($params) as $index => $value) {
            $type = is_int($value) ? PDO::PARAM_INT : PDO::PARAM_STR;
            $statement->bindValue($index + 1, $value, $type);
        }
        $statement->execute();
        return $statement;
    }
}
