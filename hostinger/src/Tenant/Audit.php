<?php
declare(strict_types=1);

namespace NileLink\Tenant;

use PDO;

/**
 * Append-only audit writers. Details are scrubbed before they are stored so
 * license codes, tokens, passwords and similar values never reach a log.
 */
final class Audit
{
    /** @param array<string, mixed> $details */
    public static function tenant(
        PDO $pdo,
        string $actorId,
        ?string $tenantId,
        string $action,
        string $entityType,
        string $entityId,
        array $details = []
    ): void {
        $statement = $pdo->prepare(
            'INSERT INTO audit_events
               (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            Ids::uuid(),
            $tenantId,
            $actorId,
            $action,
            $entityType,
            $entityId,
            self::encode($details),
            Billing::now()
        ]);
    }

    /** @param array<string, mixed> $details */
    public static function admin(
        PDO $pdo,
        string $actorId,
        string $action,
        string $entityType,
        string $entityId,
        array $details = []
    ): void {
        $statement = $pdo->prepare(
            'INSERT INTO admin_audit_log
               (id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            Ids::uuid(),
            $actorId,
            $action,
            $entityType,
            $entityId,
            self::encode($details),
            Billing::now()
        ]);
    }

    /** @param array<string, mixed> $details */
    private static function encode(array $details): string
    {
        $encoded = json_encode(self::scrub($details), JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
        return $encoded === false ? '{}' : $encoded;
    }

    /** @param array<mixed> $values @return array<mixed> */
    private static function scrub(array $values): array
    {
        $safe = [];
        foreach ($values as $key => $value) {
            $name = strtolower((string) $key);
            if (
                in_array($name, ['code', 'signature', 'authorization', 'cookie'], true)
                || str_contains($name, 'secret')
                || str_contains($name, 'token')
                || str_contains($name, 'password')
                || str_contains($name, 'pin')
            ) {
                $safe[$key] = '[redacted]';
                continue;
            }
            $safe[$key] = is_array($value) ? self::scrub($value) : $value;
        }
        return $safe;
    }
}
