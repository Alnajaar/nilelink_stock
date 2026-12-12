<?php
declare(strict_types=1);

require __DIR__ . '/../config/bootstrap.php';

use NileLink\Config;
use NileLink\Db\Health;
use NileLink\Db\SqlScript;
use NileLink\Http\Request;
use NileLink\Security\GeoFence;
use NileLink\Security\HttpError;
use NileLink\Security\Password;
use NileLink\Security\SameOrigin;

$failures = [];
$assert = static function (bool $condition, string $label) use (&$failures): void {
    echo ($condition ? 'PASS ' : 'FAIL ') . $label . PHP_EOL;
    if (!$condition) {
        $failures[] = $label;
    }
};

$newPasswordHash = Password::hash('test-password-for-hash-upgrade');
$legacyPasswordHash = Password::hash('test-password-for-hash-upgrade', 'legacy-test-salt');
$assert(preg_match('/^pbkdf2-sha256\\$600000\\$/', $newPasswordHash['salt']) === 1
    && !Password::needsRehash($newPasswordHash['salt']),
    'new password hashes use the current PBKDF2 work factor');
$assert(Password::verify('test-password-for-hash-upgrade', $legacyPasswordHash['salt'], $legacyPasswordHash['hash'])
    && Password::needsRehash($legacyPasswordHash['salt']),
    'legacy password hashes remain verifiable and are marked for upgrade');

$sql = (string) file_get_contents(__DIR__ . '/../sql/001_init_mysql.sql');
$categorySql = (string) file_get_contents(__DIR__ . '/../sql/002_inventory_categories.sql');
$seed = (string) file_get_contents(__DIR__ . '/../sql/seed_dev.sql');
$migrator = (string) file_get_contents(__DIR__ . '/../bin/migrate.php')
    . (string) file_get_contents(__DIR__ . '/../src/Db/Migrator.php');
$seeder = (string) file_get_contents(__DIR__ . '/../bin/seed.php');
$verifier = (string) file_get_contents(__DIR__ . '/../bin/verify-db.php');
$router = (string) file_get_contents(__DIR__ . '/../src/Http/Router.php');

$unverifiedDistance = GeoFence::measureUnverifiedDistance(0, 0, 24.7136, 46.6753, 1);
$assert($unverifiedDistance !== null && $unverifiedDistance > 100,
    'client GPS outside the configured radius is recorded only as an unverified estimate');
$assert(GeoFence::measureUnverifiedDistance(0, 0, 24.7136, 46.6753, 0) === null
    && GeoFence::measureUnverifiedDistance('invalid', 0, 24.7136, 46.6753, 1) === null,
    'unverified location estimates are omitted when disabled or invalid');

$assert(str_contains($sql, 'CREATE TABLE users (') && !str_contains($sql, 'users_cashier_role_base'),
    'cashier role is a real users table');
$assert(str_contains($sql, "'cashier'") && str_contains($sql, 'CREATE TABLE employee_invites ('),
    'cashier role is first class in real invite tables');
$assert(!str_contains($sql, 'lines_json') && !str_contains($sql, 'payments_json')
    && !str_contains($sql, 'stock_movements_json') && !str_contains($sql, 'audit_json'),
    'sale documents are normalized into child tables');
$assert(str_contains($sql, 'CREATE TABLE pos_sale_items (')
    && str_contains($sql, 'CREATE TABLE pos_payments (')
    && str_contains($sql, 'CREATE TABLE pos_stock_movements (')
    && str_contains($sql, 'CREATE TABLE pos_audit_log ('),
    'normalized sale child tables exist');

$requiredTables = [
    'tenants', 'plans', 'users', 'sessions', 'employees', 'employee_invites',
    'time_entries', 'inventory_items', 'inventory_catalog_search', 'inventory_product_codes',
    'rate_limits', 'cache_entries', 'pos_branches', 'pos_settings', 'pos_registers',
    'pos_register_sessions', 'pos_sales', 'pos_sale_items', 'pos_payments', 'pos_refunds',
    'pos_cash_movements', 'pos_stock_movements', 'pos_audit_log'
];
$missing = array_values(array_filter($requiredTables, static fn(string $table): bool =>
    !str_contains($sql, 'CREATE TABLE ' . $table . ' (')));
$assert($missing === [], 'consolidated baseline contains required tables');
$assert(str_contains($categorySql, 'CREATE TABLE inventory_categories (')
    && str_contains($categorySql, 'PRIMARY KEY (tenant_id, id)')
    && str_contains($categorySql, 'inventory_categories_tenant_fk'),
    'category customization migration is tenant scoped');

$invalidMoney = array_values(array_filter(
    explode("\n", $sql),
    static function (string $line): bool {
        if (!preg_match('/_(minor|milli|bps)\b/i', $line)) {
            return false;
        }
        return (bool) preg_match('/\b(FLOAT|DOUBLE|DECIMAL|REAL)\b/i', $line);
    }
));
$assert($invalidMoney === [], 'money, quantity and rate fields use integer columns');
$assert(str_contains($sql, 'open_shift_tenant_id VARCHAR(191) GENERATED ALWAYS AS')
    && str_contains($sql, 'open_session_register_id VARCHAR(191) GENERATED ALWAYS AS'),
    'partial uniqueness is converted to generated columns');
$assert(substr_count($sql, "SIGNAL SQLSTATE '45000'") >= 20,
    'append-only guards use MySQL SIGNAL triggers');
$assert(str_contains($sql, 'ON DUPLICATE KEY UPDATE'), 'upserts use ON DUPLICATE KEY UPDATE');
$assert(str_contains($sql, 'UNIQUE KEY pos_sales_client_sale_uq (tenant_id, client_sale_id)')
    && str_contains($sql, 'UNIQUE KEY pos_sales_device_sequence_uq (tenant_id, branch_id, device_id, device_sequence)')
    && str_contains($sql, 'UNIQUE KEY pos_cash_movements_client_uq (tenant_id, client_movement_id)')
    && str_contains($sql, 'CREATE TABLE pos_manager_overrides ('),
    'POS idempotency keys are preserved');
$assert(str_contains($migrator, 'checksum') && str_contains($migrator, '--dry-run')
    && str_contains($migrator, 'Forward-only migration refused.'),
    'migration runner records checksums and supports dry run');
$assert(str_contains($seeder, 'HOSTINGER_LOCAL_PASSWORD') && str_contains($seeder, 'never printed'),
    'seed runner reads local credentials from environment only');
$assert(str_contains($verifier, 'duplicate client_sale_id is rejected')
    && str_contains($verifier, 'replayed device sequence is rejected')
    && str_contains($verifier, 'rollBack()'),
    'database verifier checks idempotency keys in a rolled-back transaction');
$assert(str_contains($router, 'Health::snapshot()'), 'health route uses real health snapshot');

$statements = SqlScript::statements(
    "DELIMITER $$\nCREATE TRIGGER t BEFORE UPDATE ON x FOR EACH ROW\nBEGIN\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'x;y';\nEND$$\nDELIMITER ;\nSELECT 'a;b';"
);
$assert(count($statements) === 2
    && str_contains($statements[0], "SIGNAL SQLSTATE '45000'")
    && str_contains($statements[1], "'a;b'"),
    'SQL parser handles DELIMITER blocks and semicolons in strings');
$assert(count(SqlScript::statements($sql)) >= 70
    && count(SqlScript::statements($seed)) >= 10,
    'baseline and seed scripts parse into executable statements');

$tempDirectory = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'nilelink-config-test-' . bin2hex(random_bytes(6));
mkdir($tempDirectory);
foreach (['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'ALLOW_INSECURE_AUTH', 'HOSTINGER_E2E_MODE'] as $key) {
    putenv($key);
}
putenv('ALLOW_INSECURE_AUTH=1');
Config::load($tempDirectory);
Config::setEnvironment('local');
$healthPayload = Health::snapshot();
$expectedHealthKeys = [
    'status', 'databaseConfigured', 'databaseReady', 'authConfigured', 'posSessionConfigured',
    'mailConfigured', 'captchaConfigured', 'registrationReady', 'superAdminMfaReady',
    'licenseSigningConfigured', 'devAuthBypass', 'timestamp'
];
$actualHealthKeys = array_keys($healthPayload);
sort($expectedHealthKeys);
sort($actualHealthKeys);
$assert($actualHealthKeys === $expectedHealthKeys
    && $healthPayload['status'] === 'degraded'
    && $healthPayload['databaseConfigured'] === false,
    'health snapshot preserves the contract shape with an unconfigured database');
$localBypass = Config::devAuthBypassEnabled();
Config::setEnvironment('production');
$productionBypass = Config::devAuthBypassEnabled();
putenv('ALLOW_INSECURE_AUTH');
rmdir($tempDirectory);
$assert($localBypass && !$productionBypass,
    'insecure auth bypass is local-only');

putenv('APP_BASE_URL=https://store.example:8443');
Config::load(__DIR__ . '/../config');
$originalServer = $_SERVER;
$allowsOrigin = static function (string $origin, string $fetchSite = 'same-origin') use (&$originalServer): bool {
    $_SERVER = [
        'REQUEST_METHOD' => 'POST',
        'REQUEST_URI' => '/api/test',
        'HTTP_ORIGIN' => $origin,
        'HTTP_HOST' => 'attacker-controlled.example',
        'HTTP_SEC_FETCH_SITE' => $fetchSite
    ];
    try {
        SameOrigin::assert(Request::fromGlobals());
        return true;
    } catch (HttpError) {
        return false;
    } finally {
        $_SERVER = $originalServer;
    }
};
$assert($allowsOrigin('https://store.example:8443'),
    'same-origin validation accepts the configured scheme, host and port');
$assert(!$allowsOrigin('http://store.example:8443')
    && !$allowsOrigin('https://store.example')
    && !$allowsOrigin('https://attacker.example'),
    'same-origin validation rejects mismatched scheme, port and host');
$assert(!$allowsOrigin('https://store.example:8443', 'cross-site'),
    'same-origin validation rejects cross-site fetch metadata');
putenv('APP_BASE_URL');

if ($failures !== []) {
    fwrite(STDERR, 'Hostinger H1 tests failed: ' . count($failures) . ' check(s).' . PHP_EOL);
    exit(1);
}

echo 'Hostinger H1 tests passed.' . PHP_EOL;
exit(0);
