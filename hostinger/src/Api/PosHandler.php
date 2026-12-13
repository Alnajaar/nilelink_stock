<?php
declare(strict_types=1);

namespace NileLink\Api;

use DateTimeImmutable;
use DateTimeZone;
use NileLink\Db\Connection;
use NileLink\Http\ApiResult;
use NileLink\Http\Request;
use NileLink\Pos\LocalState;
use NileLink\Pos\Store;
use NileLink\Pos\Support;
use NileLink\Security\Cookie;
use NileLink\Security\Hmac;
use NileLink\Security\HttpError;
use NileLink\Security\Password;
use NileLink\Security\SameOrigin;
use NileLink\Security\Session;
use Throwable;

/** Native PHP implementation of the Cloudflare POS HTTP contract. */
final class PosHandler
{
    private const PAYMENT_METHODS = ['cash', 'card', 'other', 'store_credit'];
    private const OVERRIDE_PERMISSIONS = Support::OVERRIDE_PERMISSIONS;
    private const DASHBOARD_TENANT_ROLES = ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'];
    private const HISTORY_MANAGER_ROLES = ['owner', 'admin', 'manager', 'platform_admin'];

    public static function handles(Request $request): bool
    {
        $path = $request->path;
        if (!str_starts_with($path, '/api/pos/')) {
            return false;
        }
        $method = strtoupper($request->method);
        if (
            preg_match('#^/api/pos/sales/[^/]+$#', $path) === 1 &&
            in_array($method, ['PUT', 'PATCH', 'DELETE'], true)
        ) {
            return false;
        }
        return true;
    }

    public static function handle(Request $request): ApiResult
    {
        $store = Store::create($request);
        $path = $request->path;
        $method = strtoupper($request->method);

        if ($path === '/api/pos/pin-session' && $method === 'POST') {
            return self::pinSession($request, $store);
        }
        if ($path === '/api/pos/catalog' && $method === 'GET') {
            return self::catalog($request, $store);
        }
        if ($path === '/api/pos/settings' && $method === 'GET') {
            return self::readSettings($request, $store);
        }
        if ($path === '/api/pos/settings' && $method === 'PUT') {
            return self::updateSettings($request, $store);
        }
        if ($path === '/api/pos/dashboard' && $method === 'GET') {
            return self::dashboard($request, $store);
        }
        if ($path === '/api/pos/registers' && $method === 'GET') {
            return self::listRegisters($request, $store);
        }
        if ($path === '/api/pos/manager-override' && $method === 'POST') {
            return self::managerOverride($request, $store);
        }
        if ($path === '/api/pos/registers' && $method === 'POST') {
            return self::createRegister($request, $store);
        }
        if ($path === '/api/pos/sales' && $method === 'POST') {
            return self::postSale($request, $store);
        }
        if ($path === '/api/pos/sales/history' && $method === 'GET') {
            return self::history($request, $store);
        }
        if ($path === '/api/pos/sales/history/options' && $method === 'GET') {
            return self::historyOptions($request, $store);
        }
        if ($path === '/api/pos/sales/history/export' && $method === 'GET') {
            return self::historyExport($request, $store);
        }
        if ($path === '/api/pos/sales/history/detail' && $method === 'GET') {
            return self::historyDetail($request, $store);
        }
        if ($path === '/api/pos/sales/history/reprint' && $method === 'POST') {
            return self::historyReprint($request, $store);
        }
        if (preg_match('#^/api/pos/sales/([0-9a-f-]{36})$#i', $path, $match) === 1 && $method === 'GET') {
            return self::readSale($request, $store, $match[1]);
        }
        if ($path === '/api/pos/refunds' && $method === 'POST') {
            return self::postRefund($request, $store);
        }
        if ($path === '/api/pos/cash-movements' && $method === 'POST') {
            return self::cashMovement($request, $store);
        }
        if (preg_match('#^/api/pos/registers/([^/]+)/open$#', $path, $match) === 1 && $method === 'POST') {
            return self::openRegister($request, $store, rawurldecode($match[1]));
        }
        if (
            preg_match('#^/api/pos/register-sessions/([^/]+)/summary$#', $path, $match) === 1 &&
            $method === 'GET'
        ) {
            return self::registerSummary($request, $store, rawurldecode($match[1]));
        }
        if (
            preg_match('#^/api/pos/register-sessions/([^/]+)/close$#', $path, $match) === 1 &&
            $method === 'POST'
        ) {
            return self::closeRegister($request, $store, rawurldecode($match[1]));
        }
        throw new HttpError(404, 'pos_route_not_found');
    }

    /** @return array<string, mixed> */
    private static function body(Request $request, int $maximum): array
    {
        if (strlen($request->rawBody) > $maximum) {
            throw new HttpError(413, 'body_too_large');
        }
        if ($request->rawBody === '') {
            return [];
        }
        $decoded = json_decode($request->rawBody, true);
        if (!is_array($decoded)) {
            throw new HttpError(400, 'invalid_json');
        }
        return $decoded;
    }

    private static function query(Request $request, string $key, string $code = '', int $min = 0, int $max = 4096): string
    {
        $value = $request->query[$key] ?? '';
        if ($code === '') {
            return $value;
        }
        return Support::text($value, $min, $max, $code);
    }

    private static function ok(array $payload = [], int $status = 200, array $headers = []): ApiResult
    {
        return ApiResult::ok($payload, $status, $headers);
    }

    /** @return array<string, mixed> */
    private static function first(Store $store, string $table, array $criteria, array $options = []): array
    {
        $rows = $store->select($table, $criteria, $options);
        return $rows[0] ?? [];
    }

    private static function randomToken(int $bytes = 16): string
    {
        return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
    }

    /** @return array<string, mixed> */
    private static function requirePosUser(Request $request, Store $store): array
    {
        $authorization = $request->header('authorization') ?? '';
        if (!str_starts_with($authorization, 'Bearer ')) {
            throw Support::error(401, 'pos_session_required');
        }
        $token = trim(substr($authorization, 7));
        if ($token === '' || strlen($token) > 2048) {
            throw Support::error(401, 'pos_session_required');
        }
        $claims = Support::readSession($token);
        $user = self::first($store, 'users', [
            'id' => $claims['sub'], 'tenantId' => $claims['tenantId'], 'active' => 1
        ]);
        $employee = self::first($store, 'employees', [
            'userId' => $claims['sub'], 'tenantId' => $claims['tenantId'], 'active' => 1
        ]);
        if (($user['id'] ?? null) !== $claims['sub'] || ($employee['id'] ?? null) === null) {
            throw Support::error(401, 'pos_session_invalid');
        }
        return [
            'id' => (string) $user['id'],
            'email' => (string) ($user['email'] ?? ''),
            'name' => (string) ($user['name'] ?? ''),
            'role' => (string) ($user['role'] ?? ''),
            'tenantId' => (string) $user['tenantId'],
            'branchId' => $claims['branchId'],
            'employeeId' => (string) $employee['id'],
            'employeeBranchId' => isset($employee['branchId']) && $employee['branchId'] !== null
                ? (string) $employee['branchId'] : null
        ];
    }

    private static function requireBranch(Store $store, array $user, string $tenantId, string $branchId): void
    {
        if (
            $tenantId === '' || $branchId === '' ||
            ($user['tenantId'] ?? null) !== $tenantId || ($user['branchId'] ?? null) !== $branchId
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        $branch = self::first($store, 'branches', ['id' => $branchId, 'tenantId' => $tenantId]);
        $tenant = self::first($store, 'tenants', ['id' => $tenantId]);
        $paidUntil = $tenant['paidUntil'] ?? null;
        $active = (int) ($branch['active'] ?? 0) === 1;
        $status = (string) ($tenant['status'] ?? '');
        $currentDay = gmdate('Y-m-d');
        if (
            !$active || !in_array($status, ['ACTIVE', 'TRIAL'], true) ||
            ($paidUntil !== null && (string) $paidUntil !== '' && (string) $paidUntil < $currentDay)
        ) {
            throw Support::error(404, 'pos_branch_not_found');
        }
        $employeeBranch = $user['employeeBranchId'] ?? null;
        if (Support::isBranchScoped($user) && ($employeeBranch ?? $tenantId) !== $branchId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if (
            $employeeBranch !== null && $employeeBranch !== $branchId &&
            !in_array((string) ($user['role'] ?? ''), ['owner', 'admin'], true)
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
    }

    private static function activeShift(Store $store, array $user, string $branchId): ?string
    {
        $tenantId = (string) ($user['tenantId'] ?? '');
        $settings = self::settingsRow($store, $tenantId);
        $shift = self::first($store, 'timeEntries', [
            'tenantId' => $tenantId,
            'employeeId' => (string) ($user['employeeId'] ?? ''),
            'clockOut' => null,
            'branchId' => [null, $branchId]
        ], ['order' => [['clockIn', 'DESC']], 'limit' => 1]);
        $id = isset($shift['id']) && (string) $shift['id'] !== '' ? (string) $shift['id'] : null;
        if (!empty($settings['requireActiveShift']) && $id === null) {
            throw Support::error(403, 'pos_active_shift_required');
        }
        return $id;
    }

    /** @return array<string, mixed> */
    private static function requireOpenRegister(
        Store $store,
        array $user,
        string $tenantId,
        string $branchId,
        string $sessionId
    ): array {
        self::requireBranch($store, $user, $tenantId, $branchId);
        $session = self::first($store, 'sessions', [
            'id' => $sessionId, 'tenantId' => $tenantId, 'branchId' => $branchId, 'closedAt' => null
        ], ['limit' => 1]);
        if (($session['id'] ?? null) === null) {
            throw Support::error(409, 'pos_register_session_not_open');
        }
        self::activeShift($store, $user, $branchId);
        return $session;
    }

    /** @return array<string, mixed> */
    private static function settingsRow(Store $store, string $tenantId): array
    {
        $row = self::first($store, 'settings', ['tenantId' => $tenantId], ['limit' => 1]);
        return $row === [] ? Support::defaultSettings() : $row;
    }

    /** @return array<string, mixed>|null */
    private static function userById(Store $store, string $tenantId, string $userId): ?array
    {
        $row = self::first($store, 'users', [
            'id' => $userId, 'tenantId' => $tenantId, 'active' => 1
        ], ['limit' => 1]);
        return ($row['id'] ?? null) === null ? null : $row;
    }

    /** @return array<string, mixed> */
    private static function pinEmployee(
        Request $request,
        Store $store,
        string $tenantId,
        string $branchId,
        mixed $pin,
        array $allowedRoles
    ): array {
        if (!is_string($pin) || preg_match('/^\d{6,8}$/', $pin) !== 1) {
            throw Support::error(401, 'pos_pin_invalid');
        }
        $lookup = Hmac::sha256(Support::pinPepper(), $tenantId . ':' . $pin);
        $employee = self::first($store, 'employees', [
            'tenantId' => $tenantId, 'pinLookupHash' => $lookup, 'active' => 1
        ], ['limit' => 1]);
        $lockedUntil = $employee['lockedUntil'] ?? null;
        if (is_string($lockedUntil) && $lockedUntil !== '' && $lockedUntil > gmdate('Y-m-d\TH:i:s\Z')) {
            throw Support::error(429, 'pin_locked');
        }
        $salt = ($employee['pinSalt'] ?? null) !== null ? (string) $employee['pinSalt'] : 'pos-invalid-pin-salt';
        $candidate = Password::hash($pin, $salt)['hash'];
        $user = ($employee['userId'] ?? null) !== null
            ? self::userById($store, $tenantId, (string) $employee['userId']) : null;
        $hashMatches = ($employee['pinHash'] ?? null) !== null
            && Hmac::equals($candidate, (string) $employee['pinHash']);
        if (
            $employee === [] || $user === null || !$hashMatches ||
            !in_array((string) ($user['role'] ?? ''), $allowedRoles, true)
        ) {
            if ($employee !== [] && !$hashMatches && ($employee['id'] ?? null) !== null) {
                $attempts = (int) ($employee['failedAttempts'] ?? 0) + 1;
                $locked = $attempts >= 5
                    ? gmdate('Y-m-d\TH:i:s\Z', time() + 900)
                    : null;
                $store->update('employees', ['id' => (string) $employee['id']], [
                    'failedAttempts' => $attempts, 'lockedUntil' => $locked
                ]);
            }
            throw Support::error(401, 'pos_pin_invalid');
        }
        $employeeBranch = $employee['branchId'] ?? null;
        $employeeBranch = $employeeBranch === null || $employeeBranch === '' ? null : (string) $employeeBranch;
        $role = (string) $user['role'];
        if (Support::isBranchScoped($user) && ($employeeBranch ?? $tenantId) !== $branchId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if (
            $employeeBranch !== null && $employeeBranch !== $branchId &&
            !in_array($role, ['owner', 'admin'], true)
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        return [
            'id' => (string) $user['id'],
            'employeeId' => (string) $employee['id'],
            'name' => (string) ($user['name'] ?? ''),
            'role' => $role,
            'tenantId' => $tenantId,
            'branchId' => $branchId,
            'employeeBranchId' => $employeeBranch
        ];
    }

    private static function rateSubject(Request $request, string $prefix, string $tenantId, string $branchId): string
    {
        return $prefix . ':' . Support::ip() . ':' . $tenantId . ':' . $branchId;
    }

    private static function pinSession(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $body = self::body($request, 4096);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $branch = self::first($store, 'branches', [
            'id' => $branchId, 'tenantId' => $tenantId, 'active' => 1
        ], ['limit' => 1]);
        if (($branch['id'] ?? null) === null) {
            throw Support::error(404, 'pos_branch_not_found');
        }
        $subject = self::rateSubject($request, 'pos-pin', $tenantId, $branchId);
        $store->rateHit('pos_pin', $subject, 8, 900, 'rate_limited');
        $employee = self::pinEmployee($request, $store, $tenantId, $branchId, $body['pin'] ?? null, [
            'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'
        ]);
        $store->rateClear('pos_pin', $subject);
        $exp = time() + Support::SESSION_TTL_SECONDS;
        $token = Support::sign([
            'sub' => $employee['id'], 'tenantId' => $tenantId, 'branchId' => $branchId, 'exp' => $exp
        ]);
        return self::ok([
            'success' => true,
            'token' => $token,
            'expiresAt' => gmdate('Y-m-d\TH:i:s\Z', $exp),
            'user' => [
                'id' => $employee['id'], 'name' => $employee['name'],
                'role' => $employee['role'], 'branchId' => $branchId
            ]
        ], 201);
    }

    private static function managerOverride(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        $body = self::body($request, 4096);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $registerSessionId = Support::text(
            $body['registerSessionId'] ?? null, 8, 64, 'pos_register_session_required'
        );
        self::requireOpenRegister($store, $user, $tenantId, $branchId, $registerSessionId);
        $permission = (string) ($body['permission'] ?? '');
        if (!in_array($permission, self::OVERRIDE_PERMISSIONS, true)) {
            throw Support::error(400, 'pos_override_permission_invalid');
        }
        $reason = Support::text($body['reason'] ?? null, 3, 240, 'pos_override_reason_required');
        $subject = self::rateSubject($request, 'pos-manager-pin', $tenantId, $branchId);
        $store->rateHit('pos_manager_pin', $subject, 8, 900, 'rate_limited');
        $approver = self::pinEmployee($request, $store, $tenantId, $branchId, $body['pin'] ?? null, [
            'owner', 'admin', 'manager'
        ]);
        if (!Support::can($approver, $permission)) {
            throw Support::error(403, 'pos_override_not_authorized');
        }
        $store->rateClear('pos_manager_pin', $subject);
        $now = time();
        $nonce = self::randomToken();
        $expiresAt = gmdate('Y-m-d\TH:i:s\Z', $now + Support::OVERRIDE_TTL_SECONDS);
        $createdAt = Support::now();
        $store->insert('overrides', [
            'nonce' => $nonce, 'tenantId' => $tenantId, 'branchId' => $branchId,
            'actorId' => $user['id'], 'approverId' => $approver['id'], 'permission' => $permission,
            'reason' => $reason, 'expiresAt' => $expiresAt, 'consumedAt' => null,
            'createdAt' => $createdAt
        ]);
        $token = Support::sign([
            'sub' => $approver['id'], 'actorId' => $user['id'], 'tenantId' => $tenantId,
            'branchId' => $branchId, 'permission' => $permission, 'reason' => $reason,
            'exp' => $now + Support::OVERRIDE_TTL_SECONDS, 'nonce' => $nonce
        ]);
        return self::ok([
            'success' => true, 'overrideToken' => $token,
            'expiresInSeconds' => Support::OVERRIDE_TTL_SECONDS,
            'approver' => ['id' => $approver['id'], 'name' => $approver['name']]
        ], 201);
    }

    /** @return array{approverId:string,nonce:string} */
    private static function verifyOverride(
        Request $request,
        Store $store,
        array $user,
        string $tenantId,
        string $branchId,
        string $permission,
        string $reason
    ): array {
        $token = $request->header('x-pos-manager-override') ?? '';
        $parts = explode('.', $token);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            throw Support::error(403, 'pos_manager_approval_required');
        }
        if (!Hmac::equals($parts[1], Hmac::sha256(Support::sessionSecret(), $parts[0]))) {
            throw Support::error(403, 'pos_manager_approval_required');
        }
        $claims = json_decode(Support::base64UrlDecode($parts[0]), true);
        if (!is_array($claims)) {
            throw Support::error(403, 'pos_manager_approval_invalid');
        }
        if (
            ($claims['actorId'] ?? null) !== ($user['id'] ?? null) ||
            ($claims['tenantId'] ?? null) !== $tenantId ||
            ($claims['branchId'] ?? null) !== $branchId ||
            ($claims['permission'] ?? null) !== $permission ||
            ($claims['reason'] ?? null) !== $reason ||
            !is_int($claims['exp'] ?? null) || $claims['exp'] <= time() ||
            !is_string($claims['sub'] ?? null) || $claims['sub'] === '' ||
            !is_string($claims['nonce'] ?? null) || $claims['nonce'] === ''
        ) {
            throw Support::error(403, 'pos_manager_approval_invalid');
        }
        $override = self::first($store, 'overrides', [
            'nonce' => (string) $claims['nonce'], 'tenantId' => $tenantId,
            'branchId' => $branchId, 'actorId' => $user['id'],
            'permission' => $permission, 'reason' => $reason, 'consumedAt' => null
        ], ['limit' => 1]);
        if (
            ($override['approverId'] ?? null) !== $claims['sub'] ||
            !is_string($override['expiresAt'] ?? null) ||
            (string) $override['expiresAt'] <= gmdate('Y-m-d\TH:i:s\Z')
        ) {
            throw Support::error(403, 'pos_manager_approval_invalid');
        }
        $approver = self::userById($store, $tenantId, (string) $claims['sub']);
        if ($approver === null || !Support::can($approver, $permission)) {
            throw Support::error(403, 'pos_manager_approval_invalid');
        }
        return ['approverId' => (string) $claims['sub'], 'nonce' => (string) $claims['nonce']];
    }

    private static function consumeOverride(Store $store, string $nonce): void
    {
        $updated = $store->update('overrides', [
            'nonce' => $nonce, 'consumedAt' => null
        ], ['consumedAt' => Support::now()]);
        if ($updated < 1) {
            throw Support::error(403, 'pos_manager_approval_invalid');
        }
    }

    private static function intQuery(
        Request $request,
        string $key,
        int $default,
        int $min,
        int $max,
        string $code
    ): int {
        $raw = $request->query[$key] ?? null;
        if ($raw === null || $raw === '') {
            return $default;
        }
        if (preg_match('/^-?\d+$/', $raw) !== 1) {
            throw Support::error(400, $code);
        }
        $value = (int) $raw;
        if ($value < $min || $value > $max) {
            throw Support::error(400, $code);
        }
        return $value;
    }

    private static function boolQuery(Request $request, string $key): bool
    {
        $value = $request->query[$key] ?? '';
        return $value === '1' || $value === 'true';
    }

    private static function dateQuery(Request $request, string $key, string $default): string
    {
        $value = $request->query[$key] ?? null;
        if ($value === null || $value === '') {
            return $default;
        }
        if (!Support::validDate($value)) {
            throw Support::error(400, 'pos_dashboard_date_invalid');
        }
        return $value;
    }

    /** @return array<string, mixed> */
    private static function sessionUser(Request $request, Store $store): array
    {
        $cookies = Cookie::parse($request->header('cookie'));
        $token = $cookies['nl_session'] ?? ($cookies['nilelink_e2e_session'] ?? '');
        $roleKey = '';
        if (preg_match('/^dashboard-([a-z_]+)-e2e-session$/', $token, $match) === 1) {
            $roleKey = $match[1];
        } elseif ($token !== '' && !str_starts_with($token, 'v2.')) {
            $roleKey = $token;
        }
        if ($roleKey !== '') {
            $aliases = [
                'admin' => 'owner', 'employee' => 'cashier', 'staff' => 'cashier',
                'platform' => 'platform_admin', 'other' => 'cafe'
            ];
            $lookupKey = $aliases[$roleKey] ?? $roleKey;
            $userId = '';
            if (LocalState::active()) {
                $map = LocalState::load()['userByRole'] ?? [];
                if (is_array($map) && isset($map[$lookupKey])) {
                    $userId = (string) $map[$lookupKey];
                }
            }
            if ($userId === '') {
                $fixtures = LocalState::fixture('users');
                $record = is_array($fixtures[$lookupKey] ?? null) ? $fixtures[$lookupKey] : [];
                $userId = (string) ($record['id'] ?? '');
            }
            $row = $userId === ''
                ? []
                : self::first($store, 'users', ['id' => $userId], ['limit' => 1]);
            if ($row === []) {
                $fixtures = LocalState::fixture('users');
                $record = is_array($fixtures[$lookupKey] ?? null) ? $fixtures[$lookupKey] : [];
                if ($record !== []) {
                    $role = (string) ($record['role'] ?? $roleKey);
                    return [
                        'id' => (string) ($record['id'] ?? ''),
                        'email' => (string) ($record['email'] ?? ''),
                        'name' => (string) ($record['name'] ?? ''),
                        'role' => $role,
                        'tenantId' => $role === 'platform_admin' ? null : 'nile-flagship',
                        'employeeId' => null
                    ];
                }
                throw Support::error(401, 'authentication_required');
            }
            $role = (string) ($row['role'] ?? $roleKey);
            return [
                'id' => (string) $row['id'],
                'email' => (string) ($row['email'] ?? ''),
                'name' => (string) ($row['name'] ?? ''),
                'role' => $role,
                'tenantId' => $role === 'platform_admin' || !isset($row['tenantId'])
                    ? null : (string) $row['tenantId'],
                'employeeId' => isset($row['employeeId']) && $row['employeeId'] !== null
                    ? (string) $row['employeeId'] : null
            ];
        }
        if (Connection::isConfigured()) {
            $user = Session::user($request, Connection::connect());
            if ($user === null) {
                throw Support::error(401, 'authentication_required');
            }
            return $user;
        }
        throw Support::error(401, 'authentication_required');
    }

    /**
     * Shared actor resolution for the dashboard and sales-history routes.
     *
     * @return array<string,mixed>
     */
    private static function actor(Request $request, Store $store): array
    {
        $usedPosToken = str_starts_with((string) $request->header('authorization'), 'Bearer ');
        if ($usedPosToken) {
            $user = self::requirePosUser($request, $store);
            Support::assertPermission($user, 'pos.sale');
            if (($user['tenantId'] ?? '') === '') {
                throw Support::error(403, 'pos_action_not_allowed');
            }
            $tenantId = $request->query['tenantId'] ?? (string) $user['tenantId'];
            $branchId = $request->query['branchId'] ?? (string) $user['branchId'];
            return [
                'id' => $user['id'], 'employeeId' => $user['employeeId'],
                'role' => $user['role'], 'tenantId' => $user['tenantId'],
                'branchId' => $user['branchId'],
                'employeeBranchId' => $user['employeeBranchId'],
                'tenant' => $tenantId, 'branch' => $branchId, 'usedPosToken' => true
            ];
        }
        $user = self::sessionUser($request, $store);
        $tenantId = Support::text($request->query['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($request->query['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $role = (string) ($user['role'] ?? '');
        if ($role !== 'platform_admin' && ($user['tenantId'] ?? null) !== $tenantId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if ($role !== 'platform_admin' && !in_array($role, self::DASHBOARD_TENANT_ROLES, true)) {
            throw Support::error(403, 'pos_action_not_allowed');
        }
        $employee = self::first($store, 'employees', [
            'userId' => $user['id'], 'tenantId' => $tenantId, 'active' => 1
        ], ['limit' => 1]);
        $employeeId = isset($employee['id']) ? (string) $employee['id'] : null;
        $employeeBranchId = isset($employee['branchId']) && $employee['branchId'] !== null
            ? (string) $employee['branchId'] : null;
        if (
            in_array($role, ['manager', 'teamlead', 'cashier', 'staff'], true) &&
            ($employee === [] || $employeeBranchId !== $branchId)
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        return [
            'id' => (string) $user['id'], 'employeeId' => $employeeId,
            'role' => $role,
            'tenantId' => $role === 'platform_admin' ? null : (string) $user['tenantId'],
            'branchId' => $branchId, 'employeeBranchId' => $employeeBranchId,
            'tenant' => $tenantId, 'branch' => $branchId, 'usedPosToken' => false
        ];
    }

    /** @param array<string,mixed> $actor */
    private static function scope(Store $store, array $actor, string $unsupportedCode): string
    {
        $tenantId = (string) $actor['tenant'];
        $branchId = (string) $actor['branch'];
        $role = (string) $actor['role'];
        if ($tenantId === '' || $branchId === '') {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if ($role !== 'platform_admin' && ($actor['tenantId'] ?? null) !== $tenantId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if (!empty($actor['usedPosToken'])) {
            if (($actor['branchId'] ?? null) !== $branchId) {
                throw Support::error(403, 'pos_branch_forbidden');
            }
            $employeeBranch = $actor['employeeBranchId'] ?? null;
            if (
                $employeeBranch !== null && $employeeBranch !== $branchId &&
                !in_array($role, ['owner', 'admin'], true)
            ) {
                throw Support::error(403, 'pos_branch_forbidden');
            }
        } elseif (
            ($actor['employeeBranchId'] ?? null) !== null &&
            $actor['employeeBranchId'] !== $branchId
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        $branch = self::first($store, 'branches', [
            'id' => $branchId, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        $tenant = self::first($store, 'tenants', ['id' => $tenantId], ['limit' => 1]);
        $paidUntil = $tenant['paidUntil'] ?? null;
        if (
            $branch === [] || (int) ($branch['active'] ?? 0) !== 1 ||
            !in_array((string) ($tenant['status'] ?? ''), ['ACTIVE', 'TRIAL'], true) ||
            ($paidUntil !== null && (string) $paidUntil !== '' && (string) $paidUntil < gmdate('Y-m-d'))
        ) {
            throw Support::error(404, 'pos_branch_not_found');
        }
        if ((string) ($tenant['businessType'] ?? '') !== 'supermarket') {
            throw Support::error(403, $unsupportedCode);
        }
        $timeZone = (string) ($tenant['timeZone'] ?? 'UTC');
        return $timeZone !== '' ? $timeZone : 'UTC';
    }

    private static function catalog(Request $request, Store $store): ApiResult
    {
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.sale');
        $tenantId = Support::text($request->query['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($request->query['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $sessionId = Support::text(
            $request->query['registerSessionId'] ?? null, 8, 64, 'pos_register_session_required'
        );
        self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $mayViewCost = Support::can($user, 'pos.cost.view');
        $categoryMeta = [];
        foreach ($store->select('categories', ['tenantId' => $tenantId], [
            'order' => [['sortOrder', 'ASC'], ['name', 'ASC']], 'limit' => 1000
        ]) as $category) {
            $name = strtolower(trim((string) ($category['name'] ?? '')));
            if ($name === '') {
                continue;
            }
            $meta = [];
            $color = strtoupper(trim((string) ($category['color'] ?? '')));
            if (preg_match('/^#[0-9A-F]{6}$/', $color) === 1) {
                $meta['color'] = $color;
            }
            $image = Support::safeImageUrl($category['imageUrl'] ?? null);
            if ($image !== null) {
                $meta['imageUrl'] = $image;
            }
            if ($meta !== []) {
                $categoryMeta[$name] = $meta;
            }
        }
        $items = [];
        foreach ($store->select('inventory', ['tenantId' => $tenantId], [
            'order' => [['name', 'ASC']], 'limit' => 50000
        ]) as $row) {
            $data = Support::productData($row);
            if (($data['archived'] ?? false) === true) {
                continue;
            }
            $item = [
                'id' => (string) ($row['id'] ?? ''),
                'name' => (string) ($row['name'] ?? ''),
                'category' => $data['category'] ?? null,
                'unit' => $data['unit'] ?? null,
                'currentStock' => (int) ($row['currentStockMilli'] ?? 0) / 1000,
                'sku' => $data['sku'] ?? null,
                'barcode' => $data['barcode'] ?? null,
                'barcodes' => $data['barcodes'] ?? null,
                'sellPriceMinor' => is_int($data['sellPriceMinor'] ?? null) ? $data['sellPriceMinor'] : null,
                'taxRateBps' => is_int($data['taxRateBps'] ?? null) ? (int) $data['taxRateBps'] : 0,
                'taxInclusive' => ($data['taxInclusive'] ?? false) === true
            ];
            foreach (['nameEn', 'nameAr', 'brand'] as $key) {
                if (isset($data[$key]) && is_string($data[$key])) {
                    $item[$key] = $data[$key];
                }
            }
            $image = Support::safeImageUrl($data['imageUrl'] ?? null);
            if ($image !== null) {
                $item['imageUrl'] = $image;
            }
            if ($mayViewCost) {
                $item['costMinor'] = is_int($data['costMinor'] ?? null) ? $data['costMinor'] : null;
            }
            $categoryKey = strtolower(trim((string) ($data['category'] ?? '')));
            if ($categoryKey !== '' && isset($categoryMeta[$categoryKey])) {
                if (isset($categoryMeta[$categoryKey]['color'])) {
                    $item['categoryColor'] = $categoryMeta[$categoryKey]['color'];
                }
                if (isset($categoryMeta[$categoryKey]['imageUrl'])) {
                    $item['categoryImageUrl'] = $categoryMeta[$categoryKey]['imageUrl'];
                }
            }
            $items[] = $item;
        }
        return self::ok(['success' => true, 'items' => $items], 200, [
            'Cache-Control' => 'public, max-age=30'
        ]);
    }

    private static function readSettings(Request $request, Store $store): ApiResult
    {
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.sale');
        $tenantId = Support::text($request->query['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($request->query['branchId'] ?? null, 8, 64, 'pos_branch_required');
        self::requireBranch($store, $user, $tenantId, $branchId);
        $row = self::settingsRow($store, $tenantId);
        $settings = Support::settingsView($row);
        $settings['lastChange'] = Support::jsonArray($row['lastChangeJson'] ?? null);
        if (!is_array($settings['lastChange'])) {
            $settings['lastChange'] = null;
        } elseif (
            !isset($settings['lastChange']['at'], $settings['lastChange']['byId'], $settings['lastChange']['by'])
        ) {
            $settings['lastChange'] = null;
        } else {
            $settings['lastChange'] = [
                'at' => (string) $settings['lastChange']['at'],
                'byId' => (string) $settings['lastChange']['byId'],
                'by' => (string) $settings['lastChange']['by']
            ];
        }
        return self::ok(['success' => true, 'settings' => $settings]);
    }

    private static function updateSettings(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        if (!in_array((string) ($user['role'] ?? ''), ['owner', 'admin'], true)) {
            throw Support::error(403, 'pos_settings_forbidden');
        }
        $body = self::body($request, 8192);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        self::requireBranch($store, $user, $tenantId, $branchId);
        $current = Support::settingsView(self::settingsRow($store, $tenantId));
        $maxDiscountBps = array_key_exists('maxDiscountBps', $body)
            ? Support::nonNegativeInt($body['maxDiscountBps'], 'pos_settings_discount_invalid')
            : (int) $current['maxDiscountBps'];
        if ($maxDiscountBps > 10_000) {
            throw Support::error(400, 'pos_settings_discount_invalid');
        }
        $refundManagerLimitMinor = array_key_exists('refundManagerLimitMinor', $body)
            ? Support::nonNegativeInt($body['refundManagerLimitMinor'], 'pos_settings_refund_limit_invalid')
            : (int) $current['refundManagerLimitMinor'];
        $taxOnDiscountedBase = array_key_exists('taxOnDiscountedBase', $body)
            ? $body['taxOnDiscountedBase'] === true : (bool) $current['taxOnDiscountedBase'];
        $allowNegativeStock = array_key_exists('allowNegativeStock', $body)
            ? $body['allowNegativeStock'] === true : (bool) $current['allowNegativeStock'];
        $receiptPaper = array_key_exists('receiptPaper', $body)
            ? (string) $body['receiptPaper'] : (string) $current['receiptPaper'];
        if (!in_array($receiptPaper, ['58mm', '80mm', 'a4'], true)) {
            throw Support::error(400, 'pos_settings_paper_invalid');
        }
        $receiptFooter = array_key_exists('receiptFooter', $body)
            ? trim(substr((string) $body['receiptFooter'], 0, 240)) : (string) $current['receiptFooter'];
        $taxNumber = array_key_exists('taxNumber', $body)
            ? trim(substr((string) $body['taxNumber'], 0, 40)) : (string) $current['taxNumber'];
        if ($taxNumber !== '' && preg_match('/^[0-9A-Za-z-]{3,40}$/', $taxNumber) !== 1) {
            throw Support::error(400, 'pos_settings_tax_number_invalid');
        }
        $after = [
            'maxDiscountBps' => $maxDiscountBps,
            'refundManagerLimitMinor' => $refundManagerLimitMinor,
            'taxOnDiscountedBase' => $taxOnDiscountedBase,
            'allowNegativeStock' => $allowNegativeStock,
            'receiptPaper' => $receiptPaper,
            'receiptFooter' => $receiptFooter,
            'taxNumber' => $taxNumber
        ];
        $at = Support::now();
        $change = ['at' => $at, 'byId' => $user['id'], 'by' => (string) $user['name']];
        $store->upsert('settings', [
            'tenantId' => $tenantId,
            'requireActiveShift' => (bool) (self::settingsRow($store, $tenantId)['requireActiveShift'] ?? false),
            'allowNegativeStock' => $allowNegativeStock,
            'refundManagerLimitMinor' => $refundManagerLimitMinor,
            'maxDiscountBps' => $maxDiscountBps,
            'taxOnDiscountedBase' => $taxOnDiscountedBase,
            'receiptPaper' => $receiptPaper,
            'receiptFooter' => $receiptFooter,
            'taxNumber' => $taxNumber,
            'lastChangeJson' => Support::jsonEncode(array_merge($change, ['before' => $current, 'after' => $after]))
        ]);
        return self::ok([
            'success' => true,
            'settings' => array_merge($after, ['lastChange' => $change])
        ]);
    }

    private static function listRegisters(Request $request, Store $store): ApiResult
    {
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.sale');
        $tenantId = Support::text($request->query['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($request->query['branchId'] ?? null, 8, 64, 'pos_branch_required');
        self::requireBranch($store, $user, $tenantId, $branchId);
        $sessions = $store->select('sessions', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'closedAt' => null
        ]);
        $openByRegister = [];
        foreach ($sessions as $session) {
            $openByRegister[(string) ($session['registerId'] ?? '')] = $session;
        }
        $mayManageCash = Support::can($user, 'pos.cash.manage');
        $registers = [];
        $rows = $store->select('registers', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'active' => 1
        ], ['order' => [['name', 'ASC']]]);
        foreach ($rows as $row) {
            $session = $openByRegister[(string) ($row['id'] ?? '')] ?? null;
            $view = [
                'id' => (string) ($row['id'] ?? ''),
                'name' => (string) ($row['name'] ?? ''),
                'open' => $session !== null,
                'registerSessionId' => $session !== null ? (string) ($session['id'] ?? '') : null
            ];
            if ($mayManageCash) {
                $view['openingFloatMinor'] = $session !== null ? (int) ($session['openingFloatMinor'] ?? 0) : 0;
                $view['openedAt'] = $session !== null ? ($session['openedAt'] ?? null) : null;
            }
            $registers[] = $view;
        }
        return self::ok(['success' => true, 'registers' => $registers]);
    }

    private static function createRegister(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.register.manage');
        $body = self::body($request, 4096);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $name = Support::text($body['name'] ?? null, 1, 80, 'pos_register_name_required');
        self::requireBranch($store, $user, $tenantId, $branchId);
        $access = (new \NileLink\Workforce\Store(
            Connection::isConfigured() ? Connection::connect() : null
        ))->accessContext($tenantId);
        $maxTerminals = (int) ($access['entitlements']['limits']['max_terminals'] ?? 0);
        if ($maxTerminals > 0) {
            $used = count($store->select('registers', ['tenantId' => $tenantId], ['limit' => 5000]));
            if ($used + 1 > $maxTerminals) {
                throw new HttpError(409, 'limit_exceeded', [
                    'resource' => 'max_terminals',
                    'limit' => $maxTerminals,
                    'plan' => (string) ($access['planName'] ?? '')
                ]);
            }
        }
        $registerId = Support::uuid();
        $store->insert('registers', [
            'id' => $registerId, 'tenantId' => $tenantId, 'branchId' => $branchId,
            'name' => $name, 'active' => 1, 'createdBy' => $user['id'], 'createdAt' => Support::now()
        ]);
        return self::ok([
            'success' => true,
            'register' => [
                'id' => $registerId, 'tenantId' => $tenantId, 'branchId' => $branchId,
                'name' => $name, 'active' => true
            ]
        ], 201);
    }

    private static function openRegister(Request $request, Store $store, string $registerId): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.register.manage');
        $body = self::body($request, 4096);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $float = Support::nonNegativeInt($body['openingFloatMinor'] ?? null, 'pos_opening_float_invalid');
        self::requireBranch($store, $user, $tenantId, $branchId);
        self::activeShift($store, $user, $branchId);
        $register = self::first($store, 'registers', [
            'id' => $registerId, 'tenantId' => $tenantId, 'branchId' => $branchId, 'active' => 1
        ], ['limit' => 1]);
        if ($register === []) {
            throw Support::error(404, 'pos_register_not_found');
        }
        $existing = self::first($store, 'sessions', [
            'registerId' => $registerId, 'tenantId' => $tenantId, 'closedAt' => null
        ], ['limit' => 1]);
        if ($existing !== []) {
            throw Support::error(409, 'pos_register_already_open');
        }
        $sessionId = Support::uuid();
        $now = Support::now();
        $store->insert('sessions', [
            'id' => $sessionId, 'tenantId' => $tenantId, 'branchId' => $branchId,
            'registerId' => $registerId, 'openedBy' => $user['id'], 'openedAt' => $now,
            'openingFloatMinor' => $float, 'closedBy' => null, 'closedAt' => null,
            'countedCashMinor' => null, 'blindCount' => false
        ]);
        return self::ok([
            'success' => true,
            'registerSession' => [
                'id' => $sessionId, 'registerId' => $registerId, 'branchId' => $branchId,
                'openingFloatMinor' => $float, 'openedAt' => $now
            ]
        ], 201);
    }

    /** @return array<string,int> */
    private static function cashTotals(Store $store, string $tenantId, string $sessionId, int $float): array
    {
        $cashSales = 0;
        foreach ($store->select('payments', ['tenantId' => $tenantId, 'method' => 'cash']) as $payment) {
            $sale = self::first($store, 'sales', [
                'id' => $payment['saleId'] ?? null, 'tenantId' => $tenantId,
                'registerSessionId' => $sessionId
            ], ['limit' => 1]);
            if ($sale !== []) {
                $cashSales += (int) ($payment['amountMinor'] ?? 0);
            }
        }
        $cashRefunds = 0;
        foreach ($store->select('refunds', [
            'tenantId' => $tenantId, 'registerSessionId' => $sessionId,
            'paymentMethod' => 'cash', 'status' => 'posted'
        ]) as $refund) {
            $cashRefunds += (int) ($refund['amountMinor'] ?? 0);
        }
        $payIn = 0;
        $payOut = 0;
        foreach ($store->select('cashMovements', [
            'tenantId' => $tenantId, 'registerSessionId' => $sessionId
        ]) as $movement) {
            if (($movement['type'] ?? '') === 'pay_in') {
                $payIn += (int) ($movement['amountMinor'] ?? 0);
            } elseif (($movement['type'] ?? '') === 'pay_out') {
                $payOut += (int) ($movement['amountMinor'] ?? 0);
            }
        }
        $expected = $float + $cashSales - $cashRefunds + $payIn - $payOut;
        Support::assertSafe($expected);
        return [
            'openingFloatMinor' => $float,
            'cashSalesMinor' => $cashSales,
            'cashRefundsMinor' => $cashRefunds,
            'payInTotalMinor' => $payIn,
            'payOutTotalMinor' => $payOut,
            'expectedCashMinor' => $expected
        ];
    }

    private static function registerSummary(Request $request, Store $store, string $sessionId): ApiResult
    {
        $user = self::requirePosUser($request, $store);
        $tenantId = Support::text($request->query['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($request->query['branchId'] ?? null, 8, 64, 'pos_branch_required');
        Support::assertPermission($user, 'pos.cash.manage');
        $session = self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $cash = self::cashTotals($store, $tenantId, $sessionId, (int) ($session['openingFloatMinor'] ?? 0));
        $movements = $store->select('cashMovements', [
            'tenantId' => $tenantId, 'registerSessionId' => $sessionId
        ], ['order' => [['createdAt', 'DESC']], 'limit' => 50]);
        return self::ok([
            'success' => true,
            'summary' => array_merge([
                'registerSessionId' => $sessionId,
                'registerId' => (string) ($session['registerId'] ?? '')
            ], $cash),
            'movements' => array_map(static fn(array $row): array => [
                'id' => (string) ($row['id'] ?? ''),
                'type' => (string) ($row['type'] ?? ''),
                'amountMinor' => (int) ($row['amountMinor'] ?? 0),
                'reason' => (string) ($row['reason'] ?? ''),
                'createdAt' => (string) ($row['createdAt'] ?? '')
            ], $movements)
        ]);
    }

    /** @return array<string,mixed> */
    private static function zReport(
        Store $store,
        string $tenantId,
        string $sessionId,
        array $cash,
        int $countedCashMinor,
        int $overShortMinor,
        bool $blindCount
    ): array {
        $sales = $store->select('sales', ['tenantId' => $tenantId, 'registerSessionId' => $sessionId]);
        $saleCount = count($sales);
        $salesTotal = 0;
        $salesTax = 0;
        $discount = 0;
        foreach ($sales as $sale) {
            $salesTotal += (int) ($sale['totalMinor'] ?? 0);
            $salesTax += (int) ($sale['taxMinor'] ?? 0);
            $discount += (int) ($sale['discountMinor'] ?? 0);
        }
        $refunds = $store->select('refunds', [
            'tenantId' => $tenantId, 'registerSessionId' => $sessionId, 'status' => 'posted'
        ]);
        $refundCount = count($refunds);
        $refundTotal = 0;
        $refundTax = 0;
        foreach ($refunds as $refund) {
            $refundTotal += (int) ($refund['amountMinor'] ?? 0);
            $refundTax += (int) ($refund['taxMinor'] ?? 0);
        }
        $byMethod = ['cash' => 0, 'card' => 0, 'other' => 0, 'store_credit' => 0];
        foreach ($sales as $sale) {
            foreach ($store->select('payments', [
                'tenantId' => $tenantId, 'saleId' => $sale['id'] ?? null
            ]) as $payment) {
                $method = (string) ($payment['method'] ?? '');
                if (array_key_exists($method, $byMethod)) {
                    $byMethod[$method] += (int) ($payment['amountMinor'] ?? 0);
                }
            }
        }
        $taxByRate = [];
        foreach ($sales as $sale) {
            foreach ($store->select('saleItems', ['tenantId' => $tenantId, 'saleId' => $sale['id'] ?? null]) as $line) {
                $rate = (int) ($line['taxRateBps'] ?? 0);
                $bucket = $taxByRate[$rate] ?? ['rateBps' => $rate, 'netMinor' => 0, 'taxMinor' => 0];
                $bucket['netMinor'] += (int) ($line['subtotalMinor'] ?? 0);
                $bucket['taxMinor'] += (int) ($line['taxMinor'] ?? 0);
                $taxByRate[$rate] = $bucket;
            }
        }
        ksort($taxByRate);
        $session = self::first($store, 'sessions', ['id' => $sessionId, 'tenantId' => $tenantId], ['limit' => 1]);
        $register = self::first($store, 'registers', [
            'id' => $session['registerId'] ?? null, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        $branch = self::first($store, 'branches', [
            'id' => $session['branchId'] ?? null, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        $openedBy = self::userById($store, $tenantId, (string) ($session['openedBy'] ?? ''));
        $closedBy = self::userById($store, $tenantId, (string) ($session['closedBy'] ?? ''));
        $movements = [];
        foreach ($store->select('cashMovements', [
            'tenantId' => $tenantId, 'registerSessionId' => $sessionId
        ], ['order' => [['createdAt', 'ASC']]]) as $movement) {
            $actor = self::userById($store, $tenantId, (string) ($movement['actorId'] ?? ''));
            $movements[] = [
                'type' => (string) ($movement['type'] ?? ''),
                'amountMinor' => (int) ($movement['amountMinor'] ?? 0),
                'reason' => (string) ($movement['reason'] ?? ''),
                'createdAt' => (string) ($movement['createdAt'] ?? ''),
                'actorName' => $actor !== null ? (string) ($actor['name'] ?? '') : ''
            ];
        }
        $approvals = [];
        foreach ($store->select('overrides', ['tenantId' => $tenantId]) as $override) {
            if (($override['consumedAt'] ?? null) === null) {
                continue;
            }
            $createdAt = (string) ($override['createdAt'] ?? '');
            $openedAt = (string) ($session['openedAt'] ?? '');
            $closedAt = (string) ($session['closedAt'] ?? '');
            if (($openedAt !== '' && $createdAt < $openedAt) || ($closedAt !== '' && $createdAt > $closedAt)) {
                continue;
            }
            $approver = self::userById($store, $tenantId, (string) ($override['approverId'] ?? ''));
            $approvals[] = [
                'permission' => (string) ($override['permission'] ?? ''),
                'reason' => (string) ($override['reason'] ?? ''),
                'createdAt' => $createdAt,
                'approverName' => $approver !== null ? (string) ($approver['name'] ?? '') : ''
            ];
        }
        return [
            'registerSessionId' => $sessionId,
            'branchName' => (string) ($branch['name'] ?? ''),
            'registerName' => (string) ($register['name'] ?? ''),
            'openedByName' => $openedBy !== null ? (string) ($openedBy['name'] ?? '') : '',
            'closedByName' => $closedBy !== null ? (string) ($closedBy['name'] ?? '') : '',
            'openedAt' => (string) ($session['openedAt'] ?? ''),
            'closedAt' => $session['closedAt'] ?? null,
            'blindCount' => $blindCount,
            'saleCount' => $saleCount,
            'salesTotalMinor' => $salesTotal,
            'salesTaxMinor' => $salesTax,
            'discountMinor' => $discount,
            'refundCount' => $refundCount,
            'refundTotalMinor' => $refundTotal,
            'refundTaxMinor' => $refundTax,
            'netSalesMinor' => $salesTotal - $refundTotal,
            'cashSalesMinor' => $cash['cashSalesMinor'],
            'cardSalesMinor' => $byMethod['card'],
            'otherSalesMinor' => $byMethod['other'] + $byMethod['store_credit'],
            'cashRefundsMinor' => $cash['cashRefundsMinor'],
            'openingFloatMinor' => $cash['openingFloatMinor'],
            'payInTotalMinor' => $cash['payInTotalMinor'],
            'payOutTotalMinor' => $cash['payOutTotalMinor'],
            'expectedCashMinor' => $blindCount ? null : $cash['expectedCashMinor'],
            'countedCashMinor' => $countedCashMinor,
            'overShortMinor' => $overShortMinor,
            'taxByRate' => array_values($taxByRate),
            'movements' => $movements,
            'approvals' => $approvals
        ];
    }

    private static function closeRegister(Request $request, Store $store, string $sessionId): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.register.manage');
        $body = self::body($request, 4096);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $counted = Support::nonNegativeInt($body['countedCashMinor'] ?? null, 'pos_counted_cash_invalid');
        $blind = ($body['blindCount'] ?? false) === true;
        self::requireBranch($store, $user, $tenantId, $branchId);
        return self::ok($store->transaction(static function (Store $tx) use (
            $user, $tenantId, $branchId, $sessionId, $counted, $blind
        ): array {
            $session = self::first($tx, 'sessions', [
                'id' => $sessionId, 'tenantId' => $tenantId, 'branchId' => $branchId, 'closedAt' => null
            ], ['limit' => 1]);
            if ($session === []) {
                throw Support::error(409, 'pos_register_session_not_open');
            }
            $cash = self::cashTotals($tx, $tenantId, $sessionId, (int) ($session['openingFloatMinor'] ?? 0));
            $now = Support::now();
            $updated = $tx->update('sessions', [
                'id' => $sessionId, 'tenantId' => $tenantId, 'branchId' => $branchId, 'closedAt' => null
            ], [
                'closedBy' => $user['id'], 'closedAt' => $now,
                'countedCashMinor' => $counted, 'blindCount' => $blind
            ]);
            if ($updated < 1) {
                throw Support::error(409, 'pos_register_session_not_open');
            }
            $overShort = $counted - $cash['expectedCashMinor'];
            $report = self::zReport($tx, $tenantId, $sessionId, $cash, $counted, $overShort, $blind);
            return ['success' => true, 'zReport' => $report];
        }));
    }

    private static function cashMovement(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.cash.manage');
        $body = self::body($request, 8192);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $sessionId = Support::text(
            $body['registerSessionId'] ?? null, 8, 64, 'pos_register_session_required'
        );
        $movementId = Support::text($body['movementId'] ?? null, 36, 36, 'pos_movement_id_invalid');
        if (preg_match('/^[0-9a-f-]{36}$/i', $movementId) !== 1) {
            throw Support::error(400, 'pos_movement_id_invalid');
        }
        $type = (string) ($body['type'] ?? '');
        if (!in_array($type, ['pay_in', 'pay_out'], true)) {
            throw Support::error(400, 'pos_movement_type_invalid');
        }
        $amount = Support::positiveInt($body['amountMinor'] ?? null, 'pos_movement_amount_invalid');
        $reason = Support::text($body['reason'] ?? null, 3, 240, 'pos_movement_reason_required');
        self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $existing = self::first($store, 'cashMovements', [
            'tenantId' => $tenantId, 'movementId' => $movementId
        ], ['limit' => 1]);
        if ($existing !== []) {
            if (
                ($existing['type'] ?? null) !== $type ||
                (int) ($existing['amountMinor'] ?? -1) !== $amount ||
                ($existing['reason'] ?? null) !== $reason
            ) {
                throw Support::error(409, 'pos_movement_replay_mismatch');
            }
            return self::ok([
                'success' => true, 'replayed' => true,
                'movement' => [
                    'id' => (string) ($existing['id'] ?? ''), 'type' => $type,
                    'amountMinor' => $amount, 'reason' => $reason
                ]
            ]);
        }
        $store->insert('cashMovements', [
            'id' => Support::uuid(), 'tenantId' => $tenantId, 'branchId' => $branchId,
            'registerSessionId' => $sessionId, 'actorId' => $user['id'], 'type' => $type,
            'amountMinor' => $amount, 'reason' => $reason,
            'movementId' => $movementId, 'createdAt' => Support::now()
        ]);
        return self::ok(['success' => true, 'replayed' => false], 201);
    }

    /**
     * Cloudflare hashes `JSON.stringify(body)`: the parsed request body is
     * re-serialised with JavaScript's escaping rules, not with PHP's defaults.
     */
    private static function canonicalHash(string $rawBody): string
    {
        $decoded = json_decode($rawBody, false, 512, JSON_THROW_ON_ERROR);
        $encoded = json_encode(
            $decoded,
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS
        );
        return hash('sha256', $encoded);
    }

    /** @return array{rateBps?:int,amountMinor?:int,reason:string}|null */
    private static function parseSaleDiscount(mixed $raw): ?array
    {
        if ($raw === null) {
            return null;
        }
        if (!is_array($raw) || array_is_list($raw)) {
            throw Support::error(400, 'pos_discount_invalid');
        }
        $reason = Support::text($raw['reason'] ?? null, 3, 240, 'pos_discount_reason_required');
        $kind = (string) ($raw['kind'] ?? '');
        if ($kind === 'percent') {
            $rateBps = Support::nonNegativeInt($raw['rateBps'] ?? null, 'pos_discount_invalid');
            if ($rateBps === 0 || $rateBps > 10_000) {
                throw Support::error(400, 'pos_discount_invalid');
            }
            return ['rateBps' => $rateBps, 'reason' => $reason];
        }
        if ($kind === 'amount') {
            return [
                'amountMinor' => Support::positiveInt($raw['amountMinor'] ?? null, 'pos_discount_invalid'),
                'reason' => $reason
            ];
        }
        throw Support::error(400, 'pos_discount_invalid');
    }

    /** @return list<array<string,mixed>> */
    private static function parseVoidedLines(mixed $raw): array
    {
        if ($raw === null) {
            return [];
        }
        if (!is_array($raw) || !array_is_list($raw) || count($raw) > 100) {
            throw Support::error(400, 'pos_void_lines_invalid');
        }
        $parsed = [];
        foreach ($raw as $entry) {
            if (!is_array($entry) || array_is_list($entry)) {
                throw Support::error(400, 'pos_void_lines_invalid');
            }
            $unitPrice = $entry['unitPriceMinor'] ?? null;
            $parsed[] = [
                'itemId' => Support::text($entry['itemId'] ?? null, 1, 100, 'pos_void_lines_invalid'),
                'itemName' => Support::text($entry['itemName'] ?? null, 1, 200, 'pos_void_lines_invalid'),
                'quantityMilli' => Support::positiveInt($entry['quantityMilli'] ?? null, 'pos_void_lines_invalid'),
                'reason' => Support::text($entry['reason'] ?? null, 3, 240, 'pos_void_reason_required'),
                'unitPriceMinor' => $unitPrice === null
                    ? 0 : Support::nonNegativeInt($unitPrice, 'pos_void_lines_invalid')
            ];
        }
        return $parsed;
    }

    /** @param array<string,mixed>|null $before @param array<string,mixed>|null $after */
    private static function recordAudit(
        Store $store,
        string $tenantId,
        string $branchId,
        string $actorId,
        string $action,
        string $entityType,
        string $entityId,
        ?array $before,
        ?array $after,
        string $reason = '',
        ?string $approverId = null
    ): void {
        $store->insert('audit', [
            'id' => Support::uuid(), 'tenantId' => $tenantId, 'branchId' => $branchId,
            'actorId' => $actorId, 'approverId' => $approverId, 'action' => $action,
            'entityType' => $entityType, 'entityId' => $entityId, 'reason' => $reason,
            'beforeJson' => $before, 'afterJson' => $after, 'createdAt' => Support::now()
        ]);
    }

    private static function changeInventory(
        Store $store,
        string $tenantId,
        string $itemId,
        int $deltaMilli,
        bool $allowNegativeStock = false
    ): void
    {
        $item = self::first($store, 'inventory', ['tenantId' => $tenantId, 'id' => $itemId], ['limit' => 1]);
        if ($item === []) {
            return;
        }
        $currentMilli = (int) ($item['currentStockMilli'] ?? 0);
        $nextMilli = $currentMilli + $deltaMilli;
        if (!$allowNegativeStock && $nextMilli < 0) {
            throw Support::error(409, 'pos_insufficient_stock');
        }
        $data = Support::productData($item);
        $data['currentStock'] = round($nextMilli / 1000, 3);
        $changed = $store->update(
            'inventory',
            ['tenantId' => $tenantId, 'id' => $itemId, 'currentStockMilli' => $currentMilli],
            ['currentStockMilli' => $nextMilli, 'data' => $data, 'updatedAt' => Support::now()]
        );
        if ($changed !== 1) {
            throw Support::error(409, 'pos_insufficient_stock');
        }
    }

    /** @param array<string,mixed> $sale @return array<string,mixed> */
    private static function replayPayload(array $sale, int $itemCount): array
    {
        return [
            'id' => (string) ($sale['id'] ?? ''),
            'subtotalMinor' => (int) ($sale['subtotalMinor'] ?? 0),
            'taxMinor' => (int) ($sale['taxMinor'] ?? 0),
            'totalMinor' => (int) ($sale['totalMinor'] ?? 0),
            'currency' => (string) ($sale['currency'] ?? 'USD'),
            'createdAt' => (string) ($sale['createdAt'] ?? ''),
            'itemCount' => $itemCount
        ];
    }

    private static function postSale(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.sale');
        $body = self::body($request, 64_000);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $sessionId = Support::text(
            $body['registerSessionId'] ?? null, 8, 64, 'pos_register_session_required'
        );
        $customer = !array_key_exists('customer', $body) || $body['customer'] === null || $body['customer'] === ''
            ? null : Support::text($body['customer'], 1, 120, 'pos_customer_invalid');
        $saleId = Support::text($body['saleId'] ?? null, 36, 36, 'pos_sale_id_invalid');
        if (
            preg_match(
                '/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i',
                $saleId
            ) !== 1
        ) {
            throw Support::error(400, 'pos_sale_id_invalid');
        }
        $deviceId = Support::text($body['deviceId'] ?? null, 1, 100, 'pos_device_id_invalid');
        $deviceSequence = Support::positiveInt($body['deviceSequence'] ?? null, 'pos_device_sequence_invalid');
        $expectedTotalMinor = Support::nonNegativeInt($body['expectedTotalMinor'] ?? null, 'pos_total_invalid');
        $lines = $body['lines'] ?? null;
        $paymentsInput = $body['payments'] ?? null;
        if (
            !is_array($lines) || !array_is_list($lines) || count($lines) < 1 || count($lines) > 100 ||
            !is_array($paymentsInput) || !array_is_list($paymentsInput) ||
            count($paymentsInput) < 1 || count($paymentsInput) > 8
        ) {
            throw Support::error(400, 'pos_sale_lines_or_payments_invalid');
        }
        self::requireBranch($store, $user, $tenantId, $branchId);
        $canonicalHash = self::canonicalHash($request->rawBody);
        $duplicate = self::first($store, 'sales', [
            'tenantId' => $tenantId, 'clientSaleId' => $saleId
        ], ['limit' => 1]);
        if ($duplicate !== []) {
            if (($duplicate['payloadHash'] ?? null) !== $canonicalHash) {
                throw Support::error(409, 'pos_sale_replay_mismatch');
            }
            $itemCount = count($store->select('saleItems', [
                'tenantId' => $tenantId, 'saleId' => $duplicate['id'] ?? null
            ]));
            return self::ok([
                'success' => true, 'replayed' => true,
                'sale' => self::replayPayload($duplicate, $itemCount)
            ]);
        }
        $lastSequence = self::first($store, 'sales', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'deviceId' => $deviceId
        ], ['order' => [['deviceSequence', 'DESC']], 'limit' => 1]);
        if ((int) ($lastSequence['deviceSequence'] ?? 0) >= $deviceSequence) {
            throw Support::error(409, 'pos_device_sequence_replayed');
        }
        $session = self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $shiftId = self::activeShift($store, $user, $branchId);
        $parsedLines = [];
        $aggregateQuantities = [];
        $stockByItem = [];
        foreach ($lines as $rawLine) {
            if (!is_array($rawLine) || array_is_list($rawLine)) {
                throw Support::error(400, 'pos_sale_line_invalid');
            }
            $itemId = Support::text($rawLine['itemId'] ?? null, 1, 100, 'pos_item_id_invalid');
            $quantityMilli = Support::positiveInt(
                $rawLine['quantityMilli'] ?? null, 'pos_quantity_invalid', 1_000_000_000
            );
            $item = self::first($store, 'inventory', ['tenantId' => $tenantId, 'id' => $itemId], ['limit' => 1]);
            if ($item === []) {
                throw Support::error(409, 'pos_product_unavailable');
            }
            $stockMilli = (int) ($item['currentStockMilli'] ?? 0);
            $stockByItem[$itemId] = $stockMilli;
            $data = Support::productData($item);
            if (($data['archived'] ?? false) === true) {
                throw Support::error(409, 'pos_product_unavailable');
            }
            $priceMinor = Support::nonNegativeInt($data['sellPriceMinor'] ?? null, 'pos_product_price_missing');
            $taxRateBps = Support::nonNegativeInt($data['taxRateBps'] ?? 0, 'pos_product_tax_invalid');
            if ($taxRateBps > 10_000) {
                throw Support::error(409, 'pos_product_tax_invalid');
            }
            $taxInclusive = ($data['taxInclusive'] ?? false) === true;
            try {
                $calculated = Support::lineTotals($priceMinor, $quantityMilli, $taxRateBps, $taxInclusive);
            } catch (Throwable) {
                throw Support::error(409, 'pos_total_out_of_range');
            }
            $nextQuantity = ($aggregateQuantities[$itemId] ?? 0) + $quantityMilli;
            if ($nextQuantity < 0 || $nextQuantity > PHP_INT_MAX) {
                throw Support::error(400, 'pos_quantity_invalid');
            }
            $aggregateQuantities[$itemId] = $nextQuantity;
            $barcode = null;
            if (is_string($data['barcode'] ?? null) && trim($data['barcode']) !== '') {
                $barcode = trim($data['barcode']);
            } elseif (
                is_array($data['barcodes'] ?? null) && isset($data['barcodes'][0]) &&
                is_string($data['barcodes'][0]) && trim($data['barcodes'][0]) !== ''
            ) {
                $barcode = trim($data['barcodes'][0]);
            }
            $parsedLines[] = [
                'id' => Support::uuid(), 'itemId' => $itemId,
                'name' => (string) ($item['name'] ?? ''),
                'sku' => is_string($data['sku'] ?? null) ? $data['sku'] : null,
                'barcode' => $barcode, 'quantityMilli' => $quantityMilli,
                'priceMinor' => $priceMinor, 'taxRateBps' => $taxRateBps,
                'taxInclusive' => $taxInclusive,
                'subtotalMinor' => $calculated['subtotalMinor'],
                'taxMinor' => $calculated['taxMinor'],
                'totalMinor' => $calculated['totalMinor']
            ];
        }
        $voidedLines = self::parseVoidedLines($body['voidedLines'] ?? null);
        $discount = self::parseSaleDiscount($body['discount'] ?? null);
        $settings = self::settingsRow($store, $tenantId);
        $grossTotalMinor = 0;
        $netBeforeDiscount = 0;
        foreach ($parsedLines as $line) {
            $grossTotalMinor += $line['totalMinor'];
            $netBeforeDiscount += $line['subtotalMinor'];
        }
        Support::assertSafe($grossTotalMinor);
        Support::assertSafe($netBeforeDiscount);
        try {
            $cart = Support::priceSale(
                $parsedLines,
                $discount === null ? null : (isset($discount['amountMinor'])
                    ? ['amountMinor' => $discount['amountMinor']]
                    : ['rateBps' => (int) $discount['rateBps']]),
                ($settings['taxOnDiscountedBase'] ?? true) === true
            );
        } catch (Throwable) {
            throw Support::error(400, 'pos_discount_invalid');
        }
        $approvedBy = null;
        $approvalNonce = null;
        if ($discount !== null) {
            $maxBps = (int) ($settings['maxDiscountBps'] ?? 1000);
            $overLimit = isset($discount['rateBps'])
                ? (int) $discount['rateBps'] > $maxBps
                : Support::discountExceedsLimit(
                    (int) $cart['discountMinor'], $netBeforeDiscount, $maxBps
                );
            if ($overLimit) {
                $approval = self::verifyOverride(
                    $request, $store, $user, $tenantId, $branchId,
                    'pos.discount', (string) $discount['reason']
                );
                $approvedBy = $approval['approverId'];
                $approvalNonce = $approval['nonce'];
            }
        }
        foreach ($parsedLines as $index => $line) {
            $parsedLines[$index]['subtotalMinor'] = $cart['lines'][$index]['subtotalMinor'];
            $parsedLines[$index]['taxMinor'] = $cart['lines'][$index]['taxMinor'];
            $parsedLines[$index]['totalMinor'] = $cart['lines'][$index]['totalMinor'];
        }
        $discountMinor = (int) $cart['discountMinor'];
        $subtotalMinor = (int) $cart['subtotalMinor'];
        $taxMinor = (int) $cart['taxMinor'];
        $totalMinor = (int) $cart['totalMinor'];
        Support::assertSafe($totalMinor);
        if ($expectedTotalMinor !== $totalMinor) {
            throw Support::error(409, 'pos_total_mismatch');
        }
        if (($settings['allowNegativeStock'] ?? false) !== true) {
            foreach ($aggregateQuantities as $itemId => $quantityMilli) {
                if ($quantityMilli > (int) ($stockByItem[(string) $itemId] ?? 0)) {
                    throw Support::error(409, 'pos_insufficient_stock');
                }
            }
        }
        $payments = [];
        $paymentsTotal = 0;
        foreach ($paymentsInput as $rawPayment) {
            if (!is_array($rawPayment) || array_is_list($rawPayment)) {
                throw Support::error(400, 'pos_payment_invalid');
            }
            $method = (string) ($rawPayment['method'] ?? '');
            if (!in_array($method, self::PAYMENT_METHODS, true)) {
                throw Support::error(400, 'pos_payment_method_invalid');
            }
            $amount = Support::positiveInt($rawPayment['amountMinor'] ?? null, 'pos_payment_amount_invalid');
            $tendered = $rawPayment['tenderedMinor'] ?? null;
            $tendered = $tendered === null
                ? $amount : Support::positiveInt($tendered, 'pos_payment_tender_invalid');
            if (($method === 'cash' && $tendered < $amount) || ($method !== 'cash' && $tendered !== $amount)) {
                throw Support::error(400, 'pos_payment_tender_invalid');
            }
            $paymentsTotal += $amount;
            Support::assertSafe($paymentsTotal, 'pos_payment_amount_invalid');
            $reference = $rawPayment['reference'] ?? null;
            $payments[] = [
                'id' => Support::uuid(), 'method' => $method, 'amountMinor' => $amount,
                'changeMinor' => $tendered - $amount,
                'reference' => is_string($reference) ? substr($reference, 0, 120) : null
            ];
        }
        if ($paymentsTotal !== $totalMinor) {
            throw Support::error(409, 'pos_payment_total_mismatch');
        }
        $tenant = self::first($store, 'tenants', ['id' => $tenantId], ['limit' => 1]);
        if ($tenant === []) {
            throw Support::error(404, 'pos_tenant_not_found');
        }
        $currency = (string) ($tenant['currency'] ?? 'USD');
        $timeZone = (string) ($tenant['timeZone'] ?? 'UTC');
        $now = Support::now();
        $summaryDay = Support::zonedDay($now, $timeZone);
        $summaryHour = Support::zonedHour($now, $timeZone);
        $voidTotalMinor = 0;
        foreach ($voidedLines as $voided) {
            $voidTotalMinor += Support::mulDiv(
                (int) ($voided['unitPriceMinor'] ?? 0), (int) $voided['quantityMilli'], 1000
            );
        }
        Support::assertSafe($voidTotalMinor);
        $itemTotals = [];
        foreach ($parsedLines as $line) {
            $current = $itemTotals[$line['itemId']] ?? [
                'name' => $line['name'], 'quantityMilli' => 0, 'totalMinor' => 0
            ];
            $current['quantityMilli'] += (int) $line['quantityMilli'];
            $current['totalMinor'] += (int) $line['totalMinor'];
            $itemTotals[$line['itemId']] = $current;
        }
        $stockUpdates = [];
        $allowNegativeStock = ($settings['allowNegativeStock'] ?? false) === true;
        foreach ($aggregateQuantities as $itemId => $quantityMilli) {
            $stockUpdates[] = [
                'id' => (string) $itemId,
                'currentStock' => max(0, (int) ($stockByItem[(string) $itemId] ?? 0) - (int) $quantityMilli) / 1000
            ];
        }
        return $store->transaction(static function (Store $tx) use (
            $user, $tenantId, $branchId, $session, $shiftId, $deviceId, $deviceSequence,
            $saleId, $canonicalHash, $currency, $customer, $subtotalMinor, $taxMinor, $discountMinor,
            $totalMinor, $now, $summaryDay, $summaryHour, $parsedLines, $payments, $voidedLines,
            $voidTotalMinor, $aggregateQuantities, $itemTotals, $approvedBy, $approvalNonce,
            $stockUpdates, $grossTotalMinor, $discount, $allowNegativeStock
        ): ApiResult {
            $tx->insert('sales', [
                'id' => $saleId, 'tenantId' => $tenantId, 'branchId' => $branchId,
                'registerSessionId' => (string) ($session['id'] ?? ''), 'cashierId' => $user['id'],
                'shiftId' => $shiftId, 'deviceId' => $deviceId, 'deviceSequence' => $deviceSequence,
                'clientSaleId' => $saleId, 'payloadHash' => $canonicalHash,
                'currency' => $currency, 'customer' => $customer,
                'subtotalMinor' => $subtotalMinor, 'taxMinor' => $taxMinor,
                'discountMinor' => $discountMinor, 'totalMinor' => $totalMinor,
                'createdAt' => $now
            ]);
            foreach ($parsedLines as $line) {
                $tx->insert('saleItems', [
                    'id' => $line['id'], 'tenantId' => $tenantId, 'saleId' => $saleId,
                    'itemId' => $line['itemId'], 'itemName' => $line['name'],
                    'sku' => $line['sku'], 'barcode' => $line['barcode'],
                    'quantityMilli' => $line['quantityMilli'],
                    'unitPriceMinor' => $line['priceMinor'], 'taxRateBps' => $line['taxRateBps'],
                    'taxInclusive' => $line['taxInclusive'],
                    'subtotalMinor' => $line['subtotalMinor'], 'taxMinor' => $line['taxMinor'],
                    'totalMinor' => $line['totalMinor']
                ]);
            }
            foreach ($payments as $payment) {
                $tx->insert('payments', [
                    'id' => $payment['id'], 'tenantId' => $tenantId, 'saleId' => $saleId,
                    'method' => $payment['method'], 'amountMinor' => $payment['amountMinor'],
                    'changeMinor' => $payment['changeMinor'], 'reference' => $payment['reference'],
                    'createdAt' => $now
                ]);
            }
            foreach ($voidedLines as $voided) {
                $tx->insert('voids', [
                    'id' => Support::uuid(), 'tenantId' => $tenantId, 'branchId' => $branchId,
                    'saleId' => $saleId, 'saleItemId' => null,
                    'actorId' => $user['id'], 'quantityMilli' => $voided['quantityMilli'],
                    'unitPriceMinor' => $voided['unitPriceMinor'],
                    'reason' => $voided['reason'], 'createdAt' => $now
                ]);
                self::recordAudit(
                    $tx, $tenantId, $branchId, $user['id'], 'sale.line_voided', 'sale', $saleId,
                    [
                        'itemId' => $voided['itemId'], 'itemName' => $voided['itemName'],
                        'quantityMilli' => $voided['quantityMilli'],
                        'unitPriceMinor' => $voided['unitPriceMinor']
                    ], null, $voided['reason']
                );
            }
            foreach ($parsedLines as $line) {
                $tx->insert('stockMovements', [
                    'id' => Support::uuid(), 'tenantId' => $tenantId, 'branchId' => $branchId,
                    'saleId' => $saleId, 'saleItemId' => $line['id'],
                    'itemId' => $line['itemId'], 'quantityMilli' => -$line['quantityMilli'],
                    'type' => 'sale', 'createdAt' => $now
                ]);
            }
            foreach ($aggregateQuantities as $itemId => $quantityMilli) {
                self::changeInventory(
                    $tx,
                    $tenantId,
                    (string) $itemId,
                    -(int) $quantityMilli,
                    $allowNegativeStock
                );
            }
            $tx->upsert('summaryDay', [
                'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $summaryDay,
                'saleCount' => 1, 'revenueMinor' => $totalMinor, 'taxMinor' => $taxMinor,
                'voidCount' => count($voidedLines), 'voidTotalMinor' => $voidTotalMinor
            ], [
                'saleCount' => 'increment', 'revenueMinor' => 'increment', 'taxMinor' => 'increment',
                'voidCount' => 'increment', 'voidTotalMinor' => 'increment'
            ]);
            $tx->upsert('summaryHour', [
                'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $summaryDay,
                'hour' => $summaryHour, 'saleCount' => 1, 'totalMinor' => $totalMinor
            ], ['saleCount' => 'increment', 'totalMinor' => 'increment']);
            foreach ($itemTotals as $itemId => $totals) {
                $tx->upsert('summaryItem', [
                    'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $summaryDay,
                    'itemId' => (string) $itemId, 'itemName' => (string) $totals['name'],
                    'quantityMilli' => (int) $totals['quantityMilli'],
                    'totalMinor' => (int) $totals['totalMinor']
                ], ['quantityMilli' => 'increment', 'totalMinor' => 'increment']);
            }
            $tx->upsert('summaryCashier', [
                'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $summaryDay,
                'cashierId' => $user['id'], 'shiftId' => $shiftId ?? '',
                'cashierName' => (string) ($user['name'] ?? ''),
                'saleCount' => 1, 'totalMinor' => $totalMinor
            ], ['saleCount' => 'increment', 'totalMinor' => 'increment']);
            self::recordAudit(
                $tx, $tenantId, $branchId, $user['id'], 'sale.posted', 'sale', $saleId,
                null, [
                    'totalMinor' => $totalMinor, 'subtotalMinor' => $subtotalMinor,
                    'taxMinor' => $taxMinor, 'discountMinor' => $discountMinor, 'currency' => $currency
                ]
            );
            if ($discount !== null) {
                self::recordAudit(
                    $tx, $tenantId, $branchId, $user['id'], 'sale.discount', 'sale', $saleId,
                    null, [
                        'discountMinor' => $discountMinor, 'grossTotalMinor' => $grossTotalMinor,
                        'rateBps' => $discount['rateBps'] ?? null,
                        'amountMinor' => $discount['amountMinor'] ?? null
                    ], (string) $discount['reason'], $approvedBy
                );
            }
            if ($approvalNonce !== null) {
                self::consumeOverride($tx, $approvalNonce);
            }
            return self::ok([
                'success' => true, 'replayed' => false,
                'sale' => [
                    'id' => $saleId, 'totalMinor' => $totalMinor,
                    'subtotalMinor' => $subtotalMinor, 'taxMinor' => $taxMinor,
                    'discountMinor' => $discountMinor, 'currency' => $currency,
                    'createdAt' => $now, 'itemCount' => count($parsedLines),
                    'stockUpdates' => $stockUpdates
                ]
            ], 201);
        });
    }

    /** @return array<string,mixed> */
    private static function refundTotals(Store $store, string $tenantId, string $saleId): array
    {
        $total = 0;
        $tax = 0;
        foreach ($store->select('refunds', [
            'tenantId' => $tenantId, 'saleId' => $saleId, 'status' => 'posted'
        ]) as $refund) {
            $total += (int) ($refund['amountMinor'] ?? 0);
            $tax += (int) ($refund['taxMinor'] ?? 0);
        }
        Support::assertSafe($total);
        Support::assertSafe($tax);
        return ['refundedMinor' => $total, 'refundedTaxMinor' => $tax];
    }

    /** @return list<array<string,mixed>> */
    private static function saleLines(Store $store, string $tenantId, string $saleId): array
    {
        $rows = $store->select('saleItems', ['tenantId' => $tenantId, 'saleId' => $saleId]);
        return array_values(array_filter($rows, static fn(array $row): bool => isset($row['id'])));
    }

    /** @return list<array<string,mixed>> */
    private static function salePayments(Store $store, string $tenantId, string $saleId): array
    {
        $rows = $store->select('payments', ['tenantId' => $tenantId, 'saleId' => $saleId]);
        usort($rows, static function (array $left, array $right): int {
            $byTime = strcmp(
                (string) ($left['createdAt'] ?? ''),
                (string) ($right['createdAt'] ?? '')
            );
            return $byTime !== 0 ? $byTime : strcmp((string) ($left['id'] ?? ''), (string) ($right['id'] ?? ''));
        });
        return array_values(array_filter($rows, static function (array $row): bool {
            return in_array((string) ($row['method'] ?? ''), self::PAYMENT_METHODS, true);
        }));
    }

    /**
     * Sale-specific void facts live on pos_sale_voids in MySQL. The matching
     * log-only audit action is read as well for item names captured at the till.
     *
     * @return list<array{itemName:string,reason:string,by:string,at:string,itemId:string,quantityMilli:int,unitPriceMinor:int}>
     */
    private static function voidFacts(Store $store, string $tenantId, string $saleId): array
    {
        $facts = [];
        foreach ($store->select('audit', [
            'tenantId' => $tenantId, 'entityType' => 'sale', 'entityId' => $saleId,
            'action' => 'sale.line_voided'
        ], ['order' => [['createdAt', 'ASC']]]) as $row) {
            $before = Support::jsonArray($row['beforeJson'] ?? null) ?? [];
            $facts[] = [
                'itemName' => (string) ($before['itemName'] ?? ''),
                'reason' => (string) ($row['reason'] ?? ''),
                'by' => '',
                'at' => (string) ($row['createdAt'] ?? ''),
                'itemId' => (string) ($before['itemId'] ?? ''),
                'quantityMilli' => (int) ($before['quantityMilli'] ?? 0),
                'unitPriceMinor' => (int) ($before['unitPriceMinor'] ?? 0)
            ];
        }
        if ($facts !== []) {
            return $facts;
        }
        foreach ($store->select('voids', ['tenantId' => $tenantId, 'saleId' => $saleId]) as $row) {
            $itemId = (string) ($row['itemId'] ?? '');
            $itemName = '';
            foreach ($store->select('saleItems', [
                'tenantId' => $tenantId, 'saleId' => $saleId, 'itemId' => $itemId
            ], ['limit' => 1]) as $line) {
                $itemName = (string) ($line['itemName'] ?? '');
            }
            if ($itemName === '') {
                foreach ($store->select('inventory', ['tenantId' => $tenantId, 'id' => $itemId], ['limit' => 1]) as $item) {
                    $itemName = (string) ($item['name'] ?? '');
                }
            }
            $facts[] = [
                'itemName' => $itemName,
                'reason' => (string) ($row['reason'] ?? ''),
                'by' => '',
                'at' => (string) ($row['createdAt'] ?? ''),
                'itemId' => $itemId,
                'quantityMilli' => (int) ($row['quantityMilli'] ?? 0),
                'unitPriceMinor' => (int) ($row['unitPriceMinor'] ?? 0)
            ];
        }
        return $facts;
    }

    /** @return list<string> */
    private static function paymentMethods(Store $store, string $tenantId, string $saleId): array
    {
        $methods = [];
        foreach (self::salePayments($store, $tenantId, $saleId) as $payment) {
            $method = (string) ($payment['method'] ?? '');
            if (!in_array($method, $methods, true)) {
                $methods[] = $method;
            }
        }
        return $methods;
    }

    /** @return array<string,mixed>|null */
    private static function historySale(Store $store, array $actor, string $tenantId, string $branchId, string $clientSaleId): ?array
    {
        $criteria = ['tenantId' => $tenantId, 'branchId' => $branchId, 'clientSaleId' => $clientSaleId];
        if (!Support::isHistoryManager($actor)) {
            $criteria['cashierId'] = (string) ($actor['id'] ?? '');
        }
        $sale = self::first($store, 'sales', $criteria, ['limit' => 1]);
        return ($sale['id'] ?? null) === null ? null : $sale;
    }

    private static function readSale(Request $request, Store $store, string $clientSaleId): ApiResult
    {
        $user = self::requirePosUser($request, $store);
        Support::assertPermission($user, 'pos.sale');
        $tenantId = (string) ($request->query['tenantId'] ?? '');
        $branchId = (string) ($request->query['branchId'] ?? '');
        $sessionId = (string) ($request->query['registerSessionId'] ?? '');
        self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $criteria = ['tenantId' => $tenantId, 'branchId' => $branchId, 'clientSaleId' => $clientSaleId];
        if (!Support::isHistoryManager($user)) {
            $criteria['cashierId'] = $user['id'];
        }
        $sale = self::first($store, 'sales', $criteria, ['limit' => 1]);
        if (($sale['id'] ?? null) === null) {
            throw Support::error(404, 'pos_sale_not_found');
        }
        $lines = [];
        foreach (self::saleLines($store, $tenantId, (string) $sale['id']) as $line) {
            $lines[] = [
                'id' => (string) ($line['id'] ?? ''),
                'itemId' => (string) ($line['itemId'] ?? ''),
                'itemName' => (string) ($line['itemName'] ?? ''),
                'sku' => $line['sku'] ?? null,
                'barcode' => $line['barcode'] ?? null,
                'quantityMilli' => (int) ($line['quantityMilli'] ?? 0),
                'unitPriceMinor' => (int) ($line['unitPriceMinor'] ?? 0),
                'taxRateBps' => (int) ($line['taxRateBps'] ?? 0),
                'taxInclusive' => (int) ($line['taxInclusive'] ?? 0) === 1,
                'subtotalMinor' => (int) ($line['subtotalMinor'] ?? 0),
                'taxMinor' => (int) ($line['taxMinor'] ?? 0),
                'totalMinor' => (int) ($line['totalMinor'] ?? 0)
            ];
        }
        $payments = [];
        foreach (self::salePayments($store, $tenantId, (string) $sale['id']) as $payment) {
            $payments[] = [
                'method' => (string) ($payment['method'] ?? ''),
                'amountMinor' => (int) ($payment['amountMinor'] ?? 0),
                'changeMinor' => (int) ($payment['changeMinor'] ?? 0),
                'reference' => $payment['reference'] ?? null
            ];
        }
        $refunds = self::refundTotals($store, $tenantId, (string) $sale['id']);
        return self::ok(['success' => true, 'sale' => [
            'id' => (string) $sale['id'],
            'cashierId' => (string) ($sale['cashierId'] ?? ''),
            'currency' => (string) ($sale['currency'] ?? 'USD'),
            'subtotalMinor' => (int) ($sale['subtotalMinor'] ?? 0),
            'taxMinor' => (int) ($sale['taxMinor'] ?? 0),
            'discountMinor' => (int) ($sale['discountMinor'] ?? 0),
            'totalMinor' => (int) ($sale['totalMinor'] ?? 0),
            'customer' => $sale['customer'] ?? null,
            'createdAt' => (string) ($sale['createdAt'] ?? ''),
            'lines' => $lines,
            'payments' => $payments,
            'refundedMinor' => $refunds['refundedMinor'],
            'refundedTaxMinor' => $refunds['refundedTaxMinor']
        ]]);
    }

    private static function postRefund(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $user = self::requirePosUser($request, $store);
        $body = self::body($request, 32_000);
        $tenantId = Support::text($body['tenantId'] ?? null, 8, 64, 'pos_tenant_required');
        $branchId = Support::text($body['branchId'] ?? null, 8, 64, 'pos_branch_required');
        $sessionId = Support::text(
            $body['registerSessionId'] ?? null, 8, 64, 'pos_register_session_required'
        );
        $clientSaleId = Support::text($body['saleId'] ?? null, 36, 36, 'pos_sale_id_invalid');
        $reason = Support::text($body['reason'] ?? null, 3, 240, 'pos_refund_reason_required');
        $paymentMethod = $body['paymentMethod'] ?? 'cash';
        if (!is_string($paymentMethod) || !in_array($paymentMethod, self::PAYMENT_METHODS, true)) {
            throw Support::error(400, 'pos_refund_payment_method_invalid');
        }
        $rawLines = $body['lines'] ?? null;
        if (!is_array($rawLines) || !array_is_list($rawLines) || count($rawLines) < 1 || count($rawLines) > 100) {
            throw Support::error(400, 'pos_refund_lines_invalid');
        }
        self::requireOpenRegister($store, $user, $tenantId, $branchId, $sessionId);
        $approvedBy = null;
        $approvalNonce = null;
        if (!Support::can($user, 'pos.refund')) {
            $approval = self::verifyOverride(
                $request, $store, $user, $tenantId, $branchId, 'pos.refund', $reason
            );
            $approvedBy = $approval['approverId'];
            $approvalNonce = $approval['nonce'];
        }
        $criteria = ['tenantId' => $tenantId, 'clientSaleId' => $clientSaleId];
        if (!Support::isHistoryManager($user)) {
            $criteria['cashierId'] = $user['id'];
        }
        $sale = self::first($store, 'sales', $criteria, ['limit' => 1]);
        if (($sale['id'] ?? null) === null || ($sale['branchId'] ?? null) !== $branchId) {
            throw Support::error(404, 'pos_sale_not_found');
        }
        $saleId = (string) $sale['id'];
        $postedRefunds = $store->select('refunds', [
            'tenantId' => $tenantId, 'saleId' => $saleId, 'status' => 'posted'
        ]);
        $postedIds = [];
        foreach ($postedRefunds as $posted) {
            $postedIds[(string) ($posted['id'] ?? '')] = true;
        }
        $alreadyRefunded = [];
        foreach ($store->select('refundItems', ['tenantId' => $tenantId]) as $refundItem) {
            if (!isset($postedIds[(string) ($refundItem['refundId'] ?? '')])) {
                continue;
            }
            $itemId = (string) ($refundItem['saleItemId'] ?? '');
            $alreadyRefunded[$itemId] = ($alreadyRefunded[$itemId] ?? 0)
                + (int) ($refundItem['quantityMilli'] ?? 0);
        }
        $refundLines = [];
        $amountMinor = 0;
        $refundTaxMinor = 0;
        foreach ($rawLines as $rawLine) {
            if (!is_array($rawLine) || array_is_list($rawLine)) {
                throw Support::error(400, 'pos_refund_line_invalid');
            }
            $saleItemId = Support::text($rawLine['saleItemId'] ?? null, 8, 64, 'pos_sale_item_invalid');
            $quantityMilli = Support::positiveInt(
                $rawLine['quantityMilli'] ?? null, 'pos_refund_quantity_invalid', 1_000_000_000
            );
            if (!is_bool($rawLine['restock'] ?? null)) {
                throw Support::error(400, 'pos_refund_restock_required');
            }
            $original = self::first($store, 'saleItems', [
                'tenantId' => $tenantId, 'saleId' => $saleId, 'id' => $saleItemId
            ], ['limit' => 1]);
            if (($original['id'] ?? null) === null) {
                throw Support::error(404, 'pos_sale_item_not_found');
            }
            $originalQuantity = (int) ($original['quantityMilli'] ?? 0);
            $previouslyRefunded = (int) ($alreadyRefunded[$saleItemId] ?? 0);
            if ($quantityMilli > $originalQuantity - $previouslyRefunded) {
                throw Support::error(409, 'pos_refund_quantity_exceeded');
            }
            try {
                $breakdown = Support::refundBreakdown(
                    (int) ($original['totalMinor'] ?? 0),
                    (int) ($original['taxMinor'] ?? 0),
                    $originalQuantity,
                    $previouslyRefunded,
                    $quantityMilli
                );
            } catch (Throwable) {
                throw Support::error(409, 'pos_refund_quantity_exceeded');
            }
            $amountMinor += $breakdown['amountMinor'];
            $refundTaxMinor += $breakdown['taxMinor'];
            $refundLines[] = [
                'saleItemId' => $saleItemId,
                'itemId' => (string) ($original['itemId'] ?? ''),
                'quantityMilli' => $quantityMilli,
                'amountMinor' => $breakdown['amountMinor'],
                'taxMinor' => $breakdown['taxMinor'],
                'restock' => (bool) $rawLine['restock']
            ];
        }
        if ($amountMinor <= 0 || $amountMinor > PHP_INT_MAX) {
            throw Support::error(400, 'pos_refund_total_invalid');
        }
        $settings = self::settingsRow($store, $tenantId);
        $limit = (int) ($settings['refundManagerLimitMinor'] ?? 0);
        if ($amountMinor > $limit && $approvedBy === null) {
            $approval = self::verifyOverride(
                $request, $store, $user, $tenantId, $branchId, 'pos.refund', $reason
            );
            $approvedBy = $approval['approverId'];
            $approvalNonce = $approval['nonce'];
        }
        $refundId = Support::uuid();
        $now = Support::now();
        return $store->transaction(static function (Store $tx) use (
            $user, $tenantId, $branchId, $sessionId, $clientSaleId, $saleId, $reason,
            $paymentMethod, $amountMinor, $refundTaxMinor, $refundLines, $approvedBy,
            $approvalNonce, $refundId, $now
        ): ApiResult {
            $tx->insert('refunds', [
                'id' => $refundId, 'tenantId' => $tenantId, 'branchId' => $branchId,
                'saleId' => $saleId, 'registerSessionId' => $sessionId,
                'requestedBy' => $user['id'], 'approvedBy' => $approvedBy, 'reason' => $reason,
                'paymentMethod' => $paymentMethod, 'amountMinor' => $amountMinor,
                'taxMinor' => $refundTaxMinor, 'status' => 'posted', 'createdAt' => $now
            ]);
            foreach ($refundLines as $line) {
                $tx->insert('refundItems', [
                    'id' => Support::uuid(), 'tenantId' => $tenantId, 'refundId' => $refundId,
                    'saleItemId' => $line['saleItemId'], 'quantityMilli' => $line['quantityMilli'],
                    'restock' => $line['restock'], 'taxMinor' => $line['taxMinor']
                ]);
                $tx->insert('stockMovements', [
                    'id' => Support::uuid(), 'tenantId' => $tenantId, 'branchId' => $branchId,
                    'saleId' => $saleId, 'saleItemId' => $line['saleItemId'],
                    'itemId' => $line['itemId'], 'quantityMilli' => $line['quantityMilli'],
                    'type' => $line['restock'] ? 'refund_restock' : 'refund_damaged',
                    'createdAt' => $now
                ]);
                if ($line['restock']) {
                    self::changeInventory($tx, $tenantId, $line['itemId'], $line['quantityMilli']);
                }
            }
            if ($approvalNonce !== null) {
                self::consumeOverride($tx, $approvalNonce);
            }
            return self::ok(['success' => true, 'refund' => [
                'id' => $refundId, 'saleId' => $clientSaleId,
                'amountMinor' => $amountMinor, 'taxMinor' => $refundTaxMinor,
                'approvedBy' => $approvedBy
            ]], 201);
        });
    }

    /** @return array<string,mixed> */
    private static function historyContext(Request $request, Store $store): array
    {
        $actor = self::actor($request, $store);
        $tenantId = (string) ($actor['tenant'] ?? '');
        $branchId = (string) ($actor['branch'] ?? '');
        if ($actor['role'] !== 'platform_admin' && ($actor['tenantId'] ?? null) !== $tenantId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        if (!empty($actor['usedPosToken']) && ($actor['branchId'] ?? null) !== $branchId) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        $employeeBranch = $actor['employeeBranchId'] ?? null;
        if (
            $employeeBranch !== null && $employeeBranch !== $branchId &&
            !in_array((string) ($actor['role'] ?? ''), ['owner', 'admin', 'platform_admin'], true)
        ) {
            throw Support::error(403, 'pos_branch_forbidden');
        }
        $timeZone = self::scope($store, $actor, 'pos_sales_history_not_supported');
        return [
            'actor' => $actor, 'tenantId' => $tenantId, 'branchId' => $branchId,
            'timeZone' => $timeZone, 'usedPosToken' => (bool) ($actor['usedPosToken'] ?? false)
        ];
    }

    /** @param array<string,mixed> $actor @return array<string,mixed> */
    private static function historyQuery(Request $request, array $actor, string $tenantId, string $branchId): array
    {
        $from = self::dateQuery($request, 'from', '1970-01-01');
        $to = self::dateQuery($request, 'to', '2999-12-31');
        if ($from > $to) {
            throw Support::error(400, 'pos_sales_history_date_range_invalid');
        }
        $requestedCashier = $request->query['cashierId'] ?? '';
        $cashierId = null;
        if (Support::isHistoryManager($actor)) {
            if ($requestedCashier !== '') {
                $cashierId = Support::text($requestedCashier, 1, 64, 'pos_sales_history_cashier_invalid');
            }
        } else {
            if ($requestedCashier !== '' && $requestedCashier !== (string) ($actor['id'] ?? '')) {
                throw Support::error(403, 'pos_sales_history_forbidden');
            }
            $cashierId = (string) ($actor['id'] ?? '');
        }
        $registerId = null;
        if (($request->query['registerId'] ?? '') !== '') {
            $registerId = Support::text(
                $request->query['registerId'], 1, 64, 'pos_sales_history_register_invalid'
            );
        }
        $paymentMethod = $request->query['paymentMethod'] ?? '';
        if ($paymentMethod !== '' && !in_array($paymentMethod, self::PAYMENT_METHODS, true)) {
            throw Support::error(400, 'pos_sales_history_payment_invalid');
        }
        $search = trim((string) ($request->query['search'] ?? ''));
        if (strlen($search) > 120) {
            throw Support::error(400, 'pos_sales_history_search_invalid');
        }
        return [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'from' => $from, 'to' => $to,
            'cashierId' => $cashierId, 'registerId' => $registerId,
            'paymentMethod' => $paymentMethod === '' ? null : $paymentMethod,
            'refunded' => self::boolQuery($request, 'refunded'),
            'voided' => self::boolQuery($request, 'voided'),
            'search' => $search,
            'page' => self::intQuery($request, 'page', 1, 1, 100_000, 'pos_sales_history_page_invalid'),
            'pageSize' => self::intQuery(
                $request, 'pageSize', 25, 1, 100, 'pos_sales_history_page_size_invalid'
            )
        ];
    }

    /** @param array<string,mixed> $query */
    private static function historyMatches(Store $store, array $sale, array $query): bool
    {
        $createdAt = (string) ($sale['createdAt'] ?? '');
        $day = substr($createdAt, 0, 10);
        if ($day < $query['from'] || $day > $query['to']) {
            return false;
        }
        if ($query['cashierId'] !== null && ($sale['cashierId'] ?? null) !== $query['cashierId']) {
            return false;
        }
        $saleId = (string) ($sale['id'] ?? '');
        $tenantId = (string) $query['tenantId'];
        $session = self::first($store, 'sessions', [
            'id' => $sale['registerSessionId'] ?? null, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        if (($session['id'] ?? null) === null) {
            return false;
        }
        if ($query['registerId'] !== null && ($session['registerId'] ?? null) !== $query['registerId']) {
            return false;
        }
        $methods = self::paymentMethods($store, $tenantId, $saleId);
        if ($query['paymentMethod'] !== null && !in_array($query['paymentMethod'], $methods, true)) {
            return false;
        }
        $refunds = self::refundTotals($store, $tenantId, $saleId);
        if ($query['refunded'] && $refunds['refundedMinor'] <= 0) {
            return false;
        }
        if ($query['voided'] && self::voidFacts($store, $tenantId, $saleId) === []) {
            return false;
        }
        if ($query['search'] !== '') {
            $needle = (string) $query['search'];
            $haystack = [(string) ($sale['clientSaleId'] ?? ''), (string) ($sale['customer'] ?? '')];
            foreach (self::saleLines($store, $tenantId, $saleId) as $line) {
                $haystack[] = (string) ($line['barcode'] ?? '');
                $haystack[] = (string) ($line['sku'] ?? '');
                $product = self::first($store, 'inventory', [
                    'tenantId' => $tenantId, 'id' => $line['itemId'] ?? null
                ], ['limit' => 1]);
                if ($product !== []) {
                    $data = Support::productData($product);
                    $haystack[] = is_string($data['barcode'] ?? null) ? $data['barcode'] : '';
                }
            }
            $found = false;
            foreach ($haystack as $value) {
                if ($value !== '' && stripos($value, $needle) !== false) {
                    $found = true;
                    break;
                }
            }
            if (!$found) {
                return false;
            }
        }
        return true;
    }

    /** @param array<string,mixed> $query @return array{rows:list<array<string,mixed>>,total:int,totalMinor:int} */
    private static function loadHistoryRows(Store $store, array $query, int $limit, int $offset = 0): array
    {
        $sales = $store->select('sales', [
            'tenantId' => $query['tenantId'], 'branchId' => $query['branchId']
        ]);
        $matching = [];
        $total = 0;
        $totalMinor = 0;
        foreach ($sales as $sale) {
            if (!self::historyMatches($store, $sale, $query)) {
                continue;
            }
            $id = (string) ($sale['id'] ?? '');
            $session = self::first($store, 'sessions', [
                'id' => $sale['registerSessionId'] ?? null, 'tenantId' => $query['tenantId']
            ], ['limit' => 1]);
            $user = self::userById($store, (string) $query['tenantId'], (string) ($sale['cashierId'] ?? ''));
            $register = self::first($store, 'registers', [
                'id' => $session['registerId'] ?? null, 'tenantId' => $query['tenantId']
            ], ['limit' => 1]);
            $refunds = self::refundTotals($store, (string) $query['tenantId'], $id);
            $methods = self::paymentMethods($store, (string) $query['tenantId'], $id);
            $matching[] = [
                'id' => $id,
                'receiptNo' => (string) ($sale['clientSaleId'] ?? ''),
                'createdAt' => (string) ($sale['createdAt'] ?? ''),
                'customer' => $sale['customer'] ?? null,
                'cashierId' => (string) ($sale['cashierId'] ?? ''),
                'cashierName' => $user !== null ? (string) ($user['name'] ?? '') : null,
                'registerId' => isset($session['registerId']) ? (string) $session['registerId'] : null,
                'registerName' => ($register['name'] ?? null) !== null ? (string) $register['name'] : null,
                'itemCount' => count(self::saleLines($store, (string) $query['tenantId'], $id)),
                'totalMinor' => (int) ($sale['totalMinor'] ?? 0),
                'currency' => (string) ($sale['currency'] ?? 'USD'),
                'refundedMinor' => $refunds['refundedMinor'],
                'voided' => self::voidFacts($store, (string) $query['tenantId'], $id) === [] ? 0 : 1,
                'paymentMethods' => $methods === [] ? null : implode(',', $methods),
                '_sortId' => $id
            ];
            $total++;
            $totalMinor += (int) ($sale['totalMinor'] ?? 0);
        }
        usort($matching, static function (array $left, array $right): int {
            $byDate = strcmp((string) $right['createdAt'], (string) $left['createdAt']);
            return $byDate !== 0 ? $byDate : strcmp((string) $right['_sortId'], (string) $left['_sortId']);
        });
        $rows = [];
        foreach (array_slice($matching, $offset, $limit) as $row) {
            unset($row['_sortId']);
            $rows[] = $row;
        }
        return ['rows' => $rows, 'total' => $total, 'totalMinor' => $totalMinor];
    }

    private static function history(Request $request, Store $store): ApiResult
    {
        $context = self::historyContext($request, $store);
        $query = self::historyQuery($request, $context['actor'], $context['tenantId'], $context['branchId']);
        $result = self::loadHistoryRows(
            $store, $query, $query['pageSize'], ($query['page'] - 1) * $query['pageSize']
        );
        return self::ok(['success' => true, 'history' => [
            'rows' => $result['rows'],
            'total' => $result['total'],
            'totalMinor' => $result['totalMinor'],
            'page' => $query['page'],
            'pageSize' => $query['pageSize'],
            'pages' => max(1, (int) ceil($result['total'] / $query['pageSize']))
        ]]);
    }

    private static function historyOptions(Request $request, Store $store): ApiResult
    {
        $context = self::historyContext($request, $store);
        $tenantId = $context['tenantId'];
        $branchId = $context['branchId'];
        $registers = [];
        foreach ($store->select('registers', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'active' => 1
        ]) as $register) {
            $registers[] = [
                'id' => (string) ($register['id'] ?? ''),
                'name' => (string) ($register['name'] ?? '')
            ];
        }
        usort($registers, static function (array $left, array $right): int {
            $byName = strcasecmp($left['name'], $right['name']);
            return $byName !== 0 ? $byName : strcmp($left['id'], $right['id']);
        });
        $ownOnly = !Support::isHistoryManager($context['actor']);
        $cashiers = [];
        $seen = [];
        foreach ($store->select('sales', ['tenantId' => $tenantId, 'branchId' => $branchId]) as $sale) {
            $cashierId = (string) ($sale['cashierId'] ?? '');
            if ($cashierId === '' || ($ownOnly && $cashierId !== (string) ($context['actor']['id'] ?? ''))) {
                continue;
            }
            if (isset($seen[$cashierId])) {
                continue;
            }
            $user = self::userById($store, $tenantId, $cashierId);
            if ($user === null) {
                continue;
            }
            $seen[$cashierId] = true;
            $cashiers[] = ['id' => $cashierId, 'name' => (string) ($user['name'] ?? '')];
        }
        usort($cashiers, static function (array $left, array $right): int {
            $byName = strcasecmp($left['name'], $right['name']);
            return $byName !== 0 ? $byName : strcmp($left['id'], $right['id']);
        });
        return self::ok(['success' => true, 'options' => [
            'registers' => $registers, 'cashiers' => $cashiers
        ]]);
    }

    private static function historyExport(Request $request, Store $store): ApiResult
    {
        $context = self::historyContext($request, $store);
        if (!Support::isHistoryManager($context['actor'])) {
            throw Support::error(403, 'pos_sales_history_export_forbidden');
        }
        $query = self::historyQuery($request, $context['actor'], $context['tenantId'], $context['branchId']);
        $result = self::loadHistoryRows($store, $query, 10_000);
        if ($result['total'] > 10_000) {
            throw Support::error(400, 'pos_sales_history_export_limit');
        }
        return self::ok(['success' => true, 'export' => [
            'rows' => $result['rows'],
            'total' => $result['total'],
            'totalMinor' => $result['totalMinor'],
            'generatedAt' => Support::now()
        ]]);
    }

    /**
     * @return array<string,mixed>
     */
    private static function historyDetailData(
        Store $store,
        array $actor,
        string $tenantId,
        string $branchId,
        string $clientSaleId,
        int $extraReprints = 0
    ): array {
        $sale = self::historySale($store, $actor, $tenantId, $branchId, $clientSaleId);
        if ($sale === null) {
            throw Support::error(404, 'pos_sale_not_found');
        }
        $saleId = (string) $sale['id'];
        $session = self::first($store, 'sessions', [
            'id' => $sale['registerSessionId'] ?? null, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        $user = self::userById($store, $tenantId, (string) ($sale['cashierId'] ?? ''));
        $register = self::first($store, 'registers', [
            'id' => $session['registerId'] ?? null, 'tenantId' => $tenantId
        ], ['limit' => 1]);
        $reprintCount = count($store->select('reprints', [
            'tenantId' => $tenantId, 'saleId' => $saleId
        ])) + $extraReprints;
        $lines = [];
        $receiptLines = [];
        foreach (self::saleLines($store, $tenantId, $saleId) as $line) {
            $lines[] = [
                'id' => (string) ($line['id'] ?? ''),
                'itemId' => (string) ($line['itemId'] ?? ''),
                'itemName' => (string) ($line['itemName'] ?? ''),
                'sku' => $line['sku'] ?? null,
                'barcode' => $line['barcode'] ?? null,
                'quantityMilli' => (int) ($line['quantityMilli'] ?? 0),
                'unitPriceMinor' => (int) ($line['unitPriceMinor'] ?? 0),
                'taxRateBps' => (int) ($line['taxRateBps'] ?? 0),
                'taxInclusive' => (int) ($line['taxInclusive'] ?? 0) === 1,
                'subtotalMinor' => (int) ($line['subtotalMinor'] ?? 0),
                'taxMinor' => (int) ($line['taxMinor'] ?? 0),
                'totalMinor' => (int) ($line['totalMinor'] ?? 0)
            ];
            $receiptLines[] = [
                'name' => (string) ($line['itemName'] ?? ''),
                'quantityMilli' => (int) ($line['quantityMilli'] ?? 0),
                'totalMinor' => (int) ($line['totalMinor'] ?? 0),
                'taxMinor' => (int) ($line['taxMinor'] ?? 0),
                'taxRateBps' => (int) ($line['taxRateBps'] ?? 0)
            ];
        }
        $payments = [];
        $receiptPayments = [];
        $changeMinor = 0;
        foreach (self::salePayments($store, $tenantId, $saleId) as $payment) {
            $view = [
                'method' => (string) ($payment['method'] ?? ''),
                'amountMinor' => (int) ($payment['amountMinor'] ?? 0),
                'changeMinor' => (int) ($payment['changeMinor'] ?? 0),
                'reference' => $payment['reference'] ?? null
            ];
            $payments[] = $view;
            $receiptPayments[] = [
                'method' => $view['method'], 'amountMinor' => $view['amountMinor'],
                'changeMinor' => $view['changeMinor']
            ];
            $changeMinor += $view['changeMinor'];
        }
        $refunds = self::refundTotals($store, $tenantId, $saleId);
        $voids = [];
        foreach (self::voidFacts($store, $tenantId, $saleId) as $void) {
            $voids[] = [
                'itemName' => $void['itemName'], 'reason' => $void['reason'],
                'by' => $void['by'], 'at' => $void['at']
            ];
        }
        return [
            'id' => $saleId,
            'receiptNo' => (string) ($sale['clientSaleId'] ?? ''),
            'createdAt' => (string) ($sale['createdAt'] ?? ''),
            'customer' => $sale['customer'] ?? null,
            'cashierId' => (string) ($sale['cashierId'] ?? ''),
            'cashierName' => $user !== null ? (string) ($user['name'] ?? '') : null,
            'registerId' => isset($session['registerId']) ? (string) $session['registerId'] : null,
            'registerName' => ($register['name'] ?? null) !== null ? (string) $register['name'] : null,
            'currency' => (string) ($sale['currency'] ?? 'USD'),
            'subtotalMinor' => (int) ($sale['subtotalMinor'] ?? 0),
            'taxMinor' => (int) ($sale['taxMinor'] ?? 0),
            'discountMinor' => (int) ($sale['discountMinor'] ?? 0),
            'totalMinor' => (int) ($sale['totalMinor'] ?? 0),
            'lines' => $lines,
            'payments' => $payments,
            'refundedMinor' => $refunds['refundedMinor'],
            'refundedTaxMinor' => $refunds['refundedTaxMinor'],
            'voidedLines' => $voids,
            'reprintCount' => $reprintCount,
            'receipt' => [
                'saleId' => (string) ($sale['clientSaleId'] ?? ''),
                'createdAt' => (string) ($sale['createdAt'] ?? ''),
                'currency' => (string) ($sale['currency'] ?? 'USD'),
                'lines' => $receiptLines,
                'subtotalMinor' => (int) ($sale['subtotalMinor'] ?? 0),
                'taxMinor' => (int) ($sale['taxMinor'] ?? 0),
                'discountMinor' => (int) ($sale['discountMinor'] ?? 0),
                'totalMinor' => (int) ($sale['totalMinor'] ?? 0),
                'discount' => null,
                'payments' => $receiptPayments,
                'changeMinor' => $changeMinor,
                'voidedLines' => $voids
            ]
        ];
    }

    private static function historyDetail(Request $request, Store $store): ApiResult
    {
        $context = self::historyContext($request, $store);
        $clientSaleId = Support::text($request->query['saleId'] ?? null, 36, 36, 'pos_sale_id_invalid');
        return self::ok(['success' => true, 'sale' => self::historyDetailData(
            $store, $context['actor'], $context['tenantId'], $context['branchId'], $clientSaleId
        )]);
    }

    private static function historyReprint(Request $request, Store $store): ApiResult
    {
        SameOrigin::assert($request);
        $context = self::historyContext($request, $store);
        $body = self::body($request, 4096);
        $clientSaleId = Support::text($body['saleId'] ?? null, 36, 36, 'pos_sale_id_invalid');
        $reason = array_key_exists('reason', $body)
            ? Support::text($body['reason'], 3, 240, 'pos_sales_history_reprint_reason_invalid')
            : 'Receipt reprint from sales history';
        $detail = self::historyDetailData(
            $store, $context['actor'], $context['tenantId'], $context['branchId'], $clientSaleId
        );
        $store->insert('reprints', [
            'id' => Support::uuid(), 'tenantId' => $context['tenantId'],
            'branchId' => $context['branchId'], 'saleId' => $detail['id'],
            'actorId' => $context['actor']['id'], 'createdAt' => Support::now()
        ]);
        $detail['reprintCount'] = (int) $detail['reprintCount'] + 1;
        return self::ok(['success' => true, 'sale' => $detail]);
    }

    /** @param array<string,mixed> $actor */
    private static function dashboard(Request $request, Store $store): ApiResult
    {
        $actor = self::actor($request, $store);
        $timeZone = self::scope($store, $actor, 'pos_dashboard_not_supported');
        $date = self::dateQuery($request, 'date', Support::zonedDay(Support::now(), $timeZone));
        $generatedAt = Support::now();
        $tenantId = (string) ($actor['tenant'] ?? '');
        $branchId = (string) ($actor['branch'] ?? '');
        if (Support::isTillRole($actor)) {
            $shiftId = self::activeShift($store, $actor, $branchId);
            $count = 0;
            $total = 0;
            if ($shiftId !== null) {
                foreach ($store->select('summaryCashier', [
                    'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $date,
                    'cashierId' => $actor['id'], 'shiftId' => $shiftId
                ]) as $row) {
                    $count += (int) ($row['saleCount'] ?? 0);
                    $total += (int) ($row['totalMinor'] ?? 0);
                }
            }
            return self::ok(['success' => true, 'dashboard' => [
                'kind' => 'cashier', 'date' => $date, 'timeZone' => $timeZone,
                'generatedAt' => $generatedAt, 'mySaleCount' => $count,
                'mySaleTotalMinor' => $total
            ]]);
        }
        $today = Support::dayRange($date, $timeZone);
        $previousDay = Support::shiftDate($date, -1);
        $yesterday = Support::dayRange($previousDay, $timeZone);
        $sellerWindowDay = Support::shiftDate($date, -6);
        $expiryLimit = Support::shiftDate($date, 7);
        $sales = 0;
        $salesRevenue = 0;
        $salesTax = 0;
        $voidCount = 0;
        $voidTotal = 0;
        foreach ($store->select('summaryDay', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $date
        ]) as $row) {
            $sales += (int) ($row['saleCount'] ?? 0);
            $salesRevenue += (int) ($row['revenueMinor'] ?? 0);
            $salesTax += (int) ($row['taxMinor'] ?? 0);
            $voidCount += (int) ($row['voidCount'] ?? 0);
            $voidTotal += (int) ($row['voidTotalMinor'] ?? 0);
        }
        $previousRevenue = 0;
        foreach ($store->select('summaryDay', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $previousDay
        ]) as $row) {
            $previousRevenue += (int) ($row['revenueMinor'] ?? 0);
        }
        $refundCount = 0;
        $refundTotal = 0;
        $refundedTax = 0;
        $pendingReview = 0;
        foreach ($store->select('refunds', ['tenantId' => $tenantId, 'branchId' => $branchId]) as $refund) {
            $createdAt = strtotime((string) ($refund['createdAt'] ?? ''));
            if ($createdAt === false || $createdAt < strtotime($today['start']) || $createdAt >= strtotime($today['end'])) {
                continue;
            }
            if (($refund['status'] ?? '') === 'posted') {
                $refundCount++;
                $refundTotal += (int) ($refund['amountMinor'] ?? 0);
                $refundedTax += (int) ($refund['taxMinor'] ?? 0);
            } elseif (($refund['status'] ?? '') === 'review') {
                $pendingReview++;
            }
        }
        $previousRefundTotal = 0;
        foreach ($store->select('refunds', ['tenantId' => $tenantId, 'branchId' => $branchId]) as $refund) {
            $createdAt = strtotime((string) ($refund['createdAt'] ?? ''));
            if ($createdAt === false || $createdAt < strtotime($yesterday['start']) || $createdAt >= strtotime($yesterday['end'])) {
                continue;
            }
            if (($refund['status'] ?? '') === 'posted') {
                $previousRefundTotal += (int) ($refund['amountMinor'] ?? 0);
            }
        }
        $cashIn = 0;
        $cashOut = 0;
        foreach ($store->select('cashMovements', ['tenantId' => $tenantId, 'branchId' => $branchId]) as $movement) {
            $createdAt = strtotime((string) ($movement['createdAt'] ?? ''));
            if ($createdAt === false || $createdAt < strtotime($today['start']) || $createdAt >= strtotime($today['end'])) {
                continue;
            }
            if (($movement['type'] ?? '') === 'pay_in') {
                $cashIn += (int) ($movement['amountMinor'] ?? 0);
            } elseif (($movement['type'] ?? '') === 'pay_out') {
                $cashOut += (int) ($movement['amountMinor'] ?? 0);
            }
        }
        $lowStockAlerts = [];
        $expiringSoonAlerts = [];
        $lowStockItems = 0;
        $expiringSoonItems = 0;
        foreach ($store->select('inventory', ['tenantId' => $tenantId]) as $item) {
            $data = Support::productData($item);
            if (($data['archived'] ?? false) === true) {
                continue;
            }
            $stockMilli = (int) ($item['currentStockMilli'] ?? 0);
            $minRaw = $data['minLevel'] ?? null;
            $minMilli = is_numeric($minRaw) ? (int) round((float) $minRaw * 1000) : 0;
            $expiry = is_string($data['expiryDate'] ?? null) ? substr($data['expiryDate'], 0, 10) : '';
            $view = [
                'itemId' => (string) ($item['id'] ?? ''),
                'name' => (string) ($item['name'] ?? ''),
                'sku' => is_string($data['sku'] ?? null) ? $data['sku'] : null,
                'barcode' => is_string($data['barcode'] ?? null) ? $data['barcode'] : null,
                'stock' => $stockMilli / 1000,
                'minLevel' => is_numeric($minRaw) ? (float) $minRaw : null,
                'expiryDate' => null
            ];
            if ($stockMilli <= $minMilli) {
                $lowStockItems++;
                $lowStockAlerts[] = $view;
            }
            if ($expiry !== '' && $expiry >= $date && $expiry <= $expiryLimit) {
                $expiringSoonItems++;
                $expiringSoonAlerts[] = array_merge($view, ['expiryDate' => $expiry]);
            }
        }
        usort($lowStockAlerts, static function (array $left, array $right): int {
            $byStock = (float) $left['stock'] <=> (float) $right['stock'];
            return $byStock !== 0 ? $byStock : strcasecmp((string) $left['name'], (string) $right['name']);
        });
        usort($expiringSoonAlerts, static function (array $left, array $right): int {
            $byDate = strcmp((string) $left['expiryDate'], (string) $right['expiryDate']);
            return $byDate !== 0 ? $byDate : strcasecmp((string) $left['name'], (string) $right['name']);
        });
        $hoursByHour = [];
        foreach ($store->select('summaryHour', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $date
        ]) as $row) {
            $hour = ((int) ($row['hour'] ?? 0)) % 24;
            $bucket = $hoursByHour[$hour] ?? ['hour' => $hour, 'saleCount' => 0, 'totalMinor' => 0];
            $bucket['saleCount'] += (int) ($row['saleCount'] ?? 0);
            $bucket['totalMinor'] += (int) ($row['totalMinor'] ?? 0);
            $hoursByHour[$hour] = $bucket;
        }
        $salesByHour = [];
        for ($hour = 0; $hour < 24; $hour++) {
            $bucket = $hoursByHour[$hour] ?? ['hour' => $hour, 'saleCount' => 0, 'totalMinor' => 0];
            $salesByHour[] = $bucket;
        }
        $sellerTotals = [];
        foreach ($store->select('summaryItem', ['tenantId' => $tenantId, 'branchId' => $branchId]) as $row) {
            $day = (string) ($row['day'] ?? '');
            if ($day < $sellerWindowDay || $day > $date) {
                continue;
            }
            $itemId = (string) ($row['itemId'] ?? '');
            $bucket = $sellerTotals[$itemId] ?? [
                'itemId' => $itemId, 'name' => (string) ($row['itemName'] ?? ''),
                'quantityMilli' => 0, 'totalMinor' => 0
            ];
            $bucket['name'] = (string) ($row['itemName'] ?? $bucket['name']);
            $bucket['quantityMilli'] += (int) ($row['quantityMilli'] ?? 0);
            $bucket['totalMinor'] += (int) ($row['totalMinor'] ?? 0);
            $sellerTotals[$itemId] = $bucket;
        }
        $topSellers = array_values($sellerTotals);
        usort($topSellers, static function (array $left, array $right): int {
            $byQuantity = (int) $right['quantityMilli'] <=> (int) $left['quantityMilli'];
            return $byQuantity !== 0 ? $byQuantity : strcasecmp((string) $left['name'], (string) $right['name']);
        });
        $topSellers = array_slice($topSellers, 0, 5);
        $slowSellers = [];
        foreach ($store->select('inventory', ['tenantId' => $tenantId]) as $item) {
            $data = Support::productData($item);
            if (($data['archived'] ?? false) === true) {
                continue;
            }
            $itemId = (string) ($item['id'] ?? '');
            $totals = $sellerTotals[$itemId] ?? ['quantityMilli' => 0, 'totalMinor' => 0];
            $slowSellers[] = [
                'itemId' => $itemId, 'name' => (string) ($item['name'] ?? ''),
                'quantityMilli' => (int) $totals['quantityMilli'],
                'totalMinor' => (int) $totals['totalMinor']
            ];
        }
        usort($slowSellers, static function (array $left, array $right): int {
            $byQuantity = (int) $left['quantityMilli'] <=> (int) $right['quantityMilli'];
            return $byQuantity !== 0 ? $byQuantity : strcasecmp((string) $left['name'], (string) $right['name']);
        });
        $slowSellers = array_slice($slowSellers, 0, 5);
        $openRegisters = [];
        foreach ($store->select('sessions', [
            'tenantId' => $tenantId, 'branchId' => $branchId, 'closedAt' => null
        ], ['order' => [['openedAt', 'DESC']], 'limit' => 20]) as $session) {
            $register = self::first($store, 'registers', [
                'id' => $session['registerId'] ?? null, 'tenantId' => $tenantId
            ], ['limit' => 1]);
            $openedBy = self::userById($store, $tenantId, (string) ($session['openedBy'] ?? ''));
            if (($register['id'] ?? null) === null || $openedBy === null) {
                continue;
            }
            $openRegisters[] = [
                'registerId' => (string) $register['id'],
                'registerName' => (string) ($register['name'] ?? ''),
                'openedBy' => (string) ($openedBy['name'] ?? ''),
                'openedAt' => (string) ($session['openedAt'] ?? '')
            ];
        }
        $netRevenue = $salesRevenue - $refundTotal;
        $dashboard = [
            'kind' => Support::can($actor, 'pos.cash.manage') ? 'manager' : 'operational',
            'date' => $date, 'timeZone' => $timeZone, 'generatedAt' => $generatedAt,
            'revenueTodayMinor' => $netRevenue,
            'revenueYesterdayMinor' => $previousRevenue - $previousRefundTotal,
            'transactionCountToday' => $sales,
            'averageBasketMinor' => $sales > 0 ? (int) round($netRevenue / $sales) : 0,
            'taxCollectedTodayMinor' => $salesTax - $refundedTax,
            'refundCountToday' => $refundCount,
            'refundTotalTodayMinor' => $refundTotal,
            'voidCountToday' => $voidCount,
            'voidTotalTodayMinor' => $voidTotal,
            'cashInTodayMinor' => $cashIn,
            'cashOutTodayMinor' => $cashOut,
            'lowStockItems' => $lowStockItems,
            'lowStockAlerts' => array_slice($lowStockAlerts, 0, 20),
            'expiringSoonAlerts' => array_slice($expiringSoonAlerts, 0, 20),
            'sellerWindowDays' => 7,
            'openRegisters' => $openRegisters,
            'topSellers' => $topSellers,
            'slowSellers' => $slowSellers,
            'salesByHour' => $salesByHour
        ];
        if ($expiringSoonItems > 0) {
            $dashboard['expiringSoonItems'] = $expiringSoonItems;
        }
        if ($pendingReview > 0) {
            $dashboard['pendingReviewCount'] = $pendingReview;
        }
        if ($dashboard['kind'] === 'manager') {
            $performance = [];
            foreach ($store->select('timeEntries', [
                'tenantId' => $tenantId, 'clockOut' => null, 'branchId' => [null, $branchId]
            ]) as $shift) {
                $employee = self::first($store, 'employees', [
                    'tenantId' => $tenantId, 'id' => $shift['employeeId'] ?? null, 'active' => 1
                ], ['limit' => 1]);
                if (($employee['id'] ?? null) === null) {
                    continue;
                }
                $cashier = self::userById($store, $tenantId, (string) ($employee['userId'] ?? ''));
                if ($cashier === null) {
                    continue;
                }
                $cashierId = (string) $cashier['id'];
                $bucket = $performance[$cashierId] ?? [
                    'cashierId' => $cashierId, 'cashierName' => (string) ($cashier['name'] ?? ''),
                    'saleCount' => 0, 'totalMinor' => 0
                ];
                foreach ($store->select('summaryCashier', [
                    'tenantId' => $tenantId, 'branchId' => $branchId, 'day' => $date,
                    'cashierId' => $cashierId, 'shiftId' => $shift['id'] ?? null
                ]) as $row) {
                    $bucket['saleCount'] += (int) ($row['saleCount'] ?? 0);
                    $bucket['totalMinor'] += (int) ($row['totalMinor'] ?? 0);
                }
                $performance[$cashierId] = $bucket;
            }
            $performance = array_values($performance);
            usort($performance, static function (array $left, array $right): int {
                $byTotal = (int) $right['totalMinor'] <=> (int) $left['totalMinor'];
                return $byTotal !== 0 ? $byTotal : strcasecmp((string) $left['cashierName'], (string) $right['cashierName']);
            });
            $dashboard['cashierPerformance'] = array_slice($performance, 0, 5);
        }
        return self::ok(['success' => true, 'dashboard' => $dashboard]);
    }
}
