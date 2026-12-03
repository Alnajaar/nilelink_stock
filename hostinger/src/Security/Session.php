<?php
declare(strict_types=1);

namespace NileLink\Security;

use NileLink\Config;
use NileLink\Http\Request;
use NileLink\Security\Cookie;
use PDO;

final class Session
{
    public static function token(PDO $pdo, array $user): string
    {
        $statement = $pdo->prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?');
        $statement->execute([(string) ($user['id'] ?? '')]);
        $passwordHash = (string) ($statement->fetch(PDO::FETCH_ASSOC)['passwordHash'] ?? '');

        $hours = max(1, min(24, (int) (Config::get('SESSION_TTL_HOURS', '8') ?: 8)));
        $payload = self::base64UrlEncode((string) json_encode([
            'sub' => (string) ($user['id'] ?? ''),
            'pw' => substr($passwordHash, 0, 12),
            'exp' => time() + $hours * 3600,
            'v' => 1
        ], JSON_THROW_ON_ERROR));

        return 'v2.' . $payload . '.' . Hmac::sha256(Hmac::secret('POS_SESSION_SECRET'), $payload);
    }

    public static function cookie(PDO $pdo, array $user): string
    {
        $hours = max(1, min(24, (int) (Config::get('SESSION_TTL_HOURS', '8') ?: 8)));
        return Cookie::header('nl_session', self::token($pdo, $user), $hours * 3600);
    }

    public static function user(Request $request, PDO $pdo): ?array
    {
        $cookies = Cookie::parse($request->header('cookie'));
        $token = $cookies['nl_session'] ?? null;
        if ($token === null || $token === '') {
            return null;
        }

        $claims = str_starts_with($token, 'v2.') ? self::readSigned($token) : null;
        if ($claims !== null) {
            $statement = $pdo->prepare(
                'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
                        u.employee_id AS employeeId, u.email_verified AS emailVerified,
                        u.password_hash AS passwordHash
                   FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
                  WHERE u.id = ? AND u.active = 1
                    AND (u.tenant_id IS NULL OR t.status <> \'SUSPENDED\')'
            );
            $statement->execute([$claims['sub']]);
            $row = $statement->fetch(PDO::FETCH_ASSOC);
            if (!is_array($row) || !Hmac::equals(substr((string) ($row['passwordHash'] ?? ''), 0, 12), $claims['pw'])) {
                return null;
            }
            return self::shape($row);
        }

        $statement = $pdo->prepare(
            'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
                    u.employee_id AS employeeId, u.email_verified AS emailVerified
               FROM sessions s JOIN users u ON u.id = s.user_id
               LEFT JOIN tenants t ON t.id = u.tenant_id
              WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
                AND (u.tenant_id IS NULL OR t.status <> \'SUSPENDED\')'
        );
        $statement->execute([hash('sha256', $token), gmdate('c')]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? self::shape($row) : null;
    }

    public static function require(Request $request, PDO $pdo): array
    {
        $user = self::user($request, $pdo);
        if ($user === null) {
            throw new HttpError(401, 'authentication_required');
        }
        return $user;
    }

    /** @param array<string, mixed> $row */
    private static function shape(array $row): array
    {
        return [
            'id' => (string) ($row['id'] ?? ''),
            'email' => (string) ($row['email'] ?? ''),
            'name' => (string) ($row['name'] ?? ''),
            'role' => (string) ($row['role'] ?? 'staff'),
            'tenantId' => isset($row['tenantId']) && $row['tenantId'] !== null ? (string) $row['tenantId'] : null,
            'employeeId' => isset($row['employeeId']) && $row['employeeId'] !== null ? (string) $row['employeeId'] : null,
            'emailVerified' => (int) ($row['emailVerified'] ?? 0) === 1
        ];
    }

    /** @return array{sub: string, pw: string, exp: int, v: int}|null */
    private static function readSigned(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3 || $parts[0] !== 'v2' || $parts[1] === '' || $parts[2] === '') {
            return null;
        }
        $expected = Hmac::sha256(Hmac::secret('POS_SESSION_SECRET'), $parts[1]);
        if (!Hmac::equals($parts[2], $expected)) {
            return null;
        }
        try {
            $claims = json_decode(self::base64UrlDecode($parts[1]), true, 512, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return null;
        }
        if (!is_array($claims) || ($claims['v'] ?? null) !== 1) {
            return null;
        }
        $sub = $claims['sub'] ?? null;
        $pw = $claims['pw'] ?? null;
        $exp = $claims['exp'] ?? null;
        if (!is_string($sub) || $sub === '' || !is_string($pw) || !is_int($exp) || $exp <= time()) {
            return null;
        }
        return ['sub' => $sub, 'pw' => $pw, 'exp' => $exp, 'v' => 1];
    }

    private static function base64UrlEncode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    private static function base64UrlDecode(string $value): string
    {
        $remainder = strlen($value) % 4;
        if ($remainder > 0) {
            $value .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($value, '-_', '+/'), true);
        return $decoded === false ? '' : $decoded;
    }
}
