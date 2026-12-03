<?php
declare(strict_types=1);

require __DIR__ . '/../config/bootstrap.php';

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Db\Migrator;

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

try {
    Config::setEnvironment($environment);
    $migrator = new Migrator(Connection::connect());
    $result = $migrator->run(__DIR__ . '/../sql', $dryRun);

    $changes = array_merge($result['applied'], $result['pending']);
    $verb = $dryRun ? 'would apply' : 'applied';
    echo 'Hostinger migration [' . Config::environment() . ']: '
        . $verb . ' ' . count($changes) . ', '
        . 'skipped ' . count($result['skipped']) . PHP_EOL;
    foreach ($changes as $version) {
        echo '  ' . ($dryRun ? 'pending ' : 'applied ') . $version . PHP_EOL;
    }
    exit(0);
} catch (Throwable $exception) {
    $detail = $exception->getPrevious()?->getMessage() ?? $exception->getMessage();
    fwrite(STDERR, 'Migration failed: ' . $detail . PHP_EOL);
    exit(1);
}
