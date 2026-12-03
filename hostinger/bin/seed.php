<?php
declare(strict_types=1);

require __DIR__ . '/../config/bootstrap.php';

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Db\Migrator;
use NileLink\Db\SqlScript;

function optionValue(array $arguments, string $name, string $default = ''): string
{
    foreach ($arguments as $argument) {
        if (str_starts_with($argument, '--' . $name . '=')) {
            return substr($argument, strlen($name) + 3);
        }
    }
    return $default;
}

$environment = optionValue($argv, 'env', Config::environment());
$dryRun = in_array('--dry-run', $argv, true);
$passwordEnvironment = optionValue($argv, 'password-env', 'HOSTINGER_LOCAL_PASSWORD');
$pinEnvironment = optionValue($argv, 'pin-env', 'HOSTINGER_LOCAL_PIN');
$cashierPinEnvironment = optionValue($argv, 'cashier-pin-env', 'HOSTINGER_LOCAL_CASHIER_PIN');

try {
    Config::setEnvironment($environment);

    $sql = file_get_contents(__DIR__ . '/../sql/seed_dev.sql');
    if ($sql === false) {
        throw new RuntimeException('Unable to read seed_dev.sql.');
    }

    if ($dryRun) {
        echo 'Seed [' . Config::environment() . ']: dry run, '
            . count(SqlScript::statements($sql)) . ' statements pending.' . PHP_EOL;
        exit(0);
    }

    $password = (string) getenv($passwordEnvironment);
    $pin = (string) getenv($pinEnvironment);
    $cashierPin = (string) getenv($cashierPinEnvironment);
    if ($password === '' || $pin === '' || $cashierPin === '') {
        throw new RuntimeException(
            'Set ' . $passwordEnvironment . ', ' . $pinEnvironment . ', and ' . $cashierPinEnvironment
            . ' locally before seeding. Values are never printed.'
        );
    }
    if (!Config::has('EMPLOYEE_PIN_PEPPER')) {
        throw new RuntimeException('EMPLOYEE_PIN_PEPPER must be configured before seeding PIN hashes.');
    }

    $connection = Connection::connect();
    if (!(new Migrator($connection))->hasMigration('001')) {
        throw new RuntimeException('Run bin/migrate.php before bin/seed.php.');
    }

    $passwordSalt = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
    $pinSalt = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
    $passwordHash = hash_pbkdf2('sha256', $password, $passwordSalt, 100000, 64);
    $pinHash = hash_pbkdf2('sha256', $pin, $pinSalt, 100000, 64);
    $cashierPinSalt = rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
    $cashierPinHash = hash_pbkdf2('sha256', $cashierPin, $cashierPinSalt, 100000, 64);
    $pepper = Config::get('EMPLOYEE_PIN_PEPPER');
    $pinLookup = static fn(string $tenantId, string $candidate): string =>
        hash_hmac('sha256', $tenantId . ':' . $candidate, $pepper);

    $replacements = [
        '__PASSWORD_HASH__' => $passwordHash,
        '__PASSWORD_SALT__' => $passwordSalt,
        '__PIN_HASH__' => $pinHash,
        '__PIN_SALT__' => $pinSalt,
        '__CASHIER_PIN_HASH__' => $cashierPinHash,
        '__CASHIER_PIN_SALT__' => $cashierPinSalt,
        '__PIN_LOOKUP_CAFE__' => $pinLookup('dev-cafe', $pin),
        '__PIN_LOOKUP_RESTAURANT__' => $pinLookup('dev-restaurant', $pin),
        '__PIN_LOOKUP_MARKET__' => $pinLookup('dev-market', $pin),
        '__PIN_LOOKUP_MARKET_CASHIER__' => $pinLookup('dev-market', $cashierPin)
    ];

    $sql = strtr($sql, $replacements);
    if (str_contains($sql, '__')) {
        throw new RuntimeException('Seed file contains an unresolved placeholder.');
    }

    foreach (SqlScript::statements($sql) as $index => $statement) {
        try {
            $connection->exec($statement);
        } catch (Throwable $exception) {
            throw new RuntimeException('Seed failed at statement ' . ($index + 1) . '.', 0, $exception);
        }
    }

    echo 'Seed [' . Config::environment() . ']: applied cafe, restaurant, and supermarket fixtures.' . PHP_EOL;
    exit(0);
} catch (Throwable $exception) {
    $detail = $exception->getPrevious()?->getMessage() ?? $exception->getMessage();
    fwrite(STDERR, 'Seed failed: ' . $detail . PHP_EOL);
    exit(1);
}
