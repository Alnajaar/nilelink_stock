<?php
declare(strict_types=1);

require __DIR__ . '/../config/bootstrap.php';

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Db\Health;
use NileLink\Db\Migrator;

$failures = [];
$assert = static function (bool $condition, string $label) use (&$failures): void {
    echo ($condition ? 'PASS ' : 'FAIL ') . $label . PHP_EOL;
    if (!$condition) {
        $failures[] = $label;
    }
};

/**
 * @param list<string> $acceptedSqlStates
 */
$expectFailure = static function (callable $operation, array $acceptedSqlStates, string $label) use ($assert): void {
    try {
        $operation();
        $assert(false, $label);
    } catch (Throwable $exception) {
        $sqlState = $exception instanceof PDOException ? (string) $exception->getCode() : '';
        $assert(in_array($sqlState, $acceptedSqlStates, true), $label . ' [' . $sqlState . ']');
    }
};

try {
    Config::setEnvironment('local');
    if (!Config::isLocal()) {
        throw new RuntimeException('Database verification is local-only.');
    }

    $connection = Connection::connect();
    if (!(new Migrator($connection))->hasMigration('001')) {
        throw new RuntimeException('Run bin/migrate.php before bin/verify-db.php.');
    }

    $health = Health::snapshot($connection);
    $assert($health['databaseConfigured'] === true && $health['databaseReady'] === true,
        'health reports databaseReady from information_schema');

    $decimalMoney = [];
    $statement = $connection->query(
        'SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()'
    );
    foreach ($statement->fetchAll() as $column) {
        $name = strtolower((string) $column['COLUMN_NAME']);
        $type = strtolower((string) $column['DATA_TYPE']);
        if (preg_match('/(^|_)(minor|milli|bps)($|_)/', $name)
            && in_array($type, ['decimal', 'float', 'double', 'real'], true)) {
            $decimalMoney[] = $name;
        }
    }
    $assert($decimalMoney === [], 'no money, quantity, or rate column uses a float type');

    $generated = [];
    $statement = $connection->query(
        "SELECT COLUMN_NAME, EXTRA FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND COLUMN_NAME IN (
             'open_shift_tenant_id', 'open_shift_employee_id',
             'open_session_tenant_id', 'open_session_register_id'
           )"
    );
    foreach ($statement->fetchAll() as $column) {
        $generated[(string) $column['COLUMN_NAME']] = (string) $column['EXTRA'];
    }
    $assert(count($generated) === 4
        && count(array_filter($generated, static fn(string $extra): bool => stripos($extra, 'GENERATED') !== false)) === 4,
        'open shift and open register uniqueness use generated columns');

    $connection->beginTransaction();

    try {
        $now = '2026-01-01T00:00:00.000Z';
        $insertSale = $connection->prepare(
            'INSERT INTO pos_sales (
               id, tenant_id, branch_id, register_session_id, cashier_id, device_id,
               device_sequence, client_sale_id, client_payload_hash, currency,
               subtotal_minor, tax_minor, discount_minor, total_minor, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $insertSale->execute([
            'db-check-sale', 'dev-market', 'dev-market', 'dev-market-session',
            'dev-market-cashier', 'db-check-device', 900001, 'db-check-client',
            str_repeat('a', 64), 'USD', 1000, 0, 0, 1000, $now
        ]);

        $expectFailure(
            static function () use ($connection, $now): void {
                $statement = $connection->prepare(
                    'INSERT INTO pos_sales (
                       id, tenant_id, branch_id, register_session_id, cashier_id, device_id,
                       device_sequence, client_sale_id, client_payload_hash, currency,
                       subtotal_minor, tax_minor, discount_minor, total_minor, created_at
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                $statement->execute([
                    'db-check-sale-duplicate-client', 'dev-market', 'dev-market', 'dev-market-session',
                    'dev-market-cashier', 'db-check-device', 900002, 'db-check-client',
                    str_repeat('b', 64), 'USD', 1000, 0, 0, 1000, $now
                ]);
            },
            ['23000'],
            'duplicate client_sale_id is rejected'
        );

        $expectFailure(
            static function () use ($connection, $now): void {
                $statement = $connection->prepare(
                    'INSERT INTO pos_sales (
                       id, tenant_id, branch_id, register_session_id, cashier_id, device_id,
                       device_sequence, client_sale_id, client_payload_hash, currency,
                       subtotal_minor, tax_minor, discount_minor, total_minor, created_at
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                $statement->execute([
                    'db-check-sale-duplicate-sequence', 'dev-market', 'dev-market', 'dev-market-session',
                    'dev-market-cashier', 'db-check-device', 900001, 'db-check-client-other',
                    str_repeat('c', 64), 'USD', 1000, 0, 0, 1000, $now
                ]);
            },
            ['23000', '45000'],
            'replayed device sequence is rejected'
        );

        $expectFailure(
            static function () use ($connection): void {
                $connection->exec("UPDATE pos_sales SET total_minor = 2000 WHERE id = 'db-check-sale'");
            },
            ['45000'],
            'pos_sales append-only trigger rejects updates'
        );

        $expectFailure(
            static function () use ($connection, $now): void {
                $statement = $connection->prepare(
                    'INSERT INTO pos_register_sessions (
                       id, tenant_id, branch_id, register_id, opened_by, opened_at,
                       opening_float_minor, blind_count
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
                );
                $statement->execute([
                    'db-check-second-open-session', 'dev-market', 'dev-market',
                    'dev-market-register', 'dev-market-owner', $now, 10000, 0
                ]);
            },
            ['23000'],
            'generated open-session uniqueness rejects a second open session'
        );

        $statement = $connection->prepare(
            'INSERT INTO rate_limits (scope, subject_hash, window_started_at, expires_at, attempts)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE attempts = VALUES(attempts)'
        );
        $statement->execute(['db-check', str_repeat('d', 64), 1, 2, 1]);
        $statement = $connection->prepare(
            'INSERT INTO cache_entries (namespace, cache_key, payload_json, expires_at)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json)'
        );
        $statement->execute(['db-check', 'key', '{}', 2]);

        $storedRateLimit = $connection->query(
            "SELECT attempts FROM rate_limits WHERE scope = 'db-check'"
        )->fetchColumn();
        $storedCache = $connection->query(
            "SELECT payload_json FROM cache_entries WHERE namespace = 'db-check' AND cache_key = 'key'"
        )->fetchColumn();
        $assert((int) $storedRateLimit === 1 && $storedCache === '{}',
            'rate-limit and cache tables are writable');
    } finally {
        if ($connection->inTransaction()) {
            $connection->rollBack();
        }
    }
} catch (Throwable $exception) {
    fwrite(STDERR, 'Database verification failed: ' . $exception->getMessage() . PHP_EOL);
    exit(1);
}

if ($failures !== []) {
    fwrite(STDERR, 'Database verification failed: ' . count($failures) . ' check(s).' . PHP_EOL);
    exit(1);
}

echo 'Hostinger database verification passed.' . PHP_EOL;
exit(0);
