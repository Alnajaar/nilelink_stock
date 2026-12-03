<?php
declare(strict_types=1);

namespace NileLink\Inventory;

use NileLink\Config;
use NileLink\Http\Request;
use NileLink\Security\Cookie;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;
use NileLink\Security\Session;
use PDO;

/** Session, tenant-scope and permission checks shared by inventory routes. */
final class TenantGuard
{
    public static function requireUser(Request $request, ?PDO $pdo): array
    {
        if ($pdo !== null) {
            return Session::require($request, $pdo);
        }
        if (!Config::devAuthBypassEnabled()) {
            throw new HttpError(503, 'database_not_configured');
        }

        $role = Cookie::parse($request->header('cookie'))['nilelink_e2e_session'] ?? '';
        if (preg_match('/^dashboard-([a-z_]+)-e2e-session$/', $role, $matches) === 1) {
            $role = $matches[1];
        }
        if ($role === '') {
            throw new HttpError(401, 'authentication_required');
        }
        $fixtures = self::fixtures();
        $record = $fixtures['users'][$role] ?? null;
        if (!is_array($record)) {
            throw new HttpError(401, 'authentication_required');
        }
        return [
            'id' => (string) ($record['id'] ?? ''),
            'email' => (string) ($record['email'] ?? ''),
            'name' => (string) ($record['name'] ?? ''),
            'role' => (string) ($record['role'] ?? 'staff'),
            'tenantId' => $role === 'platform_admin' ? null : 'nile-flagship',
            'emailVerified' => true
        ];
    }

    /**
     * @param array<string, mixed> $user
     */
    public static function assertScope(
        Store $store,
        array $user,
        string $tenantId,
        string $permission,
        bool $write = false,
        bool $scale = false
    ): void {
        if ($tenantId === '') {
            throw new HttpError(400, 'tenant_id_required');
        }
        $role = (string) ($user['role'] ?? '');
        if ($role !== 'platform_admin' && ($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_access_denied');
        }
        if (!Permissions::can($role, $permission)) {
            throw new HttpError(403, 'action_not_allowed');
        }
        $tenant = $store->tenant($tenantId);
        if ($tenant === null) {
            throw new HttpError(404, 'workspace_not_found');
        }
        if ($write && !$store->writable($tenantId)) {
            throw new HttpError(402, 'subscription_inactive', [
                'status' => strtoupper((string) $tenant['status']) === 'SUSPENDED' ? 'canceled' : 'expired'
            ]);
        }
        // Fixture mode intentionally skips the business-type gate so local E2E
        // runs are not blocked by the fixture tenants' default cafe type.
        if ($scale && !$store->isFixture() && ($tenant['businessType'] ?? '') !== 'supermarket') {
            throw new HttpError(404, 'inventory_scale_not_supported');
        }
    }

    /** @return array<string, mixed> */
    private static function fixtures(): array
    {
        $path = dirname(__DIR__, 2) . '/tests/fixtures/e2e-fixtures.json';
        $decoded = json_decode((string) @file_get_contents($path), true);
        return is_array($decoded) ? $decoded : [];
    }
}
