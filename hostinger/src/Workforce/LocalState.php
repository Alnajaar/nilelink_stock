<?php
declare(strict_types=1);

namespace NileLink\Workforce;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Http\Request;
use NileLink\Security\Cookie;

/**
 * Local-only E2E fixture fallback. Used exclusively when insecure local auth is
 * enabled and no MySQL connection is configured, so PHP CLI-server requests in
 * the same browser suite share one deterministic workforce state.
 */
final class LocalState
{
    public static function active(): bool
    {
        return Config::devAuthBypassEnabled() && !Connection::isConfigured();
    }

    private static function rootPath(): string
    {
        return (string) realpath(__DIR__ . '/../..');
    }

    public static function statePath(): string
    {
        return self::rootPath() . '/.local-db/workforce-state.json';
    }

    public static function reset(): void
    {
        if (!self::active()) {
            return;
        }
        $path = self::statePath();
        if (is_file($path)) {
            @unlink($path);
        }
    }

    /** @return array<string, mixed> */
    public static function fixture(string $key): array
    {
        $path = self::rootPath() . '/tests/fixtures/e2e-fixtures.json';
        $decoded = self::readJsonFile($path);
        $value = $decoded[$key] ?? null;
        return is_array($value) ? $value : [];
    }

    /** @return array{id: string, email: string, name: string, role: string, tenantId: string|null, employeeId: string|null, emailVerified: bool}|null */
    public static function sessionUser(Request $request): ?array
    {
        if (!self::active()) {
            return null;
        }
        $cookies = Cookie::parse($request->header('cookie'));
        $roleKey = $cookies['nilelink_e2e_session'] ?? null;
        if (!is_string($roleKey) || $roleKey === '') {
            return null;
        }
        $users = self::fixture('users');
        $user = $users[$roleKey] ?? null;
        if (!is_array($user)) {
            return null;
        }
        $role = (string) ($user['role'] ?? '');
        $tenantId = $role === 'platform_admin' ? null : 'nile-flagship';

        $employeeRole = [
            'owner' => 'admin',
            'manager' => 'manager',
            'teamlead' => 'teamlead',
            'employee' => 'staff'
        ][$roleKey] ?? null;
        $employeeId = null;
        if ($employeeRole !== null) {
            foreach (self::fixture('employees') as $employee) {
                if (is_array($employee) && ($employee['role'] ?? null) === $employeeRole) {
                    $employeeId = (string) ($employee['id'] ?? '');
                    break;
                }
            }
        }

        return [
            'id' => (string) ($user['id'] ?? ''),
            'email' => (string) ($user['email'] ?? ''),
            'name' => (string) ($user['name'] ?? ''),
            'role' => $role,
            'tenantId' => $tenantId,
            'employeeId' => $employeeId,
            'emailVerified' => true
        ];
    }

    /** @return array<string, mixed>|null */
    public static function tenant(string $tenantId): ?array
    {
        $tenant = null;
        foreach (self::fixture('tenants') as $candidate) {
            if (is_array($candidate) && (string) ($candidate['id'] ?? '') === $tenantId) {
                $tenant = $candidate;
                break;
            }
        }
        if ($tenant === null) {
            return null;
        }
        $hasBusinessOverride = false;

        $base = self::rootPath() . '/.local-db';
        foreach (['tenants.json', 'tenant-overrides.json', 'state.json'] as $name) {
            $override = self::readJsonFile($base . '/' . $name);
            // Local tenant writes wrap the list as {"tenants": [...]}; state
            // snapshots do the same. Accept both that shape and a bare list.
            $candidates = is_array($override['tenants'] ?? null) ? $override['tenants'] : $override;
            if (!is_array($candidates)) {
                continue;
            }
            foreach ($candidates as $key => $candidate) {
                if (is_array($candidate) && (string) ($candidate['id'] ?? '') === $tenantId) {
                    if (array_key_exists('businessType', $candidate) || array_key_exists('business_type', $candidate)) {
                        $hasBusinessOverride = true;
                    }
                    $tenant = array_merge($tenant, $candidate);
                    break;
                }
                if (is_string($key) && $key === $tenantId && is_array($candidate)) {
                    if (array_key_exists('businessType', $candidate) || array_key_exists('business_type', $candidate)) {
                        $hasBusinessOverride = true;
                    }
                    $tenant = array_merge($tenant, $candidate);
                }
            }
        }

        // Fixture tenants are generic demo tenants: their businessType is UI-only
        // and must not gate the local E2E hours routes. Only a tenant override
        // supplied by the running local scenario can make the type explicit.
        $tenant['businessType'] = $hasBusinessOverride
            ? ($tenant['businessType'] ?? $tenant['business_type'] ?? null)
            : null;
        unset($tenant['business_type']);
        $tenant['timeZone'] = $tenant['timeZone'] ?? $tenant['timezone'] ?? 'UTC';
        $tenant['paidUntil'] = $tenant['paidUntil'] ?? $tenant['paid_until'] ?? null;
        $tenant['status'] = $tenant['status'] ?? 'ACTIVE';
        $tenant['planName'] = $tenant['planName'] ?? $tenant['plan'] ?? '';
        $tenant['planId'] = $tenant['planId'] ?? $tenant['plan_id'] ?? '';

        // Fixture entitlements are stored once, keyed by tenant. Merge them only
        // when the tenant/plan did not already supply a plan snapshot.
        if (!isset($tenant['entitlementsJson'])) {
            $entitlements = self::fixture('entitlements');
            if (($entitlements['tenantId'] ?? null) === $tenantId
                || ($tenant['planId'] ?? '') === ($entitlements['planId'] ?? '')) {
                $tenant['entitlementsJson'] = Support::encodeJson($entitlements['entitlements'] ?? []);
            }
        }
        $entitlements = Support::safeJson($tenant['entitlementsJson'] ?? null);
        $limits = is_array($entitlements['limits'] ?? null) ? $entitlements['limits'] : [];
        $tenant['maxEmployees'] = (int) ($limits['max_employees'] ?? 0);
        return $tenant;
    }

    /** @return array<string, mixed> */
    public static function read(): array
    {
        $state = self::readJsonFile(self::statePath());
        $defaults = self::defaults();
        foreach ($defaults as $key => $value) {
            if (!array_key_exists($key, $state) || !is_array($state[$key])) {
                $state[$key] = $value;
            }
        }
        return $state;
    }

    /**
     * Atomically mutate the persisted state under an exclusive file lock.
     *
     * @param callable(array<string, mixed>): mixed $mutator
     * @return mixed
     */
    public static function update(callable $mutator): mixed
    {
        $path = self::statePath();
        $directory = self::rootPath() . '/.local-db';
        if (!is_dir($directory)) {
            mkdir($directory, 0775, true);
        }
        $handle = fopen($path, 'c+');
        if ($handle === false) {
            throw new \RuntimeException('Unable to open local workforce state.');
        }
        if (!flock($handle, LOCK_EX)) {
            fclose($handle);
            throw new \RuntimeException('Unable to lock local workforce state.');
        }
        try {
            $contents = stream_get_contents($handle);
            $state = is_string($contents) && $contents !== ''
                ? json_decode($contents, true)
                : [];
            if (!is_array($state)) {
                $state = [];
            }
            $defaults = self::defaults();
            foreach ($defaults as $key => $value) {
                if (!array_key_exists($key, $state) || !is_array($state[$key])) {
                    $state[$key] = $value;
                }
            }

            $result = $mutator($state);

            rewind($handle);
            if (ftruncate($handle, 0) === false) {
                throw new \RuntimeException('Unable to truncate local workforce state.');
            }
            $encoded = Support::encodeJson($state);
            if (fwrite($handle, $encoded) === false) {
                throw new \RuntimeException('Unable to write local workforce state.');
            }
            fflush($handle);
            return $result;
        } finally {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }

    /** @return array<string, list<array<string, mixed>>> */
    private static function defaults(): array
    {
        $now = Support::now();
        $employees = [];
        foreach (self::fixture('employees') as $employee) {
            if (!is_array($employee)) {
                continue;
            }
            $employees[] = [
                'id' => (string) ($employee['id'] ?? ''),
                'tenantId' => 'nile-flagship',
                'branchId' => null,
                'userId' => (string) ($employee['id'] ?? ''),
                'name' => (string) ($employee['name'] ?? ''),
                'pinHash' => '',
                'pinSalt' => '',
                'pinLookupHash' => '',
                'role' => (string) ($employee['role'] ?? 'staff'),
                'payType' => (string) ($employee['payType'] ?? 'hourly'),
                'payRateMinor' => (int) ($employee['payRateMinor'] ?? 0),
                'payPeriod' => 'monthly',
                'currency' => (string) ($employee['currency'] ?? 'USD'),
                'active' => (int) (($employee['active'] ?? true) ? 1 : 0),
                'createdAt' => $now,
                'updatedAt' => $now,
                'permissionsJson' => '{}'
            ];
        }
        return [
            'employees' => $employees,
            'invites' => [],
            'verifications' => [],
            'schedules' => [],
            'swaps' => [],
            'reviews' => [],
            'entries' => [],
            'audit' => []
        ];
    }

    /** @return array<string, mixed> */
    private static function readJsonFile(string $path): array
    {
        if (!is_file($path)) {
            return [];
        }
        $contents = file_get_contents($path);
        if ($contents === false || $contents === '') {
            return [];
        }
        try {
            $decoded = json_decode($contents, true, 512, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }
}
