<?php
declare(strict_types=1);

namespace NileLink\Tenant;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Http\Request;
use NileLink\Security\Cookie;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;
use NileLink\Security\SameOrigin;
use NileLink\Security\Session;
use PDO;

/**
 * Authentication and authorization shared by tenant, support, and platform
 * handlers. The only non-DB path is the local E2E fixture fallback, which is
 * gated by Config::devAuthBypassEnabled() and an absent DB configuration.
 */
final class Access
{
    /** @return array<string, mixed> */
    public static function requireUser(Request $request): array
    {
        if (Connection::isConfigured()) {
            return Session::require($request, Connection::connect());
        }
        if (!Config::devAuthBypassEnabled()) {
            throw new HttpError(503, 'database_not_configured');
        }

        $cookies = Cookie::parse($request->header('cookie'));
        $roleKey = $cookies['nilelink_e2e_session'] ?? '';
        $fixture = self::fixtureUser($roleKey);
        if ($fixture === null) {
            throw new HttpError(401, 'authentication_required');
        }
        return $fixture;
    }

    public static function requirePdo(): PDO
    {
        if (!Connection::isConfigured()) {
            throw new HttpError(503, 'database_not_configured');
        }
        return Connection::connect();
    }

    public static function fixtureMode(): bool
    {
        return !Connection::isConfigured() && Config::devAuthBypassEnabled();
    }

    /** @param array<string, mixed> $user */
    public static function requireTenantId(array $user): string
    {
        $tenantId = self::stringValue($user['tenantId'] ?? null);
        if ($tenantId === '') {
            throw new HttpError(400, 'workspace_id_required');
        }
        return $tenantId;
    }

    /** @param array<string, mixed> $user */
    public static function requireOwner(array $user): void
    {
        if (!Permissions::can(self::stringValue($user['role'] ?? null), 'plan.view')) {
            throw new HttpError(403, 'owner_only_billing');
        }
    }

    /** @param array<string, mixed> $user */
    public static function requirePlatform(array $user): void
    {
        $role = self::stringValue($user['role'] ?? null);
        if ($role !== 'platform_admin' || !Permissions::can($role, 'platform.manage')) {
            throw new HttpError(403, 'action_not_allowed');
        }
    }

    /** @param array<string, mixed> $user */
    public static function assertTenantScope(array $user, string $tenantId): void
    {
        if (self::stringValue($user['role'] ?? null) === 'platform_admin') {
            return;
        }
        if (self::stringValue($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'workspace_forbidden');
        }
    }

    public static function assertSameOrigin(Request $request): void
    {
        SameOrigin::assert($request);
    }

    /** @return array<string, mixed> */
    public static function body(Request $request, int $maxBytes): array
    {
        if (strlen($request->rawBody) > $maxBytes) {
            throw new HttpError(413, 'body_too_large');
        }
        if ($request->body === null) {
            if ($request->rawBody !== '') {
                throw new HttpError(400, 'invalid_json');
            }
            return [];
        }
        return $request->body;
    }

    public static function stringValue(mixed $value): string
    {
        return is_scalar($value) ? (string) $value : '';
    }

    /** Cloudflare counts UTF-16 code units; mb_strlen is the closest PHP match. */
    public static function textLength(string $value): int
    {
        return function_exists('mb_strlen') ? mb_strlen($value, 'UTF-8') : strlen($value);
    }

    public static function truncate(string $value, int $length): string
    {
        return function_exists('mb_substr') ? mb_substr($value, 0, $length, 'UTF-8') : substr($value, 0, $length);
    }

    /** Accepts the same integer-ish JSON values as Cloudflare's Number(). */
    public static function integerValue(mixed $value): ?int
    {
        if (is_int($value)) {
            return $value;
        }
        if (is_float($value) && is_finite($value) && floor($value) === $value) {
            return (int) $value;
        }
        if (is_string($value) && preg_match('/^-?\d+$/', $value) === 1) {
            return (int) $value;
        }
        return null;
    }

    /** @return array<string, mixed>|null */
    private static function fixtureUser(string $roleKey): ?array
    {
        if ($roleKey === '') {
            return null;
        }
        $file = dirname(__DIR__, 2) . '/tests/fixtures/e2e-fixtures.json';
        if (!is_file($file)) {
            return null;
        }
        try {
            $fixtures = json_decode((string) file_get_contents($file), true, 64, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return null;
        }
        if (!is_array($fixtures)) {
            return null;
        }
        $users = $fixtures['users'] ?? null;
        $user = is_array($users) ? ($users[$roleKey] ?? null) : null;
        if (!is_array($user)) {
            return null;
        }

        return [
            'id' => self::stringValue($user['id'] ?? null),
            'email' => self::stringValue($user['email'] ?? null),
            'name' => self::stringValue($user['name'] ?? null),
            'role' => self::stringValue($user['role'] ?? null),
            'tenantId' => $roleKey === 'platform_admin' ? null : 'nile-flagship',
            'emailVerified' => true
        ];
    }
}
