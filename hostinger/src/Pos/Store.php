<?php
declare(strict_types=1);

namespace NileLink\Pos;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Http\Request;
use NileLink\Security\HttpError;

/**
 * Table-oriented data access shared by the POS endpoints.
 *
 * Rows use camelCase keys on both backends. MySQL writes go through
 * MysqlStore; the file-backed local fallback uses LocalStore only when the
 * development auth bypass is enabled and no MySQL configuration exists.
 */
abstract class Store
{
    /** @var array<string,array{table:string,columns:array<string,string>}> */
    public const SCHEMA = [
        'tenants' => ['table' => 'tenants', 'columns' => [
            'id' => 'id', 'name' => 'name', 'businessType' => 'business_type',
            'timeZone' => 'timezone', 'status' => 'status', 'paidUntil' => 'paid_until',
            'currency' => 'currency'
        ]],
        'branches' => ['table' => 'pos_branches', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'name' => 'name',
            'active' => 'active', 'createdAt' => 'created_at'
        ]],
        'users' => ['table' => 'users', 'columns' => [
            'id' => 'id', 'email' => 'email', 'name' => 'name', 'role' => 'role',
            'tenantId' => 'tenant_id', 'active' => 'active', 'employeeId' => 'employee_id'
        ]],
        'employees' => ['table' => 'employees', 'columns' => [
            'id' => 'id', 'userId' => 'user_id', 'tenantId' => 'tenant_id',
            'name' => 'name', 'branchId' => 'branch_id', 'active' => 'active',
            'pinLookupHash' => 'pin_lookup_hash', 'pinHash' => 'pin_hash',
            'pinSalt' => 'pin_salt', 'failedAttempts' => 'failed_pin_attempts',
            'lockedUntil' => 'pin_locked_until'
        ]],
        'timeEntries' => ['table' => 'time_entries', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'employeeId' => 'employee_id',
            'branchId' => 'branch_id', 'clockIn' => 'clock_in', 'clockOut' => 'clock_out',
            'status' => 'status', 'createdAt' => 'created_at', 'updatedAt' => 'updated_at'
        ]],
        'settings' => ['table' => 'pos_settings', 'columns' => [
            'tenantId' => 'tenant_id', 'requireActiveShift' => 'require_active_shift',
            'allowNegativeStock' => 'allow_negative_stock',
            'refundManagerLimitMinor' => 'refund_manager_limit_minor',
            'maxDiscountBps' => 'max_discount_bps', 'taxOnDiscountedBase' => 'tax_on_discounted_base',
            'receiptPaper' => 'receipt_paper', 'receiptFooter' => 'receipt_footer',
            'taxNumber' => 'tax_number', 'lastChangeJson' => 'last_change_json'
        ]],
        'registers' => ['table' => 'pos_registers', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'name' => 'name', 'active' => 'active', 'createdBy' => 'created_by',
            'createdAt' => 'created_at'
        ]],
        'sessions' => ['table' => 'pos_register_sessions', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'registerId' => 'register_id', 'openedBy' => 'opened_by', 'openedAt' => 'opened_at',
            'openingFloatMinor' => 'opening_float_minor', 'closedBy' => 'closed_by',
            'closedAt' => 'closed_at', 'countedCashMinor' => 'counted_cash_minor',
            'blindCount' => 'blind_count'
        ]],
        'overrides' => ['table' => 'pos_manager_overrides', 'columns' => [
            'nonce' => 'nonce', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'actorId' => 'actor_id', 'approverId' => 'approver_id',
            'permission' => 'permission', 'reason' => 'reason', 'expiresAt' => 'expires_at',
            'consumedAt' => 'consumed_at', 'createdAt' => 'created_at'
        ]],
        'sales' => ['table' => 'pos_sales', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'registerSessionId' => 'register_session_id', 'cashierId' => 'cashier_id',
            'shiftId' => 'shift_id', 'deviceId' => 'device_id', 'deviceSequence' => 'device_sequence',
            'clientSaleId' => 'client_sale_id', 'payloadHash' => 'client_payload_hash',
            'currency' => 'currency', 'customer' => 'customer',
            'subtotalMinor' => 'subtotal_minor', 'taxMinor' => 'tax_minor',
            'discountMinor' => 'discount_minor', 'totalMinor' => 'total_minor',
            'createdAt' => 'created_at'
        ]],
        'saleItems' => ['table' => 'pos_sale_items', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'saleId' => 'sale_id',
            'itemId' => 'item_id', 'itemName' => 'item_name', 'sku' => 'sku',
            'barcode' => 'barcode', 'quantityMilli' => 'quantity_milli',
            'unitPriceMinor' => 'unit_price_minor', 'taxRateBps' => 'tax_rate_bps',
            'taxInclusive' => 'tax_inclusive', 'subtotalMinor' => 'line_subtotal_minor',
            'taxMinor' => 'line_tax_minor', 'totalMinor' => 'line_total_minor'
        ]],
        'payments' => ['table' => 'pos_payments', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'saleId' => 'sale_id',
            'method' => 'method', 'amountMinor' => 'amount_minor',
            'changeMinor' => 'change_minor', 'reference' => 'reference',
            'createdAt' => 'created_at'
        ]],
        'voids' => ['table' => 'pos_sale_voids', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'saleId' => 'sale_id', 'saleItemId' => 'sale_item_id', 'actorId' => 'actor_id',
            'quantityMilli' => 'quantity_milli', 'unitPriceMinor' => 'unit_price_minor',
            'reason' => 'reason', 'createdAt' => 'created_at'
        ]],
        'refunds' => ['table' => 'pos_refunds', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'saleId' => 'sale_id', 'registerSessionId' => 'register_session_id',
            'requestedBy' => 'requested_by', 'approvedBy' => 'approved_by',
            'reason' => 'reason', 'paymentMethod' => 'payment_method',
            'amountMinor' => 'amount_minor', 'taxMinor' => 'tax_minor',
            'status' => 'status', 'createdAt' => 'created_at'
        ]],
        'refundItems' => ['table' => 'pos_refund_items', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'refundId' => 'refund_id',
            'saleItemId' => 'sale_item_id', 'quantityMilli' => 'quantity_milli',
            'restock' => 'restock', 'taxMinor' => 'tax_minor'
        ]],
        'cashMovements' => ['table' => 'pos_cash_movements', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'registerSessionId' => 'register_session_id', 'actorId' => 'actor_id',
            'type' => 'movement_type', 'amountMinor' => 'amount_minor',
            'reason' => 'reason', 'movementId' => 'client_movement_id',
            'createdAt' => 'created_at'
        ]],
        'stockMovements' => ['table' => 'pos_stock_movements', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'saleId' => 'sale_id', 'saleItemId' => 'sale_item_id',
            'itemId' => 'item_id', 'quantityMilli' => 'quantity_milli',
            'type' => 'movement_type', 'createdAt' => 'created_at'
        ]],
        'audit' => ['table' => 'pos_audit_log', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'actorId' => 'actor_id', 'approverId' => 'approver_id', 'action' => 'action',
            'entityType' => 'entity_type', 'entityId' => 'entity_id', 'reason' => 'reason',
            'beforeJson' => 'before_json', 'afterJson' => 'after_json',
            'createdAt' => 'created_at'
        ]],
        'reprints' => ['table' => 'pos_reprints', 'columns' => [
            'id' => 'id', 'tenantId' => 'tenant_id', 'branchId' => 'branch_id',
            'saleId' => 'sale_id', 'actorId' => 'actor_id', 'createdAt' => 'created_at'
        ]],
        'summaryDay' => ['table' => 'pos_sales_day_summary', 'columns' => [
            'tenantId' => 'tenant_id', 'branchId' => 'branch_id', 'day' => 'day',
            'saleCount' => 'sale_count', 'revenueMinor' => 'revenue_minor',
            'taxMinor' => 'tax_minor', 'voidCount' => 'void_count',
            'voidTotalMinor' => 'void_total_minor'
        ]],
        'summaryHour' => ['table' => 'pos_sales_hour_summary', 'columns' => [
            'tenantId' => 'tenant_id', 'branchId' => 'branch_id', 'day' => 'day',
            'hour' => 'hour', 'saleCount' => 'sale_count', 'totalMinor' => 'total_minor'
        ]],
        'summaryItem' => ['table' => 'pos_sales_item_summary', 'columns' => [
            'tenantId' => 'tenant_id', 'branchId' => 'branch_id', 'day' => 'day',
            'itemId' => 'item_id', 'itemName' => 'item_name',
            'quantityMilli' => 'quantity_milli', 'totalMinor' => 'total_minor'
        ]],
        'summaryCashier' => ['table' => 'pos_sales_cashier_summary', 'columns' => [
            'tenantId' => 'tenant_id', 'branchId' => 'branch_id', 'day' => 'day',
            'cashierId' => 'cashier_id', 'shiftId' => 'shift_id',
            'cashierName' => 'cashier_name', 'saleCount' => 'sale_count',
            'totalMinor' => 'total_minor'
        ]],
        'inventory' => ['table' => 'inventory_items', 'columns' => [
            'tenantId' => 'tenant_id', 'id' => 'id', 'name' => 'name',
            'currentStockMilli' => 'current_stock_milli', 'data' => 'data_json',
            'updatedAt' => 'updated_at'
        ]],
        'categories' => ['table' => 'inventory_categories', 'columns' => [
            'tenantId' => 'tenant_id', 'id' => 'id', 'name' => 'name',
            'nameAr' => 'name_ar', 'color' => 'color', 'imageUrl' => 'image_url',
            'sortOrder' => 'sort_order', 'updatedAt' => 'updated_at'
        ]],
        'rateLimits' => ['table' => 'rate_limits', 'columns' => [
            'scope' => 'scope', 'subjectHash' => 'subject_hash',
            'windowStartedAt' => 'window_started_at', 'expiresAt' => 'expires_at',
            'attempts' => 'attempts'
        ]]
    ];

    /** @var array<string,list<string>> */
    public const PRIMARY_KEYS = [
        'settings' => ['tenantId'],
        'summaryDay' => ['tenantId', 'branchId', 'day'],
        'summaryHour' => ['tenantId', 'branchId', 'day', 'hour'],
        'summaryItem' => ['tenantId', 'branchId', 'day', 'itemId'],
        'summaryCashier' => ['tenantId', 'branchId', 'day', 'cashierId', 'shiftId'],
        'rateLimits' => ['scope', 'subjectHash']
    ];

    public static function create(?Request $request = null): Store
    {
        if (Connection::isConfigured()) {
            return new MysqlStore(Connection::connect());
        }
        if (LocalState::active()) {
            return new LocalStore();
        }
        throw new HttpError(503, 'database_not_configured');
    }

    public static function isLocalMode(): bool
    {
        return !Connection::isConfigured() && LocalState::active();
    }

    /** @return array{table:string,columns:array<string,string>} */
    public static function definition(string $table): array
    {
        $definition = self::SCHEMA[$table] ?? null;
        if ($definition === null) {
            throw new HttpError(500, 'request_failed');
        }
        return $definition;
    }

    public static function column(string $table, string $key): string
    {
        $column = self::definition($table)['columns'][$key] ?? null;
        if ($column === null) {
            throw new HttpError(500, 'request_failed');
        }
        return $column;
    }

    /** @param array<string,mixed> $row @return array<string,mixed> */
    public static function normalize(string $table, array $row): array
    {
        $normalized = [];
        foreach (self::definition($table)['columns'] as $key => $column) {
            if (array_key_exists($column, $row)) {
                $normalized[$key] = $row[$column];
            } elseif (array_key_exists($key, $row)) {
                $normalized[$key] = $row[$key];
            }
        }
        return $normalized;
    }

    /** @param array<string,mixed> $row @return array<string,mixed> */
    public static function denormalize(string $table, array $row): array
    {
        $denormalized = [];
        foreach (self::definition($table)['columns'] as $key => $column) {
            if (!array_key_exists($key, $row)) {
                continue;
            }
            $value = $row[$key];
            if (is_bool($value)) {
                $value = $value ? 1 : 0;
            } elseif (is_array($value) || is_object($value)) {
                $value = Support::jsonEncode($value);
            }
            $denormalized[$column] = $value;
        }
        return $denormalized;
    }

    abstract public function isLocal(): bool;

    /** @param callable(static):mixed $operation */
    abstract public function transaction(callable $operation): mixed;

    /**
     * @param array<string,mixed> $criteria
     * @param array{order?:array<int,array{0:string,1?:string}>,limit?:int} $options
     * @return list<array<string,mixed>>
     */
    abstract public function select(string $table, array $criteria = [], array $options = []): array;

    /** @param array<string,mixed> $row */
    abstract public function insert(string $table, array $row): void;

    /**
     * @param array<string,mixed> $criteria
     * @param array<string,mixed> $values
     */
    abstract public function update(string $table, array $criteria, array $values): int;

    /** @param array<string,mixed> $criteria */
    abstract public function delete(string $table, array $criteria): int;

    /**
     * @param array<string,mixed> $row
     * @param array<string,string> $assignments column => 'increment'|'value'
     */
    abstract public function upsert(string $table, array $row, array $assignments = []): void;

    abstract public function rateHit(
        string $scope,
        string $subject,
        int $maxAttempts,
        int $windowSeconds,
        string $errorCode
    ): void;

    abstract public function rateClear(string $scope, string $subject): void;
}
