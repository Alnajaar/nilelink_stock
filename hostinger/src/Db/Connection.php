<?php
declare(strict_types=1);

namespace NileLink\Db;

use NileLink\Config;
use PDO;
use PDOException;
use RuntimeException;

final class Connection
{
    public static function isConfigured(): bool
    {
        return Config::has('DB_HOST') && Config::has('DB_NAME') && Config::has('DB_USER');
    }

    public static function connect(): PDO
    {
        if (!self::isConfigured()) {
            throw new RuntimeException(
                'MySQL is not configured. Set DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD.'
            );
        }

        $host = Config::get('DB_HOST');
        $port = Config::get('DB_PORT', '3306');
        $name = Config::get('DB_NAME');
        $user = Config::get('DB_USER');
        $password = Config::get('DB_PASSWORD');

        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $name);

        try {
            return new PDO($dsn, $user, $password, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false
            ]);
        } catch (PDOException $exception) {
            throw new RuntimeException('MySQL connection failed: ' . $exception->getCode(), 0, $exception);
        }
    }
}
