<?php
declare(strict_types=1);

namespace NileLink\Pos;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Security\Pin;

/**
 * Deterministic, file-backed POS state for the Hostinger development router.
 *
 * It is only used when insecure local authentication is enabled and MySQL is
 * absent. Production always reads and writes the normalized MySQL tables.
 */
final class LocalState
{
    public static function active(): bool
    {
        return Config::devAuthBypassEnabled() && !Connection::isConfigured();
    }

    private static function rootPath(): string
    {
        return (string) realpath(__DIR__ . '/../..');
    }

    public static function statePath(): string
    {
        return self::rootPath() . '/.local-db/pos-state.json';
    }

    public static function reset(bool $registerOpen = true): void
    {
        if (!self::active()) {
            return;
        }
        $directory = dirname(self::statePath());
        if (!is_dir($directory)) {
            @mkdir($directory, 0777, true);
        }
        self::write(self::defaultState($registerOpen));
    }

    public static function registerOpen(): bool
    {
        foreach (self::load()['sessions'] ?? [] as $session) {
            if (is_array($session) && ($session['closedAt'] ?? null) === null) {
                return true;
            }
        }
        return false;
    }

    /** @return array<string, mixed> */
    public static function load(): array
    {
        $path = self::statePath();
        if (!is_file($path)) {
            $state = self::defaultState(true);
            self::write($state);
            return $state;
        }
        $decoded = json_decode((string) file_get_contents($path), true);
        if (!is_array($decoded)) {
            $state = self::defaultState(true);
            self::write($state);
            return $state;
        }
        // Building defaults regenerates PIN credentials, which is deliberately
        // slow. Only do it when an older state file is actually missing keys.
        $requiredKeys = [
            'version', 'tenants', 'branches', 'users', 'userByRole', 'employees',
            'pinLookup', 'settings', 'registers', 'sessions', 'products',
            'timeEntries', 'overrides', 'sales', 'saleItems', 'payments', 'voids',
            'refunds', 'refundItems', 'cashMovements', 'stockMovements', 'audit',
            'reprints', 'summaryDay', 'summaryHour', 'summaryItem',
            'summaryCashier', 'rateLimits', 'categories'
        ];
        $needsDefaults = false;
        foreach ($requiredKeys as $key) {
            if (!array_key_exists($key, $decoded)) {
                $needsDefaults = true;
                break;
            }
        }
        if ($needsDefaults) {
            $defaults = self::defaultState(true);
            foreach ($defaults as $key => $value) {
                if (!array_key_exists($key, $decoded)) {
                    $decoded[$key] = $value;
                }
            }
        }
        /** @var array<string, mixed> $decoded */
        return $decoded;
    }

    /** @param array<string, mixed> $state */
    public static function save(array $state): void
    {
        self::write($state);
    }

    /**
     * @param callable(array<string, mixed>): mixed $operation
     * @return mixed
     */
    public static function mutate(callable $operation): mixed
    {
        $state = self::load();
        $result = $operation($state);
        self::write($state);
        return $result;
    }

    /** @return array<string, mixed> */
    public static function fixture(string $key): array
    {
        $path = self::rootPath() . '/tests/fixtures/e2e-fixtures.json';
        $decoded = json_decode((string) @file_get_contents($path), true);
        $value = is_array($decoded) ? ($decoded[$key] ?? null) : null;
        return is_array($value) ? $value : [];
    }

    /** @param array<string, mixed> $state */
    private static function write(array $state): void
    {
        $directory = dirname(self::statePath());
        if (!is_dir($directory)) {
            @mkdir($directory, 0777, true);
        }
        $json = json_encode($state, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $handle = fopen(self::statePath(), 'c');
        if ($handle === false) {
            return;
        }
        try {
            flock($handle, LOCK_EX);
            rewind($handle);
            fwrite($handle, $json);
            ftruncate($handle, strlen($json));
            fflush($handle);
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }

    /** @return array<string, mixed> */
    private static function settingsRow(): array
    {
        $defaults = Support::defaultSettings();
        unset($defaults['lastChange']);
        return array_merge($defaults, Support::settingsView(null), ['lastChangeJson' => null]);
    }

    /** @return array<string, mixed> */
    private static function defaultState(bool $registerOpen): array
    {
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $tenants = [
            'nile-flagship' => [
                'id' => 'nile-flagship',
                'name' => 'Demo Supermarket',
                'businessType' => 'supermarket',
                'timeZone' => 'UTC',
                'status' => 'ACTIVE',
                'paidUntil' => '2030-01-01',
                'currency' => 'USD'
            ],
            'other-tenant' => [
                'id' => 'other-tenant',
                'name' => 'Other Cafe',
                'businessType' => 'coffee_shop',
                'timeZone' => 'UTC',
                'status' => 'ACTIVE',
                'paidUntil' => '2030-01-01',
                'currency' => 'USD'
            ]
        ];
        $branches = [
            'nile-flagship' => [
                'nile-flagship' => ['id' => 'nile-flagship', 'tenantId' => 'nile-flagship', 'name' => 'Main Branch', 'active' => true],
                'nile-branch-2' => ['id' => 'nile-branch-2', 'tenantId' => 'nile-flagship', 'name' => 'Second Branch', 'active' => true]
            ],
            'other-tenant' => [
                'other-tenant' => ['id' => 'other-tenant', 'tenantId' => 'other-tenant', 'name' => 'Other Cafe', 'active' => true]
            ]
        ];
        $users = [
            'user-owner' => ['id' => 'user-owner', 'email' => 'owner@e2e.test', 'name' => 'Demo Owner', 'role' => 'owner', 'tenantId' => 'nile-flagship', 'active' => true, 'employeeId' => 'emp-owner'],
            'user-manager' => ['id' => 'user-manager', 'email' => 'manager@e2e.test', 'name' => 'Layla Haddad', 'role' => 'manager', 'tenantId' => 'nile-flagship', 'active' => true, 'employeeId' => 'emp-manager'],
            'user-cashier' => ['id' => 'user-cashier', 'email' => 'cashier@e2e.test', 'name' => 'Omar Nasser', 'role' => 'cashier', 'tenantId' => 'nile-flagship', 'active' => true, 'employeeId' => 'emp-cashier'],
            'user-cashier-b' => ['id' => 'user-cashier-b', 'email' => 'cashier-b@e2e.test', 'name' => 'Nadia Saleh', 'role' => 'cashier', 'tenantId' => 'nile-flagship', 'active' => true, 'employeeId' => 'emp-cashier-b'],
            'user-teamlead' => ['id' => 'user-teamlead', 'email' => 'teamlead@e2e.test', 'name' => 'Supervisor Lane', 'role' => 'teamlead', 'tenantId' => 'nile-flagship', 'active' => true, 'employeeId' => 'emp-teamlead'],
            'user-other' => ['id' => 'user-other', 'email' => 'owner@other.test', 'name' => 'Other Owner', 'role' => 'owner', 'tenantId' => 'other-tenant', 'active' => true, 'employeeId' => null],
            'user-platform' => ['id' => 'user-platform', 'email' => 'platform@e2e.test', 'name' => 'Platform Administrator', 'role' => 'platform_admin', 'tenantId' => null, 'active' => true, 'employeeId' => null]
        ];
        $userByRole = [
            'owner' => 'user-owner',
            'admin' => 'user-owner',
            'manager' => 'user-manager',
            'teamlead' => 'user-teamlead',
            'employee' => 'user-cashier',
            'cashier' => 'user-cashier',
            'employeeB' => 'user-cashier-b',
            'staff' => 'user-cashier',
            'platform_admin' => 'user-platform',
            'platform' => 'user-platform',
            'cafe' => 'user-other',
            'other' => 'user-other'
        ];
        $pins = self::fixture('pos')['pins'] ?? [];
        $definitions = [
            'owner' => ['emp-owner', 'user-owner', 'Demo Owner', 'admin'],
            'manager' => ['emp-manager', 'user-manager', 'Layla Haddad', 'manager'],
            'teamlead' => ['emp-teamlead', 'user-teamlead', 'Supervisor Lane', 'teamlead'],
            'employee' => ['emp-cashier', 'user-cashier', 'Omar Nasser', 'cashier'],
            'employeeB' => ['emp-cashier-b', 'user-cashier-b', 'Nadia Saleh', 'cashier']
        ];
        $employees = [];
        $pinLookup = [];
        foreach ($definitions as $key => $definition) {
            $pin = (string) ($pins[$key] ?? '');
            if ($pin === '') {
                continue;
            }
            $credentials = Pin::credentials($pin);
            $lookup = Pin::lookupHash('nile-flagship', $pin);
            $employeeId = (string) $definition[0];
            $employees[$employeeId] = [
                'id' => $employeeId,
                'userId' => $definition[1],
                'name' => $definition[2],
                'role' => $definition[3],
                'tenantId' => 'nile-flagship',
                'branchId' => 'nile-flagship',
                'active' => true,
                'pinLookupHash' => $lookup,
                'pinHash' => $credentials['hash'],
                'pinSalt' => $credentials['salt'],
                'failedAttempts' => 0,
                'lockedUntil' => null
            ];
            $pinLookup[$lookup] = $employeeId;
        }

        $products = [];
        foreach (self::fixture('pos')['products'] ?? [] as $index => $product) {
            if (!is_array($product)) {
                continue;
            }
            $id = (string) ($product['id'] ?? '');
            if ($id === '') {
                continue;
            }
            $barcode = '69000000' . str_pad((string) ($index + 1), 5, '0', STR_PAD_LEFT);
            $data = [
                'nameEn' => (string) ($product['name'] ?? ''),
                'category' => $product['category'] ?? null,
                'unit' => $product['unit'] ?? null,
                'sku' => strtoupper($id),
                'barcode' => $barcode,
                'barcodes' => [$barcode],
                'sellPriceMinor' => (int) ($product['sellPriceMinor'] ?? 0),
                'taxRateBps' => (int) ($product['taxRateBps'] ?? 0),
                'taxInclusive' => (bool) ($product['taxInclusive'] ?? false),
                'costMinor' => (int) ($product['costMinor'] ?? 0),
                'currentStock' => (int) round((int) ($product['currentStockMilli'] ?? 0) / 1000),
                'archived' => false
            ];
            if (isset($product['nameAr'])) {
                $data['nameAr'] = $product['nameAr'];
            }
            if (isset($product['imageUrl'])) {
                $data['imageUrl'] = $product['imageUrl'];
            }
            $products[] = [
                'id' => $id,
                'tenantId' => 'nile-flagship',
                'name' => (string) ($product['name'] ?? ''),
                'currentStockMilli' => (int) ($product['currentStockMilli'] ?? 0),
                'data' => $data,
                'updatedAt' => $now
            ];
        }

        $categories = [];
        $palette = ['#0F766E', '#0369A1', '#7C3AED', '#BE123C', '#B45309', '#15803D', '#4338CA', '#C2410C'];
        $seenCategories = [];
        foreach ($products as $product) {
            $name = (string) ($product['data']['category'] ?? '');
            $key = strtolower($name);
            if ($name === '' || isset($seenCategories[$key])) {
                continue;
            }
            $seenCategories[$key] = true;
            $categories[] = [
                'id' => 'seed-' . substr(hash('sha256', $key), 0, 12),
                'tenantId' => 'nile-flagship',
                'name' => $name,
                'color' => $palette[count($categories) % count($palette)],
                'sortOrder' => count($categories),
                'updatedAt' => $now
            ];
        }

        $sessions = [];
        if ($registerOpen) {
            $sessions[] = [
                'id' => 'register-session-front',
                'tenantId' => 'nile-flagship',
                'branchId' => 'nile-flagship',
                'registerId' => 'register-front',
                'openedBy' => 'user-owner',
                'openedAt' => $now,
                'openingFloatMinor' => 10000,
                'closedBy' => null,
                'closedAt' => null,
                'countedCashMinor' => null,
                'blindCount' => false
            ];
        }

        return [
            'version' => 1,
            'tenants' => $tenants,
            'branches' => $branches,
            'users' => $users,
            'userByRole' => $userByRole,
            'employees' => $employees,
            'pinLookup' => $pinLookup,
            'settings' => [
                'nile-flagship' => self::settingsRow(),
                'other-tenant' => self::settingsRow()
            ],
            'registers' => [[
                'id' => 'register-front',
                'tenantId' => 'nile-flagship',
                'branchId' => 'nile-flagship',
                'name' => 'Front Register',
                'active' => true,
                'createdBy' => 'user-owner',
                'createdAt' => $now
            ]],
            'sessions' => $sessions,
            'products' => $products,
            'categories' => $categories,
            'timeEntries' => [[
                'id' => 'http-active-shift-cashier',
                'tenantId' => 'nile-flagship',
                'employeeId' => 'emp-cashier',
                'branchId' => 'nile-flagship',
                'clockIn' => gmdate('Y-m-d\TH:i:s\Z', time() - 60),
                'clockOut' => null,
                'status' => 'open',
                'createdAt' => $now,
                'updatedAt' => $now
            ]],
            'overrides' => [],
            'sales' => [],
            'saleItems' => [],
            'payments' => [],
            'voids' => [],
            'refunds' => [],
            'refundItems' => [],
            'cashMovements' => [],
            'stockMovements' => [],
            'audit' => [],
            'reprints' => [],
            'summaryDay' => [],
            'summaryHour' => [],
            'summaryItem' => [],
            'summaryCashier' => [],
            'rateLimits' => []
        ];
    }
}
