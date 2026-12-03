<?php
declare(strict_types=1);

namespace NileLink\Tenant;

use NileLink\Config;
use PDO;

/** Shared support-ticket reads and response shaping. */
final class Support
{
    public static function supportEmail(): string
    {
        $email = trim(Config::get('SUPPORT_EMAIL', 'help@nilelink.app'));
        return $email === '' ? 'help@nilelink.app' : $email;
    }

    /** @return array<string, mixed>|null */
    public static function find(PDO $pdo, string $ticketId): ?array
    {
        $statement = $pdo->prepare(
            'SELECT id, user_id AS userId, tenant_id AS tenantId, status
               FROM support_tickets WHERE id = ?'
        );
        $statement->execute([$ticketId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? $row : null;
    }

    /** @return list<array<string, mixed>> */
    public static function replies(PDO $pdo, string $ticketId): array
    {
        $statement = $pdo->prepare(
            'SELECT id, author_role AS authorRole, body, created_at AS createdAt
               FROM support_ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC'
        );
        $statement->execute([$ticketId]);
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $rows[] = [
                'id' => Rows::string($row['id'] ?? null),
                'authorRole' => Rows::string($row['authorRole'] ?? null),
                'body' => Rows::string($row['body'] ?? null),
                'createdAt' => Rows::string($row['createdAt'] ?? null)
            ];
        }
        return $rows;
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    public static function hydrate(PDO $pdo, array $rows, bool $platform): array
    {
        $tickets = [];
        foreach ($rows as $row) {
            $shape = $platform ? self::platformShape($row) : self::tenantShape($row);
            $shape['replies'] = self::replies($pdo, Rows::string($row['id'] ?? null));
            $tickets[] = $shape;
        }
        return $tickets;
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    public static function tenantShape(array $row): array
    {
        return [
            'id' => Rows::string($row['id'] ?? null),
            'ticketNumber' => Rows::string($row['ticketNumber'] ?? null),
            'category' => Rows::string($row['category'] ?? null),
            'subject' => Rows::string($row['subject'] ?? null),
            'message' => Rows::string($row['message'] ?? null),
            'status' => Rows::string($row['status'] ?? null),
            'createdAt' => Rows::string($row['createdAt'] ?? null),
            'updatedAt' => Rows::string($row['updatedAt'] ?? null)
        ];
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    public static function platformShape(array $row): array
    {
        return [
            'id' => Rows::string($row['id'] ?? null),
            'ticketNumber' => Rows::string($row['ticketNumber'] ?? null),
            'tenantId' => Rows::nullableString($row['tenantId'] ?? null),
            'tenantName' => Rows::nullableString($row['tenantName'] ?? null),
            'name' => Rows::string($row['name'] ?? null),
            'email' => Rows::string($row['email'] ?? null),
            'category' => Rows::string($row['category'] ?? null),
            'subject' => Rows::string($row['subject'] ?? null),
            'message' => Rows::string($row['message'] ?? null),
            'status' => Rows::string($row['status'] ?? null),
            'locale' => Rows::string($row['locale'] ?? null),
            'appVersion' => Rows::nullableString($row['appVersion'] ?? null),
            'role' => Rows::nullableString($row['role'] ?? null),
            'branch' => Rows::nullableString($row['branch'] ?? null),
            'createdAt' => Rows::string($row['createdAt'] ?? null),
            'updatedAt' => Rows::string($row['updatedAt'] ?? null)
        ];
    }
}
