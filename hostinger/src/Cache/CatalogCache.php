<?php
declare(strict_types=1);

namespace NileLink\Cache;

use PDO;

/** Short-lived catalog read cache backed by the MySQL cache_entries table. */
final class CatalogCache
{
    public const NAMESPACE = 'catalog';
    public const TTL_SECONDS = 30;

    /** @var array<string, array{payload: array<string, mixed>, expiresAt: int}> */
    private static array $local = [];

    /** @return array<string, mixed>|null */
    public static function get(?PDO $pdo, string $tenantId, string $key): ?array
    {
        $cacheKey = self::key($tenantId, $key);
        if ($pdo === null) {
            $entry = self::$local[$cacheKey] ?? null;
            if ($entry === null || $entry['expiresAt'] <= time()) {
                unset(self::$local[$cacheKey]);
                return null;
            }
            return $entry['payload'];
        }

        $statement = $pdo->prepare(
            'SELECT payload_json AS payloadJson, expires_at AS expiresAt
               FROM cache_entries WHERE namespace = ? AND cache_key = ?'
        );
        $statement->execute([self::NAMESPACE, $cacheKey]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row) || (int) ($row['expiresAt'] ?? 0) <= time()) {
            return null;
        }
        $decoded = json_decode((string) ($row['payloadJson'] ?? ''), true);
        return is_array($decoded) ? $decoded : null;
    }

    /** @param array<string, mixed> $payload */
    public static function put(?PDO $pdo, string $tenantId, string $key, array $payload): void
    {
        $cacheKey = self::key($tenantId, $key);
        $encoded = (string) json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        if ($pdo === null) {
            self::$local[$cacheKey] = ['payload' => $payload, 'expiresAt' => time() + self::TTL_SECONDS];
            return;
        }

        $statement = $pdo->prepare(
            'INSERT INTO cache_entries (namespace, cache_key, payload_json, expires_at)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json), expires_at = VALUES(expires_at)'
        );
        $statement->execute([self::NAMESPACE, $cacheKey, $encoded, time() + self::TTL_SECONDS]);
    }

    public static function invalidate(?PDO $pdo, string $tenantId): void
    {
        $prefix = $tenantId . ':';
        foreach (array_keys(self::$local) as $cacheKey) {
            if (str_starts_with((string) $cacheKey, $prefix)) {
                unset(self::$local[$cacheKey]);
            }
        }
        if ($pdo === null) {
            return;
        }
        $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $prefix);
        $statement = $pdo->prepare(
            'DELETE FROM cache_entries WHERE namespace = ? AND cache_key LIKE ? ESCAPE \'\\\\\''
        );
        $statement->execute([self::NAMESPACE, $escaped . '%']);
    }

    private static function key(string $tenantId, string $key): string
    {
        return $tenantId . ':' . hash('sha256', $key);
    }
}
