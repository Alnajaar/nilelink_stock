<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Headers;
use NileLink\Http\Request;
use NileLink\Integration\Mailer;
use NileLink\Security\GeoFence;
use NileLink\Security\HttpError;
use NileLink\Security\Password;
use NileLink\Security\Pin;
use NileLink\Security\RateLimit;
use NileLink\Security\SameOrigin;
use NileLink\Security\Session;
use NileLink\Workforce\LocalState;
use NileLink\Workforce\RouteRules;
use NileLink\Workforce\ScheduleMath;
use NileLink\Workforce\Store;
use NileLink\Workforce\Support;
use PDO;

/**
 * H5 port of the Cloudflare `/api/workforce/*` handlers and the
 * supermarket-only working-hours API. MySQL is the production backend; the
 * documented local E2E fallback is only reachable through LocalState.
 */
final class WorkforceHandler implements Handler
{
    public static function handles(Request $request): bool
    {
        return str_starts_with($request->path, '/api/workforce/');
    }

    public static function handle(Request $request): ApiResult
    {
        if ($request->path === '/api/workforce/verify-email') {
            // Public token confirmation renders a standalone HTML page, exactly
            // as the Cloudflare handler does; it has no session requirement.
            self::publicVerifyEmail($request);
        }

        if ($request->method !== 'GET') {
            SameOrigin::assert($request);
        }

        [$pdo, $user] = self::context($request);
        RouteRules::assertAllowed((string) ($user['role'] ?? ''), $request->method, $request->path);

        $store = new Store($pdo);
        $path = $request->path;
        $method = $request->method;

        /* Working-hours routes (the hours helpers own their own tenant gate). */
        if ($path === '/api/workforce/my-time/history' && $method === 'GET') {
            return self::myTimeHistory($request, $store, $user);
        }
        if ($path === '/api/workforce/schedules') {
            if ($method === 'GET') {
                return self::schedulesList($request, $store, $user);
            }
            if ($method === 'POST') {
                return self::schedulesCreate($request, $store, $user);
            }
        }
        if (preg_match('#^/api/workforce/schedules/([^/]+)$#', $path, $match) === 1
            && in_array($method, ['PUT', 'PATCH', 'DELETE'], true)) {
            return self::schedulesUpdate($request, $store, $user, $match[1]);
        }
        if ($path === '/api/workforce/shift-swaps') {
            if ($method === 'GET') {
                return self::swapsList($request, $store, $user);
            }
            if ($method === 'POST') {
                return self::swapsCreate($request, $store, $user);
            }
        }
        if (preg_match('#^/api/workforce/shift-swaps/([^/]+)/review$#', $path, $match) === 1
            && $method === 'POST') {
            return self::swapsReview($request, $store, $user, $match[1]);
        }
        if ($path === '/api/workforce/my-time-reviews' && $method === 'GET') {
            return self::myTimeReviews($request, $store, $user);
        }
        if ($path === '/api/workforce/time-reviews') {
            if ($method === 'GET') {
                return self::timeReviewsList($request, $store, $user);
            }
            if ($method === 'POST') {
                return self::timeReviewCreate($request, $store, $user);
            }
        }
        if (preg_match('#^/api/workforce/time-reviews/([^/]+)/review$#', $path, $match) === 1
            && $method === 'POST') {
            return self::timeReviewDecision($request, $store, $user, $match[1]);
        }
        if (preg_match('#^/api/workforce/time-entries/([^/]+)/audit$#', $path, $match) === 1
            && $method === 'GET') {
            return self::timeEntryAudit($request, $store, $user, $match[1]);
        }

        /* Shared workforce routes. */
        if ($path === '/api/workforce/my-time' && $method === 'GET') {
            return self::myTime($store, $user);
        }
        if ($path === '/api/workforce/employees') {
            if ($method === 'GET') {
                return self::employeesList($request, $store, $user);
            }
            if ($method === 'POST') {
                return self::employeesCreate($request, $store, $user, $pdo);
            }
        }
        if (preg_match('#^/api/workforce/employees/([^/]+)/verification$#', $path, $match) === 1) {
            if ($method === 'GET') {
                return self::verificationGet($request, $store, $user, $match[1]);
            }
            if ($method === 'POST') {
                return self::verificationSend($request, $store, $user, $match[1], $pdo);
            }
        }
        if (preg_match('#^/api/workforce/employees/([^/]+)/pin$#', $path, $match) === 1
            && in_array($method, ['POST', 'PUT', 'DELETE'], true)) {
            return self::pinReset($request, $store, $user, $match[1]);
        }
        if (preg_match('#^/api/workforce/employees/([^/]+)$#', $path, $match) === 1) {
            if (in_array($method, ['PUT', 'PATCH'], true)) {
                return self::employeesUpdate($request, $store, $user, $match[1], $pdo);
            }
            if ($method === 'DELETE') {
                return self::employeesDelete($request, $store, $user, $match[1]);
            }
        }
        if ($path === '/api/workforce/time-entries' && $method === 'GET') {
            return self::timeEntries($request, $store, $user);
        }
        if (preg_match('#^/api/workforce/time-entries/([^/]+)$#', $path, $match) === 1) {
            if (in_array($method, ['PUT', 'PATCH'], true)) {
                return self::timeEntryUpdate($request, $store, $user, $match[1]);
            }
            if ($method === 'DELETE') {
                return self::timeEntryDelete($request, $store, $user, $match[1]);
            }
        }
        if ($path === '/api/workforce/clock' && $method === 'POST') {
            return self::clock($request, $store, $user);
        }
        if ($path === '/api/workforce/overtime/request' && $method === 'POST') {
            return self::overtimeRequest($request, $store, $user);
        }
        if ($path === '/api/workforce/overtime/review' && $method === 'POST') {
            return self::overtimeReview($request, $store, $user);
        }
        if ($path === '/api/workforce/timesheets/approve' && $method === 'POST') {
            return self::timesheetsApprove($request, $store, $user);
        }
        if ($path === '/api/workforce/payroll/export' && $method === 'GET') {
            // Emits text/csv and exits; the router always JSON-encodes ApiResult.
            self::payrollExport($request, $store, $user);
        }
        if ($path === '/api/workforce/invites') {
            if ($method === 'GET') {
                return self::invitesList($request, $store, $user);
            }
            if ($method === 'POST') {
                return self::invitesCreate($request, $store, $user);
            }
        }
        if (preg_match('#^/api/workforce/invites/([^/]+)(?:/(revoke|regenerate))?$#', $path, $match) === 1) {
            if ($method === 'POST' || $method === 'PUT') {
                return self::inviteAction($request, $store, $user, $match[1], $match[2] ?? '');
            }
            if ($method === 'DELETE') {
                return self::inviteDelete($request, $store, $user, $match[1]);
            }
        }

        throw new HttpError(404, 'route_not_found');
    }

    /* ------------------------------------------------------------------ *
     * Authentication and shared helpers
     * ------------------------------------------------------------------ */

    /** @return array{0: PDO|null, 1: array<string, mixed>} */
    private static function context(Request $request): array
    {
        if (Connection::isConfigured()) {
            $pdo = Connection::connect();
            return [$pdo, Session::require($request, $pdo)];
        }
        if (!LocalState::active()) {
            throw new HttpError(503, 'database_not_configured');
        }
        $user = LocalState::sessionUser($request);
        if ($user === null) {
            throw new HttpError(401, 'authentication_required');
        }
        return [null, $user];
    }

    private static function storeOnly(): Store
    {
        if (Connection::isConfigured()) {
            return new Store(Connection::connect());
        }
        if (!LocalState::active()) {
            throw new HttpError(503, 'database_not_configured');
        }
        return new Store(null);
    }

    /** @param array<string, mixed> $user */
    private static function queryTenant(Request $request, array $user): string
    {
        $raw = $request->query['tenantId'] ?? null;
        if (!is_string($raw) || $raw === '') {
            throw new HttpError(400, 'tenant_id_required');
        }
        Support::assertTenantScope($user, $raw);
        return $raw;
    }

    /** @param array<string, mixed> $user */
    private static function bodyTenant(Request $request, array $user, string $deniedCode = 'tenant_access_denied'): string
    {
        return Support::requireTenant($request, $user, true, $deniedCode);
    }

    /** @param array<string, mixed> $user */
    private static function optionalTenant(Request $request, array $user): string
    {
        $raw = $request->query['tenantId'] ?? ($user['tenantId'] ?? null);
        if (!is_string($raw) || $raw === '') {
            return '';
        }
        Support::assertTenantScope($user, $raw);
        return $raw;
    }

    /**
     * Hours routes that accept a session tenant when no query tenant is given.
     *
     * @param array<string, mixed> $user
     */
    private static function hoursTenant(Request $request, array $user): string
    {
        $tenantId = self::optionalTenant($request, $user);
        if ($tenantId === '') {
            throw new HttpError(400, 'tenant_id_required');
        }
        return $tenantId;
    }

    /** @param array<string, mixed> $user */
    private static function actorId(array $user): string
    {
        return (string) ($user['id'] ?? '');
    }

    /** @param array<string, mixed> $user */
    private static function ownEmployee(array $user, string $tenantId): string
    {
        return Support::requireEmployee($user, $tenantId);
    }

    /** @param array<string, mixed> $user */
    private static function actorBranch(Store $store, array $user, string $tenantId): ?string
    {
        $identity = (string) ($user['employeeId'] ?? $user['id'] ?? '');
        return $identity === '' ? null : $store->employeeBranch($tenantId, $identity);
    }

    /** @param array<string, mixed> $user */
    private static function assertBranch(Store $store, array $user, string $tenantId, ?string $target): void
    {
        Support::assertBranchAllowed($user, self::actorBranch($store, $user, $tenantId), $target);
    }

    private static function hours(Store $store, string $tenantId): array
    {
        return $store->assertHoursSupported($tenantId);
    }

    /** @return array{0: string, 1: string} */
    private static function dateRange(Request $request): array
    {
        $from = $request->query['from'] ?? null;
        $to = $request->query['to'] ?? null;
        if (!Support::isDate($from) || !Support::isDate($to)
            || (string) $from > (string) $to
            || Support::daysBetween((string) $from, (string) $to) > 366) {
            throw new HttpError(400, 'invalid_date_range');
        }
        return [(string) $from, (string) $to];
    }

    private static function jsonNumber(mixed $value): ?float
    {
        if ((is_int($value) || is_float($value)) && is_finite((float) $value)) {
            return (float) $value;
        }
        return null;
    }

    private static function numericValue(mixed $value): ?float
    {
        $number = self::jsonNumber($value);
        if ($number !== null) {
            return $number;
        }
        return is_string($value) && is_numeric($value) && is_finite((float) $value) ? (float) $value : null;
    }

    /** @return array{0: int, 1: int} */
    private static function rangeBounds(string $from, string $to): array
    {
        return [
            (new \DateTimeImmutable($from . 'T00:00:00Z'))->getTimestamp() * 1000,
            (new \DateTimeImmutable(Support::shiftDate($to, 1) . 'T00:00:00Z'))->getTimestamp() * 1000
        ];
    }

    /**
     * @param list<array<string, mixed>> $entries
     * @return list<array<string, mixed>>
     */
    private static function entriesInRange(array $entries, string $from, string $to): array
    {
        [$start, $end] = self::rangeBounds($from, $to);
        return array_values(array_filter($entries, static function (array $entry) use ($start, $end): bool {
            $ms = Support::parseInstant($entry['clockIn'] ?? null);
            return $ms !== null && $ms >= $start && $ms < $end;
        }));
    }

    /** @param array<string, mixed> $entry */
    private static function serializeEntry(array $entry, bool $mayViewPay): array
    {
        $keys = [
            'id', 'employeeId', 'employeeName', 'branchId', 'clockIn', 'clockOut',
            'breakMinutes', 'notes', 'status', 'approvedBy', 'approvedAt',
            'overtimeMinutes', 'overtimeStatus', 'overtimeRequestedAt',
            'overtimeReviewedBy', 'overtimeReviewedAt', 'payType', 'payRateMinor',
            'payPeriod', 'currency', 'clockInLat', 'clockInLng', 'clockInDistanceMeters',
            'clockSource', 'scheduleId', 'scheduledStart', 'scheduledEnd',
            'lateMinutes', 'earlyMinutes', 'reviewStatus'
        ];
        $result = [];
        foreach ($keys as $key) {
            if (array_key_exists($key, $entry)) {
                $result[$key] = $entry[$key];
            }
        }
        $result['clockInLocationVerification'] =
            isset($entry['clockInLat'], $entry['clockInLng']) ? 'unverified' : 'not_provided';
        $hours = Support::hours($entry['clockIn'] ?? null, $entry['clockOut'] ?? null, (int) ($entry['breakMinutes'] ?? 0));
        $overtimeMinutes = (int) ($entry['overtimeMinutes'] ?? 0);
        $overtimeHours = ($entry['overtimeStatus'] ?? null) === 'approved'
            ? min($hours ?? 0, round($overtimeMinutes / 60, 2))
            : 0;
        $result['hours'] = $hours;
        $result['regularHours'] = $hours === null ? null : round(($hours - $overtimeHours) * 100) / 100;
        $result['overtimeHours'] = $overtimeHours;
        $result['grossPayMinor'] = $mayViewPay && $hours !== null && ($entry['payType'] ?? null) === 'hourly'
            ? (int) round($hours * (int) ($entry['payRateMinor'] ?? 0))
            : null;
        unset($result['payType'], $result['payPeriod']);
        if (!$mayViewPay) {
            unset($result['payRateMinor'], $result['currency']);
        }
        return $result;
    }

    /** @param array<string, mixed> $schedule */
    private static function serializeSchedule(array $schedule): array
    {
        $days = Support::safeJson($schedule['daysJson'] ?? '[]');
        return [
            'id' => $schedule['id'] ?? null,
            'tenantId' => $schedule['tenantId'] ?? null,
            'branchId' => $schedule['branchId'] ?? null,
            'employeeId' => $schedule['employeeId'] ?? null,
            'name' => $schedule['name'] ?? '',
            'days' => array_values(array_filter($days, static fn(mixed $day): bool => is_string($day))),
            'startTime' => $schedule['startTime'] ?? '',
            'endTime' => $schedule['endTime'] ?? '',
            'color' => $schedule['color'] ?? null,
            'active' => (int) ($schedule['active'] ?? 0) === 1,
            'effectiveDate' => $schedule['effectiveDate'] ?? null,
            'createdAt' => $schedule['createdAt'] ?? '',
            'updatedAt' => $schedule['updatedAt'] ?? ''
        ];
    }

    /** @param array<string, mixed> $swap */
    private static function serializeSwap(array $swap): array
    {
        return [
            'id' => $swap['id'] ?? null,
            'tenantId' => $swap['tenantId'] ?? null,
            'branchId' => $swap['branchId'] ?? null,
            'scheduleId' => $swap['scheduleId'] ?? null,
            'fromEmployeeId' => $swap['fromEmployeeId'] ?? null,
            'toEmployeeId' => $swap['toEmployeeId'] ?? null,
            'effectiveDate' => $swap['effectiveDate'] ?? null,
            'reason' => $swap['reason'] ?? '',
            'status' => $swap['status'] ?? 'requested',
            'requestedBy' => $swap['requestedBy'] ?? null,
            'reviewedBy' => $swap['reviewedBy'] ?? null,
            'reviewedAt' => $swap['reviewedAt'] ?? null,
            'createdAt' => $swap['createdAt'] ?? '',
            'updatedAt' => $swap['updatedAt'] ?? ''
        ];
    }

    /** @param array<string, mixed> $review */
    private static function serializeReview(array $review): array
    {
        return [
            'id' => $review['id'] ?? null,
            'tenantId' => $review['tenantId'] ?? null,
            'branchId' => $review['branchId'] ?? null,
            'employeeId' => $review['employeeId'] ?? null,
            'employeeName' => $review['employeeName'] ?? null,
            'entryId' => $review['entryId'] ?? null,
            'kind' => $review['kind'] ?? null,
            'clockIn' => $review['clockIn'] ?? null,
            'clockOut' => $review['clockOut'] ?? null,
            'breakMinutes' => (int) ($review['breakMinutes'] ?? 0),
            'reason' => $review['reason'] ?? '',
            'status' => $review['status'] ?? 'requested',
            'requestedBy' => $review['requestedBy'] ?? null,
            'reviewedBy' => $review['reviewedBy'] ?? null,
            'reviewedAt' => $review['reviewedAt'] ?? null,
            'createdAt' => $review['createdAt'] ?? '',
            'updatedAt' => $review['updatedAt'] ?? ''
        ];
    }

    /** @param array<string, mixed> $employee */
    private static function serializeEmployee(array $employee, bool $mayViewPay, bool $mayViewVerification): array
    {
        if ($mayViewPay) {
            $result = [
                'id' => $employee['id'] ?? null,
                'branchId' => $employee['branchId'] ?? null,
                'name' => $employee['name'] ?? '',
                'role' => $employee['role'] ?? 'staff',
                'payType' => $employee['payType'] ?? null,
                'payPeriod' => $employee['payPeriod'] ?? null,
                'payRateMinor' => (int) ($employee['payRateMinor'] ?? 0),
                'currency' => $employee['currency'] ?? null,
                'active' => (int) ($employee['active'] ?? 0) === 1
            ];
        } else {
            $result = [
                'id' => $employee['id'] ?? null,
                'branchId' => $employee['branchId'] ?? null,
                'name' => $employee['name'] ?? '',
                'role' => $employee['role'] ?? 'staff',
                'active' => (int) ($employee['active'] ?? 0) === 1
            ];
        }
        if ($mayViewVerification) {
            $email = $employee['verificationEmail'] ?? null;
            if (is_string($email) && $email !== '') {
                $result['email'] = $email;
            }
            $result['emailVerified'] = !empty($employee['emailVerifiedAt']);
            $result['verificationSentAt'] = $employee['verificationSentAt'] ?? null;
            $result['verificationExpiresAt'] = $employee['verificationExpiresAt'] ?? null;
            $result['verificationError'] = $employee['verificationError'] ?? null;
        }
        return $result;
    }

    /** @return array{hash: string, salt: string, lookupHash: string} */
    private static function pinCredentials(string $tenantId, string $pin): array
    {
        try {
            $credentials = Pin::credentials($pin);
            return [
                'hash' => $credentials['hash'],
                'salt' => $credentials['salt'],
                'lookupHash' => Pin::lookupHash($tenantId, $pin)
            ];
        } catch (HttpError) {
            throw new HttpError(503, 'employee_login_unavailable');
        }
    }

    private static function assertPinAvailable(): void
    {
        try {
            Pin::pepper();
        } catch (HttpError) {
            throw new HttpError(503, 'employee_login_unavailable');
        }
    }

    private static function requestBase(Request $request): string
    {
        return (Headers::isHttps() ? 'https' : 'http') . '://' . (string) ($request->header('host') ?? 'localhost');
    }

    /**
     * @return array{sent: bool, error: string|null}
     */
    private static function startVerification(
        Store $store,
        Request $request,
        ?PDO $pdo,
        string $tenantId,
        string $employeeId,
        string $email
    ): array {
        if ($pdo !== null) {
            RateLimit::hit($pdo, 'employee-verification', $tenantId . ':' . $employeeId, 3, 3600, 'verification_email_rate_limited');
            RateLimit::hit($pdo, 'employee-verification-daily', $tenantId . ':' . $employeeId, 10, 86400, 'verification_email_rate_limited');
            RateLimit::hit($pdo, 'employee-verification-ip', (string) ($request->header('cf-connecting-ip') ?? 'unknown'), 30, 3600, 'verification_email_rate_limited');
        }
        $token = Password::randomToken(32);
        $now = Support::now();
        $expiresAt = Support::timestamp((Support::parseInstant($now) ?? 0) + 86_400_000);
        $store->upsertVerification([
            'employeeId' => $employeeId,
            'tenantId' => $tenantId,
            'email' => $email,
            'tokenHash' => hash('sha256', $token),
            'expiresAt' => $expiresAt,
            'sentAt' => $now,
            'verifiedAt' => null,
            'lastError' => null,
            'sendCount' => 1,
            'createdAt' => $now,
            'updatedAt' => $now
        ]);

        if (!Mailer::deliveryConfigured()) {
            $verifiedAt = Support::now();
            $store->updateVerification($tenantId, $employeeId, [
                'verifiedAt' => $verifiedAt,
                'lastError' => null,
                'updatedAt' => $verifiedAt
            ]);
            return ['sent' => true, 'error' => null];
        }

        $tenant = $store->tenant($tenantId) ?? [];
        $employee = $store->employee($tenantId, $employeeId) ?? [];
        $base = Config::get('APP_BASE_URL');
        $base = $base !== '' ? rtrim($base, '/') : self::requestBase($request);
        $link = $base . '/api/workforce/verify-email?token=' . rawurlencode($token);
        $message = Mailer::verificationEmail(
            $email,
            (string) ($employee['name'] ?? ''),
            $link,
            (string) ($tenant['name'] ?? 'your business'),
            (string) ($tenant['defaultLanguage'] ?? ($tenant['default_language'] ?? 'en'))
        );
        $delivery = Mailer::send($message);
        if (($delivery['sent'] ?? false) !== true) {
            $error = (string) ($delivery['error'] ?? 'email_send_failed');
            $store->updateVerification($tenantId, $employeeId, ['lastError' => $error, 'updatedAt' => Support::now()]);
            return ['sent' => false, 'error' => $error];
        }
        $store->updateVerification($tenantId, $employeeId, ['lastError' => null, 'updatedAt' => Support::now()]);
        return ['sent' => true, 'error' => null];
    }

    /* ------------------------------------------------------------------ *
     * Own time and clock
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function myTime(Store $store, array $user): ApiResult
    {
        $tenantId = (string) ($user['tenantId'] ?? '');
        $employeeId = self::ownEmployee($user, $tenantId);
        $entry = $store->openEntry($tenantId, $employeeId);
        return ApiResult::ok([
            'success' => true,
            'entry' => $entry === null ? null : self::myTimeFields($entry)
        ]);
    }

    /** @param array<string, mixed> $entry */
    private static function myTimeFields(array $entry): array
    {
        $keys = [
            'id', 'clockIn', 'breakMinutes', 'breakStartedAt', 'status', 'clockSource',
            'scheduleId', 'scheduledStart', 'scheduledEnd', 'lateMinutes', 'earlyMinutes',
            'overtimeMinutes', 'overtimeStatus', 'overtimeRequestedAt'
        ];
        $result = [];
        foreach ($keys as $key) {
            if (array_key_exists($key, $entry)) {
                $result[$key] = $entry[$key];
            }
        }
        return $result;
    }

    /** @param array<string, mixed> $user */
    private static function myTimeHistory(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::optionalTenant($request, $user);
        $employeeId = self::ownEmployee($user, $tenantId);
        self::hours($store, $tenantId);
        [$from, $to] = self::dateRange($request);
        $entries = self::entriesInRange($store->entries($tenantId), $from, $to);
        $entries = array_values(array_filter($entries, static function (array $entry) use ($employeeId): bool {
            return ($entry['employeeId'] ?? null) === $employeeId && ($entry['clockOut'] ?? null) !== null;
        }));
        $result = [];
        foreach ($entries as $entry) {
            $row = self::myTimeFields($entry);
            unset($row['overtimeRequestedAt'], $row['breakStartedAt']);
            $row['branchId'] = $entry['branchId'] ?? null;
            $row['clockOut'] = $entry['clockOut'] ?? null;
            $row['reviewStatus'] = $entry['reviewStatus'] ?? null;
            $row['lateMinutes'] = (int) ($entry['lateMinutes'] ?? 0);
            $row['earlyMinutes'] = (int) ($entry['earlyMinutes'] ?? 0);
            $row['hours'] = Support::hours($entry['clockIn'] ?? null, $entry['clockOut'] ?? null, (int) ($entry['breakMinutes'] ?? 0));
            $result[] = $row;
        }
        usort($result, static fn(array $a, array $b): int => strcmp((string) ($b['clockIn'] ?? ''), (string) ($a['clockIn'] ?? '')));
        return ApiResult::ok(['success' => true, 'entries' => array_slice($result, 0, 250)]);
    }

    /** @param array<string, mixed> $user */
    private static function clock(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['role'] ?? null) === 'platform_admin') {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        $employeeId = self::ownEmployee($user, $tenantId);
        $store->assertWritable($tenantId);
        $action = (string) ($body['action'] ?? '');
        if (!in_array($action, ['clock_in', 'clock_out', 'start_break', 'end_break'], true)) {
            throw new HttpError(400, 'invalid_clock_action');
        }
        $active = $store->openEntry($tenantId, $employeeId);
        $nowMs = (int) round(microtime(true) * 1000);
        $stamp = Support::timestamp($nowMs);

        if ($action === 'clock_in') {
            if ($active !== null) {
                throw new HttpError(409, 'shift_already_open');
            }
            $tenant = $store->tenant($tenantId) ?? [];
            $clientLat = self::jsonNumber($body['lat'] ?? null);
            $clientLng = self::jsonNumber($body['lng'] ?? null);
            $tenantLat = self::numericValue($tenant['locationLat'] ?? null);
            $tenantLng = self::numericValue($tenant['locationLng'] ?? null);
            $distance = GeoFence::measureUnverifiedDistance(
                $clientLat,
                $clientLng,
                $tenantLat,
                $tenantLng,
                $tenant['requireLocationForShift'] ?? 0
            );
            $locationEnabled = (int) ($tenant['requireLocationForShift'] ?? 0) === 1
                && GeoFence::isValidCoordinate($tenantLat, $tenantLng);
            if (!$locationEnabled || $distance === null) {
                $clientLat = null;
                $clientLng = null;
            }
            $locationVerification = $distance === null ? 'not_provided' : 'unverified';
            $hoursContext = $store->hoursTenant($tenantId);
            $markers = [
                'scheduleId' => null, 'scheduledStart' => null, 'scheduledEnd' => null,
                'lateMinutes' => 0, 'earlyMinutes' => 0
            ];
            if (($hoursContext['businessType'] ?? null) === 'supermarket') {
                $localDate = ScheduleMath::calendarDate($stamp, $hoursContext['timeZone']);
                $branchId = Support::optionalId($body['branchId'] ?? null) ?? self::actorBranch($store, $user, $tenantId);
                $schedule = self::resolveSchedule($store, $tenantId, $employeeId, $branchId, $localDate);
                $markers = ScheduleMath::computeScheduleMarkers($schedule, $stamp, null, $localDate, $hoursContext['timeZone']);
            }
            $employee = $store->employee($tenantId, $employeeId);
            if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
                throw new HttpError(403, 'employee_account_required');
            }
            $entryId = Support::id();
            $store->insertEntry([
                'id' => $entryId,
                'tenantId' => $tenantId,
                'employeeId' => $employeeId,
                'branchId' => Support::optionalId($body['branchId'] ?? null),
                'clockIn' => $stamp,
                'clockOut' => null,
                'breakMinutes' => 0,
                'breakStartedAt' => null,
                'notes' => '',
                'status' => 'open',
                'payType' => $employee['payType'] ?? null,
                'payRateMinor' => $employee['payRateMinor'] ?? null,
                'payPeriod' => $employee['payPeriod'] ?? null,
                'currency' => $employee['currency'] ?? null,
                'clockInLat' => $clientLat,
                'clockInLng' => $clientLng,
                'clockInDistanceMeters' => $distance,
                'clockSource' => Support::parseClockSource($body['source'] ?? null),
                'scheduleId' => $markers['scheduleId'],
                'scheduledStart' => $markers['scheduledStart'],
                'scheduledEnd' => $markers['scheduledEnd'],
                'lateMinutes' => $markers['lateMinutes'],
                'earlyMinutes' => $markers['earlyMinutes'],
                'createdAt' => $stamp,
                'updatedAt' => $stamp
            ]);
            $store->auditEvent($tenantId, self::actorId($user), 'time.clock_in', 'time_entry', $entryId, [
                'at' => $stamp, 'lat' => $clientLat, 'lng' => $clientLng,
                'distanceMeters' => $distance, 'locationVerification' => $locationVerification
            ]);
            return ApiResult::ok([
                'success' => true, 'action' => $action, 'entryId' => $entryId,
                'timestamp' => $stamp, 'distanceMeters' => $distance,
                'locationVerification' => $locationVerification
            ], 201);
        }

        if ($active === null) {
            throw new HttpError(409, 'no_open_shift');
        }
        $entryId = (string) ($active['id'] ?? '');
        if ($action === 'start_break') {
            if (!empty($active['breakStartedAt'])) {
                throw new HttpError(409, 'break_in_progress');
            }
            $store->updateEntry($tenantId, $entryId, ['breakStartedAt' => $stamp, 'updatedAt' => $stamp]);
            $store->auditEvent($tenantId, self::actorId($user), 'time.break_started', 'time_entry', $entryId, ['at' => $stamp]);
            return ApiResult::ok(['success' => true, 'action' => $action, 'timestamp' => $stamp]);
        }
        if ($action === 'end_break') {
            $started = Support::parseInstant($active['breakStartedAt'] ?? null);
            if ($started === null) {
                throw new HttpError(409, 'no_break_in_progress');
            }
            $minutes = max(1, (int) ceil(($nowMs - $started) / 60_000));
            $store->updateEntry($tenantId, $entryId, [
                'breakMinutes' => (int) ($active['breakMinutes'] ?? 0) + $minutes,
                'breakStartedAt' => null,
                'updatedAt' => $stamp
            ]);
            $store->auditEvent($tenantId, self::actorId($user), 'time.break_ended', 'time_entry', $entryId, ['at' => $stamp, 'minutes' => $minutes]);
            return ApiResult::ok(['success' => true, 'action' => $action, 'breakMinutesAdded' => $minutes, 'timestamp' => $stamp]);
        }
        if (!empty($active['breakStartedAt'])) {
            throw new HttpError(409, 'break_must_end_first');
        }
        $notes = is_string($body['notes'] ?? null) ? mb_substr($body['notes'], 0, 500) : '';
        $earlyMinutes = 0;
        $hoursContext = $store->hoursTenant($tenantId);
        if (($hoursContext['businessType'] ?? null) === 'supermarket') {
            $scheduledEnd = Support::parseInstant($active['scheduledEnd'] ?? null);
            if ($scheduledEnd !== null) {
                $earlyMinutes = max(0, (int) floor(($scheduledEnd - $nowMs) / 60_000));
            } else {
                $localDate = ScheduleMath::calendarDate((string) ($active['clockIn'] ?? $stamp), $hoursContext['timeZone']);
                $branchId = is_string($active['branchId'] ?? null) ? $active['branchId'] : self::actorBranch($store, $user, $tenantId);
                $schedule = self::resolveSchedule($store, $tenantId, $employeeId, $branchId, $localDate);
                $markers = ScheduleMath::computeScheduleMarkers($schedule, (string) ($active['clockIn'] ?? $stamp), $stamp, $localDate, $hoursContext['timeZone']);
                $earlyMinutes = $markers['earlyMinutes'];
            }
        }
        $store->updateEntry($tenantId, $entryId, [
            'clockOut' => $stamp,
            'notes' => $notes,
            'status' => 'submitted',
            'earlyMinutes' => $earlyMinutes,
            'updatedAt' => $stamp
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'time.clock_out', 'time_entry', $entryId, ['at' => $stamp, 'earlyMinutes' => $earlyMinutes]);
        return ApiResult::ok(['success' => true, 'action' => $action, 'entryId' => $entryId, 'timestamp' => $stamp, 'earlyMinutes' => $earlyMinutes]);
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function resolveSchedule(Store $store, string $tenantId, string $employeeId, ?string $branchId, string $date): ?array
    {
        $schedules = array_values(array_filter($store->schedules($tenantId), static function (array $row) use ($employeeId, $branchId, $date): bool {
            if ((int) ($row['active'] ?? 0) !== 1) {
                return false;
            }
            if (!empty($row['employeeId']) && $row['employeeId'] !== $employeeId) {
                return false;
            }
            if (!empty($row['branchId']) && $row['branchId'] !== $branchId) {
                return false;
            }
            return empty($row['effectiveDate']) || $row['effectiveDate'] === $date;
        }));
        return ScheduleMath::resolveSchedule($schedules, $employeeId, $branchId, $date);
    }

    /* ------------------------------------------------------------------ *
     * Employees, PIN and verification
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function employeesList(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::queryTenant($request, $user);
        $mayViewPay = Support::canViewPay((string) ($user['role'] ?? ''));
        $mayViewVerification = Support::canViewVerification((string) ($user['role'] ?? ''));
        $employees = array_map(
            fn(array $employee): array => self::serializeEmployee($employee, $mayViewPay, $mayViewVerification),
            $store->employees($tenantId)
        );
        return ApiResult::ok(['success' => true, 'employees' => $employees]);
    }

    /** @param array<string, mixed> $user */
    private static function employeesCreate(Request $request, Store $store, array $user, ?PDO $pdo): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $store->assertEmployeeCapacity($tenantId);
        $pin = Support::assertPin($body['pin'] ?? null);
        $name = Support::bounded($body['name'] ?? null, 'employeeName', 2, 120);
        $role = (string) ($body['role'] ?? '');
        if (!in_array($role, ['manager', 'teamlead', 'cashier', 'staff'], true)) {
            throw new HttpError(400, 'invalid_employee_role');
        }
        $payType = (string) ($body['payType'] ?? '');
        if (!in_array($payType, ['hourly', 'salary'], true)) {
            throw new HttpError(400, 'invalid_pay_type');
        }
        $payRateMinor = Support::positiveIntegerOrZero($body['payRateMinor'] ?? null, 'payRateMinor');
        $payPeriod = $body['payPeriod'] ?? 'monthly';
        if (!is_string($payPeriod) || !in_array($payPeriod, ['weekly', 'biweekly', 'semimonthly', 'monthly', 'annual'], true)) {
            throw new HttpError(400, 'invalid_pay_period');
        }
        $currency = is_string($body['currency'] ?? null) && preg_match('/^[A-Z]{3}$/', $body['currency']) === 1
            ? $body['currency'] : 'USD';
        $workEmail = empty($body['email']) ? null : Support::email($body['email']);
        $credentials = self::pinCredentials($tenantId, $pin);
        if ($store->pinInUse($tenantId, $credentials['lookupHash'])) {
            throw new HttpError(409, 'pin_already_assigned');
        }
        $employeeId = Support::id();
        $now = Support::now();
        try {
            $store->insertEmployee([
                'id' => $employeeId,
                'tenantId' => $tenantId,
                'branchId' => Support::optionalId($body['branchId'] ?? null),
                'userId' => $employeeId,
                'userEmail' => $employeeId . '@employee.invalid',
                'name' => $name,
                'pinHash' => $credentials['hash'],
                'pinSalt' => $credentials['salt'],
                'pinLookupHash' => $credentials['lookupHash'],
                'role' => $role,
                'payType' => $payType,
                'payRateMinor' => $payRateMinor,
                'payPeriod' => $payPeriod,
                'currency' => $currency,
                'active' => 1,
                'createdAt' => $now,
                'updatedAt' => $now
            ]);
        } catch (\Throwable $error) {
            if ($store->pinInUse($tenantId, $credentials['lookupHash'])) {
                throw new HttpError(409, 'pin_already_assigned');
            }
            throw $error;
        }
        $store->auditEvent($tenantId, self::actorId($user), 'employee.created', 'employee', $employeeId, []);
        $verification = ['sent' => false, 'error' => null];
        if ($workEmail !== null) {
            $verification = self::startVerification($store, $request, $pdo, $tenantId, $employeeId, $workEmail);
        }
        $employee = [
            'id' => $employeeId, 'name' => $name, 'role' => $role, 'payType' => $payType,
            'payRateMinor' => $payRateMinor, 'payPeriod' => $payPeriod, 'currency' => $currency,
            'active' => true, 'branchId' => Support::optionalId($body['branchId'] ?? null),
            'emailVerified' => !Mailer::deliveryConfigured()
        ];
        if ($workEmail !== null) {
            $employee['email'] = $workEmail;
        }
        return ApiResult::ok([
            'success' => true,
            'employee' => $employee,
            'verificationSent' => $verification['sent'],
            'verificationError' => $verification['error']
        ], 201);
    }

    /** @param array<string, mixed> $user */
    private static function employeesUpdate(Request $request, Store $store, array $user, string $employeeId, ?PDO $pdo): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $allowed = ['name' => 'name', 'active' => 'active', 'branchId' => 'branchId'];
        if (Support::isOwnerLevel((string) ($user['role'] ?? ''))) {
            $allowed += ['payType' => 'payType', 'payRateMinor' => 'payRateMinor', 'payPeriod' => 'payPeriod', 'currency' => 'currency'];
        }
        $fields = [];
        foreach ($allowed as $key => $field) {
            if (!array_key_exists($key, $body)) {
                continue;
            }
            $value = $body[$key];
            if ($key === 'active') {
                if (!is_bool($value)) {
                    throw new HttpError(400, 'invalid_field', ['field' => 'active']);
                }
                $value = $value ? 1 : 0;
            } elseif ($key === 'payRateMinor') {
                $value = Support::positiveIntegerOrZero($value, 'payRateMinor');
            } elseif ($key === 'payType') {
                if (!in_array((string) $value, ['hourly', 'salary'], true)) {
                    throw new HttpError(400, 'invalid_pay_type');
                }
            } elseif ($key === 'payPeriod') {
                if (!in_array((string) $value, ['weekly', 'biweekly', 'semimonthly', 'monthly', 'annual'], true)) {
                    throw new HttpError(400, 'invalid_pay_period');
                }
            } elseif ($key === 'currency') {
                if (!is_string($value) || preg_match('/^[A-Z]{3}$/', $value) !== 1) {
                    throw new HttpError(400, 'invalid_currency');
                }
            } elseif ($key === 'branchId') {
                $value = Support::optionalId($value);
            } else {
                $value = Support::bounded($value, 'employeeName', 2, 120);
            }
            $fields[$field] = $value;
        }
        if ($fields === []) {
            throw new HttpError(400, 'no_employee_fields');
        }
        $existing = $store->employee($tenantId, $employeeId);
        if ($existing === null) {
            throw new HttpError(404, 'employee_not_found');
        }
        $fields['updatedAt'] = Support::now();
        $store->updateEmployee($tenantId, $employeeId, $fields);
        $userFields = [];
        if (array_key_exists('active', $body)) {
            $userFields['active'] = $body['active'] ? 1 : 0;
        }
        if (array_key_exists('name', $body)) {
            $userFields['name'] = Support::bounded($body['name'], 'employeeName', 2, 120);
        }
        if ($userFields !== []) {
            $store->updateUser($tenantId, (string) ($existing['userId'] ?? $employeeId), $userFields);
        }
        $verification = null;
        if (array_key_exists('email', $body)) {
            $workEmail = empty($body['email']) ? null : Support::email($body['email']);
            if ($workEmail === null) {
                $store->deleteVerification($tenantId, $employeeId);
            } else {
                $verification = self::startVerification($store, $request, $pdo, $tenantId, $employeeId, $workEmail);
            }
        }
        $store->auditEvent($tenantId, self::actorId($user), 'employee.updated', 'employee', $employeeId, $body);
        return ApiResult::ok([
            'success' => true,
            'verificationSent' => $verification === null ? null : $verification['sent'],
            'verificationError' => $verification === null ? null : $verification['error']
        ]);
    }

    /** @param array<string, mixed> $user */
    private static function employeesDelete(Request $request, Store $store, array $user, string $employeeId): ApiResult
    {
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        if ($store->employee($tenantId, $employeeId) === null) {
            throw new HttpError(404, 'employee_not_found');
        }
        $store->deleteEmployee($tenantId, $employeeId);
        $store->auditEvent($tenantId, self::actorId($user), 'employee.deleted', 'employee', $employeeId, []);
        return ApiResult::ok(['success' => true, 'deleted' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function pinReset(Request $request, Store $store, array $user, string $employeeId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        self::assertPinAvailable();
        $employee = $store->employee($tenantId, $employeeId);
        if ($employee === null) {
            throw new HttpError(404, 'employee_not_found');
        }
        $userId = (string) ($employee['userId'] ?? $employeeId);
        $now = Support::now();
        if (($body['disable'] ?? false) === true) {
            $store->updateEmployee($tenantId, $employeeId, [
                'pinLookupHash' => Pin::lookupHash($tenantId, 'disabled:' . Password::randomToken(8)),
                'active' => 0,
                'updatedAt' => $now
            ]);
            $store->updateUser($tenantId, $userId, ['active' => 0]);
            $store->auditEvent($tenantId, self::actorId($user), 'employee.pin_disabled', 'employee', $employeeId, []);
            return ApiResult::ok(['success' => true, 'disabled' => true]);
        }
        $rawPin = $body['pin'] ?? '';
        $pin = Support::assertPin(is_scalar($rawPin) ? (string) $rawPin : $rawPin);
        $credentials = self::pinCredentials($tenantId, $pin);
        if ($store->pinInUse($tenantId, $credentials['lookupHash'], $employeeId)) {
            throw new HttpError(409, 'pin_already_assigned');
        }
        $store->updateEmployee($tenantId, $employeeId, [
            'pinHash' => $credentials['hash'],
            'pinSalt' => $credentials['salt'],
            'pinLookupHash' => $credentials['lookupHash'],
            'failedPinAttempts' => 0,
            'pinLockedUntil' => null,
            'updatedAt' => $now
        ]);
        $store->updateUser($tenantId, $userId, [
            'passwordHash' => $credentials['hash'],
            'passwordSalt' => $credentials['salt']
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'employee.pin_reset', 'employee', $employeeId, []);
        return ApiResult::ok(['success' => true, 'pinReset' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function verificationGet(Request $request, Store $store, array $user, string $employeeId): ApiResult
    {
        $tenantId = self::queryTenant($request, $user);
        $record = $store->verification($tenantId, $employeeId);
        return ApiResult::ok([
            'success' => true,
            'verification' => $record === null ? null : [
                'employeeId' => $record['employeeId'] ?? $employeeId,
                'email' => $record['email'] ?? null,
                'emailVerified' => !empty($record['verifiedAt']),
                'verifiedAt' => $record['verifiedAt'] ?? null,
                'sentAt' => $record['sentAt'] ?? null,
                'expiresAt' => $record['expiresAt'] ?? null,
                'sendCount' => (int) ($record['sendCount'] ?? 0),
                'lastError' => $record['lastError'] ?? null
            ]
        ]);
    }

    /** @param array<string, mixed> $user */
    private static function verificationSend(Request $request, Store $store, array $user, string $employeeId, ?PDO $pdo): ApiResult
    {
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $employee = $store->employee($tenantId, $employeeId);
        if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
            throw new HttpError(404, 'employee_not_found');
        }
        $existing = $store->verification($tenantId, $employeeId);
        $body = $request->jsonBody();
        $email = empty($body['email'])
            ? ($existing['email'] ?? null)
            : Support::email($body['email']);
        if (!is_string($email) || $email === '') {
            throw new HttpError(400, 'work_email_required');
        }
        $result = self::startVerification($store, $request, $pdo, $tenantId, $employeeId, $email);
        if (!$result['sent']) {
            throw new HttpError(502, 'email_send_failed');
        }
        $store->auditEvent($tenantId, self::actorId($user), 'employee.verification_sent', 'employee', $employeeId, ['email' => $email]);
        return ApiResult::ok(['success' => true, 'sent' => true]);
    }

    /* ------------------------------------------------------------------ *
     * Time entries, approvals and payroll
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function timeEntries(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::queryTenant($request, $user);
        [$from, $to] = self::dateRange($request);
        $hoursContext = $store->hoursTenant($tenantId);
        $entries = self::entriesInRange($store->entries($tenantId), $from, $to);
        if (($hoursContext['businessType'] ?? null) === 'supermarket') {
            $requestedBranch = $request->query['branchId'] ?? null;
            if (is_string($requestedBranch) && $requestedBranch !== '') {
                $branchId = Support::optionalId($requestedBranch);
                self::assertBranch($store, $user, $tenantId, $branchId);
                $entries = array_values(array_filter($entries, static fn(array $entry): bool =>
                    ($entry['branchId'] ?? null) === $branchId));
            } elseif (!Support::isOwnerLevel((string) ($user['role'] ?? ''))) {
                $branchId = self::actorBranch($store, $user, $tenantId);
                $entries = array_values(array_filter($entries, static fn(array $entry): bool =>
                    ($entry['branchId'] ?? null) === ($branchId ?? null)));
            }
        }
        usort($entries, static fn(array $a, array $b): int => strcmp((string) ($b['clockIn'] ?? ''), (string) ($a['clockIn'] ?? '')));
        $mayViewPay = Support::canViewPay((string) ($user['role'] ?? ''));
        $result = array_map(fn(array $entry): array => self::serializeEntry($entry, $mayViewPay), array_slice($entries, 0, 1000));
        return ApiResult::ok(['success' => true, 'entries' => $result]);
    }

    /** @param array<string, mixed> $user */
    private static function timeEntryAudit(Request $request, Store $store, array $user, string $entryId): ApiResult
    {
        $tenantId = self::hoursTenant($request, $user);
        self::hours($store, $tenantId);
        $entry = $store->entry($tenantId, $entryId);
        if ($entry === null) {
            throw new HttpError(404, 'time_entry_not_found');
        }
        self::assertBranch($store, $user, $tenantId, $entry['branchId'] ?? null);
        return ApiResult::ok(['success' => true, 'audit' => $store->audit($tenantId, $entryId)]);
    }

    /** @param array<string, mixed> $user */
    private static function timeEntryUpdate(Request $request, Store $store, array $user, string $entryId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $reason = Support::bounded($body['reason'] ?? null, 'correctionReason', 5, 500);
        $existing = $store->entry($tenantId, $entryId);
        if ($existing === null || !in_array($existing['status'] ?? null, ['submitted', 'rejected'], true)) {
            throw new HttpError(404, 'time_entry_not_found');
        }
        $clockInMs = Support::parseInstant($body['clockIn'] ?? ($existing['clockIn'] ?? null));
        $clockOutRaw = array_key_exists('clockOut', $body) ? $body['clockOut'] : ($existing['clockOut'] ?? null);
        $clockOutMs = $clockOutRaw === null ? null : Support::parseInstant($clockOutRaw);
        if ($clockInMs === null || ($clockOutRaw !== null && $clockOutMs === null)
            || ($clockOutMs !== null && $clockOutMs <= $clockInMs)) {
            throw new HttpError(400, 'invalid_time_interval');
        }
        $breakMinutes = array_key_exists('breakMinutes', $body)
            ? Support::positiveIntegerOrZero($body['breakMinutes'], 'breakMinutes')
            : (int) ($existing['breakMinutes'] ?? 0);
        if ($clockOutMs !== null && $breakMinutes > intdiv($clockOutMs - $clockInMs, 60_000)) {
            throw new HttpError(400, 'break_exceeds_shift');
        }
        $previous = [
            'clockIn' => $existing['clockIn'] ?? null,
            'clockOut' => $existing['clockOut'] ?? null,
            'breakMinutes' => (int) ($existing['breakMinutes'] ?? 0),
            'status' => $existing['status'] ?? null
        ];
        $updated = [
            'clockIn' => Support::timestamp($clockInMs),
            'clockOut' => $clockOutMs === null ? null : Support::timestamp($clockOutMs),
            'breakMinutes' => $breakMinutes
        ];
        $changed = $store->updateEntryWithStatus(
            $tenantId,
            $entryId,
            $updated + [
                'status' => $clockOutMs === null ? 'open' : 'submitted',
                'updatedAt' => Support::now()
            ],
            ['submitted', 'rejected']
        );
        if ($changed === 0) {
            throw new HttpError(409, 'time_entry_changed');
        }
        $store->auditEvent(
            $tenantId,
            self::actorId($user),
            'time.corrected',
            'time_entry',
            $entryId,
            [],
            $reason,
            $previous,
            $updated
        );
        return ApiResult::ok(['success' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function timeEntryDelete(Request $request, Store $store, array $user, string $entryId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = is_string($body['tenantId'] ?? null)
            ? self::bodyTenant($request, $user)
            : self::optionalTenant($request, $user);
        $store->assertWritable($tenantId);
        if ($store->entry($tenantId, $entryId) === null) {
            throw new HttpError(404, 'time_entry_not_found');
        }
        $store->deleteEntry($tenantId, $entryId);
        $store->auditEvent($tenantId, self::actorId($user), 'time.deleted', 'time_entry', $entryId, []);
        return ApiResult::ok(['success' => true, 'deleted' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function overtimeRequest(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['role'] ?? null) === 'platform_admin' || ($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        $employeeId = self::ownEmployee($user, $tenantId);
        $store->assertWritable($tenantId);
        $minutes = Support::positiveIntegerOrZero($body['minutes'] ?? null, 'overtimeMinutes');
        if ($minutes < 15 || $minutes > 720) {
            throw new HttpError(400, 'invalid_overtime_duration');
        }
        $active = $store->openEntry($tenantId, $employeeId);
        if ($active === null) {
            throw new HttpError(409, 'shift_required');
        }
        $now = Support::now();
        $store->updateEntry($tenantId, (string) $active['id'], [
            'overtimeMinutes' => max((int) ($active['overtimeMinutes'] ?? 0), $minutes),
            'overtimeStatus' => 'requested',
            'overtimeRequestedAt' => $active['overtimeRequestedAt'] ?? $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'time.overtime_requested', 'time_entry', (string) $active['id'], ['minutes' => $minutes]);
        return ApiResult::ok(['success' => true, 'overtimeMinutes' => $minutes, 'overtimeStatus' => 'requested']);
    }

    /** @param array<string, mixed> $user */
    private static function overtimeReview(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        $store->assertWritable($tenantId);
        $entryId = $body['entryId'] ?? null;
        $decision = $body['decision'] ?? null;
        if (!is_string($entryId) || !in_array($decision, ['approved', 'rejected'], true)) {
            throw new HttpError(400, 'invalid_overtime_decision');
        }
        $entry = $store->entry($tenantId, $entryId);
        if ($entry === null || ($entry['overtimeStatus'] ?? null) !== 'requested') {
            throw new HttpError(404, 'overtime_request_not_found');
        }
        $now = Support::now();
        $store->updateEntry($tenantId, $entryId, [
            'overtimeStatus' => $decision,
            'overtimeReviewedBy' => self::actorId($user),
            'overtimeReviewedAt' => $now,
            'overtimeMinutes' => $decision === 'rejected' ? 0 : (int) ($entry['overtimeMinutes'] ?? 0),
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'time.overtime_' . $decision, 'time_entry', $entryId, []);
        return ApiResult::ok(['success' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function timesheetsApprove(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        $store->assertWritable($tenantId);
        $entryId = $body['entryId'] ?? null;
        $decision = $body['decision'] ?? null;
        if (!is_string($entryId) || !in_array($decision, ['approved', 'rejected'], true)) {
            throw new HttpError(400, 'invalid_approval_decision');
        }
        $entry = $store->entry($tenantId, $entryId);
        if ($entry === null || ($entry['status'] ?? null) !== 'submitted') {
            throw new HttpError(404, 'time_entry_not_found');
        }
        $now = Support::now();
        $store->updateEntry($tenantId, $entryId, [
            'status' => $decision,
            'approvedBy' => self::actorId($user),
            'approvedAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'time.' . $decision, 'time_entry', $entryId, []);
        return ApiResult::ok(['success' => true]);
    }

    /** @param array<string, mixed> $user */
    private static function payrollExport(Request $request, Store $store, array $user): never
    {
        $tenantId = self::queryTenant($request, $user);
        [$from, $to] = self::dateRange($request);
        $store->assertFeature($tenantId, 'reports');
        $hoursContext = $store->hoursTenant($tenantId);
        $entries = self::entriesInRange($store->entries($tenantId), $from, $to);
        $entries = array_values(array_filter($entries, static fn(array $entry): bool =>
            ($entry['status'] ?? null) === 'approved'));
        $requestedBranch = $request->query['branchId'] ?? null;
        if (($hoursContext['businessType'] ?? null) === 'supermarket' && is_string($requestedBranch) && $requestedBranch !== '') {
            // Cloudflare payroll filtering uses optionalId() only; it does not
            // apply the hours API's per-branch assertion here.
            $branchId = Support::optionalId($requestedBranch);
            $entries = array_values(array_filter($entries, static fn(array $entry): bool =>
                ($entry['branchId'] ?? null) === $branchId));
        }
        usort($entries, static function (array $a, array $b): int {
            $byName = strcmp((string) ($a['employeeName'] ?? ''), (string) ($b['employeeName'] ?? ''));
            return $byName !== 0 ? $byName : strcmp((string) ($a['clockIn'] ?? ''), (string) ($b['clockIn'] ?? ''));
        });
        $rows = [[
            'Employee', 'Role', 'Clock in (UTC)', 'Clock out (UTC)', 'Break minutes',
            'Regular hours', 'Overtime hours', 'Hours', 'Clock source', 'Late minutes',
            'Early minutes', 'Pay type', 'Configured rate (minor units)',
            'Gross pay (minor units)', 'Currency'
        ]];
        $count = 0;
        foreach (array_slice($entries, 0, 5000) as $entry) {
            $employee = $store->employee($tenantId, (string) ($entry['employeeId'] ?? ''));
            $hours = Support::hours($entry['clockIn'] ?? null, $entry['clockOut'] ?? null, (int) ($entry['breakMinutes'] ?? 0)) ?? 0;
            $overtimeHours = ($entry['overtimeStatus'] ?? null) === 'approved'
                ? min($hours, round((int) ($entry['overtimeMinutes'] ?? 0) / 60, 2))
                : 0;
            $regularHours = round(($hours - $overtimeHours) * 100) / 100;
            $payType = $entry['payType'] ?? ($employee['payType'] ?? '');
            $payRate = (int) ($entry['payRateMinor'] ?? ($employee['payRateMinor'] ?? 0));
            $gross = $payType === 'hourly' ? (int) round($hours * $payRate) : '';
            $rows[] = [
                (string) ($entry['employeeName'] ?? ''),
                (string) ($employee['role'] ?? ''),
                (string) ($entry['clockIn'] ?? ''),
                $entry['clockOut'] === null ? '' : (string) ($entry['clockOut'] ?? ''),
                (int) ($entry['breakMinutes'] ?? 0),
                $regularHours,
                $overtimeHours,
                $hours,
                (string) ($entry['clockSource'] ?? ''),
                (int) ($entry['lateMinutes'] ?? 0),
                (int) ($entry['earlyMinutes'] ?? 0),
                (string) $payType,
                $payRate,
                $gross,
                (string) ($entry['currency'] ?? ($employee['currency'] ?? ''))
            ];
            $count += 1;
        }
        $auditBranch = is_string($requestedBranch) && $requestedBranch !== '' ? $requestedBranch : null;
        $store->auditEvent($tenantId, self::actorId($user), 'time.payroll_exported', 'tenant', $tenantId, [
            'from' => $from, 'to' => $to, 'rows' => $count, 'branchId' => $auditBranch
        ]);
        $csv = [];
        foreach ($rows as $row) {
            $csv[] = implode(',', array_map([Support::class, 'csvCell'], $row));
        }
        $body = implode("\r\n", $csv);
        Headers::send();
        http_response_code(200);
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="time-export-' . $from . '-' . $to . '.csv"');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        header('Content-Length: ' . strlen($body));
        echo $body;
        exit;
    }

    /* ------------------------------------------------------------------ *
     * Invites
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function invitesList(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::queryTenant($request, $user);
        $invites = array_map(static function (array $row): array {
            return [
                'id' => $row['id'] ?? null,
                'employeeId' => $row['employeeId'] ?? null,
                'name' => $row['employeeName'] ?? ($row['inviteName'] ?? 'Team member'),
                'role' => $row['role'] ?? 'staff',
                'expiresAt' => $row['expiresAt'] ?? null,
                'requiresSetup' => (int) ($row['requiresSetup'] ?? 0) === 1,
                'usedAt' => $row['usedAt'] ?? null,
                'revoked' => (int) ($row['revoked'] ?? 0) === 1,
                'createdAt' => $row['createdAt'] ?? ''
            ];
        }, $store->invites($tenantId));
        return ApiResult::ok(['success' => true, 'invites' => $invites]);
    }

    /** @param array<string, mixed> $user */
    private static function invitesCreate(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $employeeId = null;
        $requiresSetup = 0;
        $previewName = '';
        $inviteRole = 'staff';
        if (is_string($body['employeeId'] ?? null) && $body['employeeId'] !== '') {
            $employee = $store->employee($tenantId, (string) $body['employeeId']);
            if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
                throw new HttpError(404, 'employee_not_found');
            }
            $employeeId = (string) $employee['id'];
            $previewName = (string) $employee['name'];
            $inviteRole = in_array($employee['role'] ?? null, ['admin', 'manager', 'teamlead', 'cashier', 'staff'], true)
                ? (string) $employee['role'] : 'staff';
        } else {
            $previewName = Support::bounded($body['name'] ?? null, 'employeeName', 2, 120);
            $role = (string) ($body['role'] ?? '');
            if (!in_array($role, ['manager', 'teamlead', 'cashier', 'staff'], true)) {
                throw new HttpError(400, 'invalid_employee_role');
            }
            $inviteRole = $role;
            $hasPin = is_string($body['pin'] ?? null) && preg_match('/^\d{6,8}$/', $body['pin']) === 1;
            $store->assertEmployeeCapacity($tenantId, true, 1);
            if ($hasPin) {
                $credentials = self::pinCredentials($tenantId, (string) $body['pin']);
                if ($store->pinInUse($tenantId, $credentials['lookupHash'])) {
                    throw new HttpError(409, 'pin_already_assigned');
                }
                $newEmployeeId = Support::id();
                $nowIso = Support::now();
                $store->insertEmployee([
                    'id' => $newEmployeeId,
                    'tenantId' => $tenantId,
                    'branchId' => null,
                    'userId' => $newEmployeeId,
                    'userEmail' => $newEmployeeId . '@employee.invalid',
                    'name' => $previewName,
                    'pinHash' => $credentials['hash'],
                    'pinSalt' => $credentials['salt'],
                    'pinLookupHash' => $credentials['lookupHash'],
                    'role' => $role,
                    'payType' => 'hourly',
                    'payRateMinor' => 0,
                    'payPeriod' => 'monthly',
                    'currency' => 'USD',
                    'active' => 1,
                    'createdAt' => $nowIso,
                    'updatedAt' => $nowIso
                ]);
                $store->auditEvent($tenantId, self::actorId($user), 'employee.invited', 'employee', $newEmployeeId, []);
                $employeeId = $newEmployeeId;
                $requiresSetup = 0;
            } else {
                $requiresSetup = 1;
            }
        }
        $token = Password::randomToken(32);
        $inviteId = Support::id();
        $now = Support::now();
        $expiresAt = Support::timestamp((Support::parseInstant($now) ?? 0) + 7 * 86_400_000);
        $store->insertInvite([
            'id' => $inviteId,
            'tenantId' => $tenantId,
            'employeeId' => $employeeId,
            'inviteName' => $previewName,
            'tokenHash' => hash('sha256', $token),
            'role' => $inviteRole,
            'expiresAt' => $expiresAt,
            'requiresSetup' => $requiresSetup,
            'createdBy' => self::actorId($user),
            'createdAt' => $now,
            'usedAt' => null,
            'revoked' => 0
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'invite.created', 'employee_invite', $inviteId, [
            'employeeId' => $employeeId, 'requiresSetup' => $requiresSetup === 1
        ]);
        $base = Config::get('APP_BASE_URL');
        $base = $base !== '' ? rtrim($base, '/') : self::requestBase($request);
        return ApiResult::ok([
            'success' => true,
            'invite' => [
                'id' => $inviteId,
                'token' => $token,
                'url' => $base . '/?invite=' . rawurlencode($token),
                'employeeId' => $employeeId,
                'name' => $previewName,
                'role' => $inviteRole,
                'expiresAt' => $expiresAt,
                'requiresSetup' => $requiresSetup === 1
            ]
        ], 201);
    }

    /** @param array<string, mixed> $user */
    private static function inviteAction(Request $request, Store $store, array $user, string $inviteId, string $action): ApiResult
    {
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        $invite = $store->invite($tenantId, $inviteId);
        if ($invite === null) {
            throw new HttpError(404, 'invite_not_found');
        }
        if ($action === 'revoke' || $action === '') {
            $store->updateInvite($tenantId, $inviteId, ['revoked' => 1]);
            $store->auditEvent($tenantId, self::actorId($user), 'invite.revoked', 'employee_invite', $inviteId, []);
            return ApiResult::ok(['success' => true, 'revoked' => true]);
        }
        if ($action === 'regenerate') {
            $token = Password::randomToken(32);
            $expiresAt = Support::timestamp((Support::parseInstant(Support::now()) ?? 0) + 7 * 86_400_000);
            $store->updateInvite($tenantId, $inviteId, [
                'tokenHash' => hash('sha256', $token),
                'expiresAt' => $expiresAt,
                'revoked' => 0,
                'usedAt' => null,
                'createdAt' => Support::now()
            ]);
            $base = Config::get('APP_BASE_URL');
            $base = $base !== '' ? rtrim($base, '/') : self::requestBase($request);
            $store->auditEvent($tenantId, self::actorId($user), 'invite.regenerated', 'employee_invite', $inviteId, []);
            return ApiResult::ok([
                'success' => true,
                'invite' => [
                    'id' => $inviteId,
                    'token' => $token,
                    'url' => $base . '/?invite=' . rawurlencode($token),
                    'expiresAt' => $expiresAt
                ]
            ]);
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    /** @param array<string, mixed> $user */
    private static function inviteDelete(Request $request, Store $store, array $user, string $inviteId): ApiResult
    {
        $tenantId = self::bodyTenant($request, $user);
        $store->assertWritable($tenantId);
        if ($store->invite($tenantId, $inviteId) === null) {
            throw new HttpError(404, 'invite_not_found');
        }
        $store->deleteInvite($tenantId, $inviteId);
        $store->auditEvent($tenantId, self::actorId($user), 'invite.deleted', 'employee_invite', $inviteId, []);
        return ApiResult::ok(['success' => true, 'deleted' => true]);
    }

    /* ------------------------------------------------------------------ *
     * Schedules
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function schedulesList(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::hoursTenant($request, $user);
        self::hours($store, $tenantId);
        $date = $request->query['date'] ?? null;
        if ($date !== null && !Support::isDate($date)) {
            throw new HttpError(400, 'invalid_date_range');
        }
        $actor = (string) ($user['employeeId'] ?? $user['id'] ?? '');
        $branchFilter = null;
        $requestedBranch = $request->query['branchId'] ?? null;
        if (is_string($requestedBranch) && $requestedBranch !== '') {
            $branchFilter = Support::optionalId($requestedBranch);
            self::assertBranch($store, $user, $tenantId, $branchFilter);
        } elseif (!Support::isOwnerLevel((string) ($user['role'] ?? ''))) {
            $branchFilter = self::actorBranch($store, $user, $tenantId);
        }
        $schedules = [];
        foreach ($store->schedules($tenantId) as $schedule) {
            if ((int) ($schedule['active'] ?? 0) !== 1) {
                continue;
            }
            if (!Support::isOwnerLevel((string) ($user['role'] ?? ''))
                && !empty($schedule['employeeId']) && $schedule['employeeId'] !== $actor) {
                continue;
            }
            if ($branchFilter !== null && !empty($schedule['branchId']) && $schedule['branchId'] !== $branchFilter) {
                continue;
            }
            if ($branchFilter === null && empty($schedule['branchId']) === false
                && !Support::isOwnerLevel((string) ($user['role'] ?? ''))) {
                continue;
            }
            if ($date !== null && !empty($schedule['effectiveDate']) && $schedule['effectiveDate'] !== $date) {
                continue;
            }
            $schedules[] = self::serializeSchedule($schedule);
        }
        usort($schedules, static function (array $a, array $b): int {
            $byDate = strcmp((string) ($b['effectiveDate'] ?? ''), (string) ($a['effectiveDate'] ?? ''));
            return $byDate !== 0 ? $byDate : strcmp((string) ($a['id'] ?? ''), (string) ($b['id'] ?? ''));
        });
        return ApiResult::ok(['success' => true, 'schedules' => array_slice($schedules, 0, 500)]);
    }

    /** @param array<string, mixed> $user */
    private static function schedulesCreate(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $name = Support::bounded($body['name'] ?? null, 'name', 1, 80);
        if (array_key_exists('days', $body) && !is_array($body['days'])) {
            throw new HttpError(400, 'invalid_field', ['field' => 'days']);
        }
        $days = array_values(array_filter(is_array($body['days'] ?? null) ? $body['days'] : [], static fn(mixed $day): bool =>
            is_string($day) && in_array($day, Support::WEEKDAYS, true)));
        $startTime = Support::bounded($body['startTime'] ?? null, 'startTime', 5, 5);
        $endTime = Support::bounded($body['endTime'] ?? null, 'endTime', 5, 5);
        if (ScheduleMath::minutesOfDay($startTime) === null || ScheduleMath::minutesOfDay($endTime) === null) {
            throw new HttpError(400, 'invalid_field', ['field' => 'time']);
        }
        $effectiveDate = null;
        if (!empty($body['effectiveDate'])) {
            if (!Support::isDate($body['effectiveDate'])) {
                throw new HttpError(400, 'invalid_field', ['field' => 'effectiveDate']);
            }
            $effectiveDate = (string) $body['effectiveDate'];
        }
        $branchId = Support::optionalId($body['branchId'] ?? null);
        self::assertBranch($store, $user, $tenantId, $branchId);
        $employeeId = Support::optionalId($body['employeeId'] ?? null);
        if ($employeeId !== null) {
            $employee = $store->employee($tenantId, $employeeId);
            if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
                throw new HttpError(404, 'employee_not_found');
            }
            self::assertBranch($store, $user, $tenantId, $employee['branchId'] ?? null);
        }
        $now = Support::now();
        $scheduleId = Support::id();
        $store->insertSchedule([
            'id' => $scheduleId,
            'tenantId' => $tenantId,
            'branchId' => $branchId,
            'employeeId' => $employeeId,
            'name' => $name,
            'daysJson' => Support::encodeJson($days),
            'startTime' => $startTime,
            'endTime' => $endTime,
            'color' => is_string($body['color'] ?? null) ? mb_substr($body['color'], 0, 24) : null,
            'active' => 1,
            'effectiveDate' => $effectiveDate,
            'createdBy' => self::actorId($user),
            'createdAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.schedule_created', 'workforce', $scheduleId, [
            'name' => $name, 'effectiveDate' => $effectiveDate
        ]);
        return ApiResult::ok([
            'success' => true,
            'schedule' => self::serializeSchedule($store->schedule($tenantId, $scheduleId) ?? [])
        ], 201);
    }

    /** @param array<string, mixed> $user */
    private static function schedulesUpdate(Request $request, Store $store, array $user, string $scheduleId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = is_string($body['tenantId'] ?? null)
            ? self::bodyTenant($request, $user)
            : self::hoursTenant($request, $user);
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $existing = $store->schedule($tenantId, $scheduleId);
        if ($existing === null) {
            throw new HttpError(404, 'schedule_not_found');
        }
        self::assertBranch($store, $user, $tenantId, $existing['branchId'] ?? null);
        $now = Support::now();
        if ($request->method === 'DELETE') {
            $store->updateSchedule($tenantId, $scheduleId, ['active' => 0, 'updatedAt' => $now]);
            $store->auditEvent($tenantId, self::actorId($user), 'workforce.schedule_disabled', 'workforce', $scheduleId, []);
            return ApiResult::ok(['success' => true]);
        }
        $name = array_key_exists('name', $body) ? Support::bounded($body['name'], 'name', 1, 80) : (string) ($existing['name'] ?? '');
        $startTime = array_key_exists('startTime', $body)
            ? Support::bounded($body['startTime'], 'startTime', 5, 5) : (string) ($existing['startTime'] ?? '');
        $endTime = array_key_exists('endTime', $body)
            ? Support::bounded($body['endTime'], 'endTime', 5, 5) : (string) ($existing['endTime'] ?? '');
        if (ScheduleMath::minutesOfDay($startTime) === null || ScheduleMath::minutesOfDay($endTime) === null) {
            throw new HttpError(400, 'invalid_field', ['field' => 'time']);
        }
        if (array_key_exists('days', $body)) {
            if (!is_array($body['days'])) {
                throw new HttpError(400, 'invalid_field', ['field' => 'days']);
            }
            $days = array_values(array_filter($body['days'], static fn(mixed $day): bool =>
                is_string($day) && in_array($day, Support::WEEKDAYS, true)));
        } else {
            $days = Support::safeJson($existing['daysJson'] ?? '[]');
            $days = array_values(array_filter($days, static fn(mixed $day): bool => is_string($day)));
        }
        $active = array_key_exists('active', $body)
            ? (Support::boolValue($body['active']) ? 1 : 0)
            : (int) ($existing['active'] ?? 0);
        $store->updateSchedule($tenantId, $scheduleId, [
            'name' => $name,
            'daysJson' => Support::encodeJson($days),
            'startTime' => $startTime,
            'endTime' => $endTime,
            'active' => $active,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.schedule_updated', 'workforce', $scheduleId, [
            'name' => $name, 'active' => $active
        ]);
        return ApiResult::ok([
            'success' => true,
            'schedule' => self::serializeSchedule($store->schedule($tenantId, $scheduleId) ?? [])
        ]);
    }

    /* ------------------------------------------------------------------ *
     * Shift swaps
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function swapsList(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::hoursTenant($request, $user);
        self::hours($store, $tenantId);
        $role = (string) ($user['role'] ?? '');
        $identity = (string) ($user['employeeId'] ?? $user['id'] ?? '');
        $branch = null;
        if (!Support::isOwnerLevel($role) && $role !== 'manager') {
            // Own requests and requests addressed to this employee.
        } else {
            $requestedBranch = $request->query['branchId'] ?? null;
            if (is_string($requestedBranch) && $requestedBranch !== '') {
                $branch = Support::optionalId($requestedBranch);
                self::assertBranch($store, $user, $tenantId, $branch);
            }
        }
        $status = $request->query['status'] ?? null;
        $swaps = [];
        foreach ($store->swaps($tenantId) as $swap) {
            if (!Support::isOwnerLevel($role) && $role !== 'manager'
                && ($swap['fromEmployeeId'] ?? null) !== $identity && ($swap['toEmployeeId'] ?? null) !== $identity) {
                continue;
            }
            if ($branch !== null && ($swap['branchId'] ?? null) !== $branch) {
                continue;
            }
            if (is_string($status) && in_array($status, ['requested', 'approved', 'rejected'], true)
                && ($swap['status'] ?? null) !== $status) {
                continue;
            }
            $swaps[] = self::serializeSwap($swap);
        }
        usort($swaps, static fn(array $a, array $b): int => strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
        return ApiResult::ok(['success' => true, 'swaps' => array_slice($swaps, 0, 250)]);
    }

    /** @param array<string, mixed> $user */
    private static function swapsCreate(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $employeeId = self::ownEmployee($user, $tenantId);
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $scheduleId = Support::bounded($body['scheduleId'] ?? null, 'scheduleId', 1, 64);
        $schedule = $store->schedule($tenantId, $scheduleId);
        if ($schedule === null || (int) ($schedule['active'] ?? 0) !== 1) {
            throw new HttpError(404, 'schedule_not_found');
        }
        $effectiveDate = Support::isDate($body['effectiveDate'] ?? null) ? (string) $body['effectiveDate'] : null;
        if ($effectiveDate === null) {
            throw new HttpError(400, 'invalid_date_range');
        }
        $toEmployeeId = Support::bounded($body['toEmployeeId'] ?? null, 'toEmployeeId', 1, 64);
        if ($toEmployeeId === $employeeId) {
            throw new HttpError(400, 'invalid_swap_employee');
        }
        $target = $store->employee($tenantId, $toEmployeeId);
        if ($target === null || (int) ($target['active'] ?? 0) !== 1) {
            throw new HttpError(404, 'employee_not_found');
        }
        $reason = array_key_exists('reason', $body) ? Support::bounded($body['reason'], 'reason', 3, 500) : '';
        $now = Support::now();
        $swapId = Support::id();
        $store->insertSwap([
            'id' => $swapId,
            'tenantId' => $tenantId,
            'branchId' => $schedule['branchId'] ?? null,
            'scheduleId' => $scheduleId,
            'fromEmployeeId' => $employeeId,
            'toEmployeeId' => $toEmployeeId,
            'effectiveDate' => $effectiveDate,
            'reason' => $reason,
            'status' => 'requested',
            'requestedBy' => $employeeId,
            'reviewedBy' => null,
            'reviewedAt' => null,
            'createdAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.swap_requested', 'workforce', $swapId, [
            'effectiveDate' => $effectiveDate, 'toEmployeeId' => $toEmployeeId
        ]);
        return ApiResult::ok(['success' => true, 'swapId' => $swapId], 201);
    }

    /** @param array<string, mixed> $user */
    private static function swapsReview(Request $request, Store $store, array $user, string $swapId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $decision = (string) ($body['decision'] ?? '');
        if (!in_array($decision, ['approved', 'rejected'], true)) {
            throw new HttpError(400, 'invalid_swap_decision');
        }
        $swap = $store->swap($tenantId, $swapId);
        if ($swap === null || ($swap['status'] ?? null) !== 'requested') {
            throw new HttpError(404, 'swap_not_found');
        }
        self::assertBranch($store, $user, $tenantId, $swap['branchId'] ?? null);
        $now = Support::now();
        if ($decision === 'approved') {
            $schedule = $store->schedule($tenantId, (string) ($swap['scheduleId'] ?? ''));
            if ($schedule === null) {
                throw new HttpError(404, 'schedule_not_found');
            }
            $store->insertSchedule([
                'id' => Support::id(),
                'tenantId' => $tenantId,
                'branchId' => $schedule['branchId'] ?? null,
                'employeeId' => $swap['toEmployeeId'] ?? null,
                'name' => (string) $schedule['name'],
                'daysJson' => (string) ($schedule['daysJson'] ?? '[]'),
                'startTime' => (string) $schedule['startTime'],
                'endTime' => (string) $schedule['endTime'],
                'color' => $schedule['color'] ?? null,
                'active' => 1,
                'effectiveDate' => $swap['effectiveDate'] ?? null,
                'createdBy' => self::actorId($user),
                'createdAt' => $now,
                'updatedAt' => $now
            ]);
        }
        $store->updateSwap($tenantId, $swapId, [
            'status' => $decision,
            'reviewedBy' => self::actorId($user),
            'reviewedAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.swap_' . $decision, 'workforce', $swapId, [
            'effectiveDate' => $swap['effectiveDate'] ?? null
        ]);
        return ApiResult::ok(['success' => true]);
    }

    /* ------------------------------------------------------------------ *
     * Time reviews
     * ------------------------------------------------------------------ */

    /** @param array<string, mixed> $user */
    private static function myTimeReviews(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::optionalTenant($request, $user);
        $employeeId = self::ownEmployee($user, $tenantId);
        self::hours($store, $tenantId);
        $reviews = array_values(array_filter($store->reviews($tenantId), static fn(array $row): bool =>
            ($row['employeeId'] ?? null) === $employeeId));
        usort($reviews, static fn(array $a, array $b): int => strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
        return ApiResult::ok([
            'success' => true,
            'reviews' => array_map([self::class, 'serializeReview'], array_slice($reviews, 0, 100))
        ]);
    }

    /** @param array<string, mixed> $user */
    private static function timeReviewsList(Request $request, Store $store, array $user): ApiResult
    {
        $tenantId = self::queryTenant($request, $user);
        self::hours($store, $tenantId);
        $status = $request->query['status'] ?? null;
        $branch = null;
        $requestedBranch = $request->query['branchId'] ?? null;
        if (is_string($requestedBranch) && $requestedBranch !== '') {
            $branch = Support::optionalId($requestedBranch);
            self::assertBranch($store, $user, $tenantId, $branch);
        } elseif (!Support::isOwnerLevel((string) ($user['role'] ?? ''))) {
            $branch = self::actorBranch($store, $user, $tenantId);
        }
        $reviews = [];
        foreach ($store->reviews($tenantId) as $review) {
            if (is_string($status) && in_array($status, ['requested', 'approved', 'rejected'], true)
                && ($review['status'] ?? null) !== $status) {
                continue;
            }
            if ($branch !== null && !empty($review['branchId']) && $review['branchId'] !== $branch) {
                continue;
            }
            if ($branch === null && !Support::isOwnerLevel((string) ($user['role'] ?? ''))
                && !empty($review['branchId'])) {
                continue;
            }
            $reviews[] = self::serializeReview($review);
        }
        usort($reviews, static fn(array $a, array $b): int => strcmp((string) ($b['createdAt'] ?? ''), (string) ($a['createdAt'] ?? '')));
        return ApiResult::ok(['success' => true, 'reviews' => array_slice($reviews, 0, 250)]);
    }

    /** @param array<string, mixed> $user */
    private static function timeReviewCreate(Request $request, Store $store, array $user): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user);
        $employeeId = self::ownEmployee($user, $tenantId);
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $kind = (string) ($body['kind'] ?? '');
        if (!in_array($kind, ['missed_clock_in', 'missed_clock_out', 'correction'], true)) {
            throw new HttpError(400, 'invalid_time_review_kind');
        }
        $clockIn = Support::parseInstant($body['clockIn'] ?? null);
        $clockOut = Support::parseInstant($body['clockOut'] ?? null);
        if ($clockIn === null || $clockOut === null || $clockOut <= $clockIn) {
            throw new HttpError(400, 'invalid_time_interval');
        }
        $breakMinutes = array_key_exists('breakMinutes', $body)
            ? Support::positiveIntegerOrZero($body['breakMinutes'], 'breakMinutes') : 0;
        if ($breakMinutes > 1440 || $breakMinutes > intdiv($clockOut - $clockIn, 60_000)) {
            throw new HttpError(400, 'break_exceeds_shift');
        }
        $reason = Support::bounded($body['reason'] ?? null, 'reason', 5, 500);
        $employee = $store->employee($tenantId, $employeeId);
        if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
            throw new HttpError(403, 'employee_account_required');
        }
        $now = Support::now();
        $reviewId = Support::id();
        $store->insertReview([
            'id' => $reviewId,
            'tenantId' => $tenantId,
            'branchId' => $employee['branchId'] ?? null,
            'employeeId' => $employeeId,
            'kind' => $kind,
            'clockIn' => Support::timestamp($clockIn),
            'clockOut' => Support::timestamp($clockOut),
            'breakMinutes' => $breakMinutes,
            'reason' => $reason,
            'status' => 'requested',
            'requestedBy' => $employeeId,
            'reviewedBy' => null,
            'reviewedAt' => null,
            'createdAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.time_review_requested', 'workforce', $reviewId, [
            'kind' => $kind, 'clockIn' => Support::timestamp($clockIn)
        ]);
        return ApiResult::ok(['success' => true, 'reviewId' => $reviewId], 201);
    }

    /** @param array<string, mixed> $user */
    private static function timeReviewDecision(Request $request, Store $store, array $user, string $reviewId): ApiResult
    {
        $body = $request->jsonBody();
        $tenantId = self::bodyTenant($request, $user, 'tenant_scope_mismatch');
        if (($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_scope_mismatch');
        }
        self::hours($store, $tenantId);
        $store->assertWritable($tenantId);
        $decision = (string) ($body['decision'] ?? '');
        if (!in_array($decision, ['approved', 'rejected'], true)) {
            throw new HttpError(400, 'invalid_time_review_decision');
        }
        $review = $store->review($tenantId, $reviewId);
        if ($review === null || ($review['status'] ?? null) !== 'requested') {
            throw new HttpError(404, 'time_review_not_found');
        }
        self::assertBranch($store, $user, $tenantId, $review['branchId'] ?? null);
        $now = Support::now();
        $entryId = null;
        if ($decision === 'approved') {
            $employee = $store->employee($tenantId, (string) ($review['employeeId'] ?? ''));
            if ($employee === null || (int) ($employee['active'] ?? 0) !== 1) {
                throw new HttpError(403, 'employee_account_required');
            }
            $entryId = Support::id();
            $store->insertEntry([
                'id' => $entryId,
                'tenantId' => $tenantId,
                'employeeId' => $review['employeeId'],
                'branchId' => $review['branchId'] ?? null,
                'clockIn' => $review['clockIn'],
                'clockOut' => $review['clockOut'],
                'breakMinutes' => (int) ($review['breakMinutes'] ?? 0),
                'breakStartedAt' => null,
                'notes' => mb_substr((string) ($review['reason'] ?? ''), 0, 500),
                'status' => 'submitted',
                'payType' => $employee['payType'] ?? null,
                'payRateMinor' => $employee['payRateMinor'] ?? null,
                'payPeriod' => $employee['payPeriod'] ?? null,
                'currency' => $employee['currency'] ?? null,
                'clockInLat' => null,
                'clockInLng' => null,
                'clockInDistanceMeters' => null,
                'clockSource' => 'missed_punch',
                'scheduleId' => null,
                'scheduledStart' => null,
                'scheduledEnd' => null,
                'lateMinutes' => 0,
                'earlyMinutes' => 0,
                'createdAt' => $now,
                'updatedAt' => $now
            ]);
        }
        $store->updateReview($tenantId, $reviewId, [
            'status' => $decision,
            'entryId' => $entryId,
            'reviewedBy' => self::actorId($user),
            'reviewedAt' => $now,
            'updatedAt' => $now
        ]);
        $store->auditEvent($tenantId, self::actorId($user), 'workforce.time_review_' . $decision, 'workforce', $reviewId, [
            'entryId' => $entryId, 'kind' => $review['kind'] ?? null
        ]);
        return ApiResult::ok(['success' => true, 'entryId' => $entryId]);
    }

    /* ------------------------------------------------------------------ *
     * Public work-email confirmation
     * ------------------------------------------------------------------ */

    private static function publicVerifyEmail(Request $request): never
    {
        if (!in_array($request->method, ['GET', 'POST'], true)) {
            throw new HttpError(405, 'method_not_allowed');
        }
        $token = $request->query['token'] ?? null;
        if ($request->method === 'POST') {
            $body = $request->jsonBody();
            $token = $body['token'] ?? $token;
            if (!is_string($token) || $token === '') {
                $token = self::formToken($request->rawBody) ?? $token;
            }
        }
        if (!is_string($token)) {
            $token = null;
        }
        $store = self::storeOnly();
        if ($request->method === 'GET') {
            $status = self::peekVerificationToken($store, $token);
            if ($status === 'ok') {
                self::renderConfirmationForm($token ?? '');
            }
            self::renderVerificationPage($status);
        }
        self::renderVerificationPage(self::consumeVerificationToken($store, $token));
    }

    private static function formToken(string $rawBody): ?string
    {
        parse_str($rawBody, $parsed);
        $token = $parsed['token'] ?? null;
        return is_string($token) && $token !== '' ? $token : null;
    }

    private static function peekVerificationToken(Store $store, ?string $token): string
    {
        if ($token === null || strlen($token) < 16 || strlen($token) > 256) {
            return 'invalid';
        }
        $row = $store->verificationByToken(hash('sha256', $token));
        if ($row === null) {
            return 'invalid';
        }
        if (!empty($row['verifiedAt'])) {
            return 'already';
        }
        $expires = Support::parseInstant($row['expiresAt'] ?? null);
        if ($expires === null || $expires <= (int) round(microtime(true) * 1000)) {
            return 'expired';
        }
        return 'ok';
    }

    private static function consumeVerificationToken(Store $store, ?string $token): string
    {
        $status = self::peekVerificationToken($store, $token);
        if ($status !== 'ok') {
            if ($status === 'expired' && $token !== null) {
                $row = $store->verificationByToken(hash('sha256', $token));
                if ($row !== null) {
                    $now = Support::now();
                    $store->updateVerification(
                        (string) ($row['tenantId'] ?? ''),
                        (string) ($row['employeeId'] ?? ''),
                        ['tokenHash' => null, 'expiresAt' => null, 'updatedAt' => $now]
                    );
                }
            }
            return $status;
        }
        $row = $store->verificationByToken(hash('sha256', (string) $token));
        $now = Support::now();
        $store->updateVerification(
            (string) ($row['tenantId'] ?? ''),
            (string) ($row['employeeId'] ?? ''),
            ['verifiedAt' => $now, 'tokenHash' => null, 'expiresAt' => null, 'updatedAt' => $now]
        );
        $store->auditEvent(
            (string) ($row['tenantId'] ?? ''),
            (string) ($row['employeeId'] ?? ''),
            'employee.email_verified',
            'employee',
            (string) ($row['employeeId'] ?? ''),
            []
        );
        return 'ok';
    }

    private static function renderConfirmationForm(string $token): never
    {
        $page = '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8">'
            . '<meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>Confirm your work email · NileLink Stock</title>'
            . '<style>body{margin:0;background:#0f172a;font-family:-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}'
            . '.wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}'
            . '.card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}'
            . '.brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}'
            . '.dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:#f59e0b22;border:1px solid #f59e0b66}'
            . 'h1{font-size:20px;margin:0 0 8px;color:#f59e0b}'
            . 'p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}'
            . '.ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}'
            . 'button{background:#f59e0b;color:#0f172a;font-weight:700;border:0;border-radius:12px;padding:14px 26px;font-size:15px;cursor:pointer;min-height:48px}'
            . 'a{display:inline-block;background:#1e293b;color:#e2e8f0;font-weight:600;text-decoration:none;padding:14px 22px;border-radius:12px;font-size:14px;border:1px solid #334155;min-height:48px;line-height:18px}'
            . '</style></head><body><div class="wrap"><div class="card"><div class="brand">NileLink Stock</div>'
            . '<div class="dot"></div><h1>Confirm your work email</h1>'
            . '<p>Press the button to confirm that this email address belongs to you. Your manager will be notified automatically.</p>'
            . '<p class="ar">اضغط الزر لتأكيد أن هذا البريد الإلكتروني يخصك. سيتم إشعار مديرك تلقائياً.</p>'
            . '<form method="post" action="/api/workforce/verify-email" style="margin-top:20px">'
            . '<input type="hidden" name="token" value="' . htmlspecialchars($token, ENT_QUOTES, 'UTF-8') . '">'
            . '<button type="submit">Confirm my email</button></form>'
            . '<p style="margin-top:16px"><a href="/">Open NileLink Stock</a></p>'
            . '</div></div></body></html>';
        self::sendHtml($page, 200);
    }

    private static function renderVerificationPage(string $status): never
    {
        $confirmedArabic = 'تم تأكيد بريدك الإلكتروني. سيظهر مديرك الآن على أنك موثّق.';
        $invalidArabic = 'انتهت صلاحية هذا الرابط أو أنه غير صالح. يرجى طلب رابط جديد من مديرك.';
        $views = [
            'ok' => ['Email confirmed', 'Your email address is confirmed. Your manager can now see you as verified.', '#10b981', $confirmedArabic],
            'already' => ['Already confirmed', 'This email address was already confirmed. Nothing more to do.', '#10b981', $confirmedArabic],
            'expired' => ['Link expired', 'This confirmation link has expired. Ask your manager to send a new one.', '#f59e0b', $invalidArabic],
            'invalid' => ['Invalid link', 'This confirmation link is not valid. Ask your manager to send a new one.', '#ef4444', $invalidArabic]
        ];
        $view = $views[$status] ?? $views['invalid'];
        $page = '<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8">'
            . '<meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>' . htmlspecialchars($view[0], ENT_QUOTES, 'UTF-8') . ' · NileLink Stock</title>'
            . '<style>body{margin:0;background:#0f172a;font-family:-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}'
            . '.wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}'
            . '.card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}'
            . '.brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}'
            . '.dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:' . $view[2] . '22;border:1px solid ' . $view[2] . '66}'
            . 'h1{font-size:20px;margin:0 0 8px;color:' . $view[2] . '}'
            . 'p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}'
            . '.ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}'
            . 'a.btn{display:inline-block;background:#f59e0b;color:#0f172a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px;font-size:14px;border:0;cursor:pointer}'
            . '</style></head><body><div class="wrap"><div class="card"><div class="brand">NileLink Stock</div>'
            . '<div class="dot"></div>'
            . '<h1>' . htmlspecialchars($view[0], ENT_QUOTES, 'UTF-8') . '</h1>'
            . '<p>' . htmlspecialchars($view[1], ENT_QUOTES, 'UTF-8') . '</p>'
            . '<p class="ar">' . $view[3] . '</p>'
            . '<p style="margin-top:20px"><a class="btn" href="/">Open NileLink Stock</a></p>'
            . '</div></div></body></html>';
        self::sendHtml($page, in_array($status, ['ok', 'already'], true) ? 200 : 400);
    }

    private static function sendHtml(string $page, int $status): never
    {
        Headers::send();
        http_response_code($status);
        header('Content-Type: text/html; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: same-origin');
        header('Content-Length: ' . strlen($page));
        echo $page;
        exit;
    }
}
