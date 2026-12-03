<?php
declare(strict_types=1);

namespace NileLink\Security;

use PDO;

final class RateLimit
{
    public static function hit(
        PDO $pdo,
        string $scope,
        string $subject,
        int $maxAttempts,
        int $windowSeconds,
        string $errorCode = 'rate_limited'
    ): void {
        $hash = hash('sha256', $subject);
        $now = time();
        $statement = $pdo->prepare(
            'INSERT INTO rate_limits (scope, subject_hash, window_started_at, expires_at, attempts)
             VALUES (?, ?, ?, ?, 1)
             ON DUPLICATE KEY UPDATE
               window_started_at = IF(expires_at <= ?, VALUES(window_started_at), window_started_at),
               expires_at = IF(expires_at <= ?, VALUES(expires_at), expires_at),
               attempts = IF(expires_at <= ?, 1, attempts + 1)'
        );
        $statement->execute([$scope, $hash, $now, $now + $windowSeconds, $now, $now, $now]);

        $check = $pdo->prepare('SELECT attempts, expires_at FROM rate_limits WHERE scope = ? AND subject_hash = ?');
        $check->execute([$scope, $hash]);
        $row = $check->fetch(PDO::FETCH_ASSOC);
        if (is_array($row) && (int) $row['attempts'] > $maxAttempts && (int) $row['expires_at'] > $now) {
            throw new HttpError(429, $errorCode);
        }
    }

    public static function clear(PDO $pdo, string $scope, string $subject): void
    {
        $statement = $pdo->prepare('DELETE FROM rate_limits WHERE scope = ? AND subject_hash = ?');
        $statement->execute([$scope, hash('sha256', $subject)]);
    }
}
