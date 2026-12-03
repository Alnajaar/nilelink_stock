<?php
declare(strict_types=1);

namespace NileLink\Workforce;

use NileLink\Security\HttpError;
use PDO;

/**
 * Tenant-scoped storage for workforce endpoints. MySQL is the production
 * backend; LocalState is only reachable under the local E2E auth bypass.
 */
final class Store
{
    /** @var array<string, array<string, mixed>> */
    private array $accessCache = [];

    public function __construct(private ?PDO $pdo)
    {
    }

    public function hasDatabase(): bool
    {
        return $this->pdo !== null;
    }

    /** @return array<string, mixed>|null */
    public function tenant(string $tenantId): ?array
    {
        if ($this->pdo === null) {
            return LocalState::tenant($tenantId);
        }
        return $this->row(
            'SELECT t.id, t.name, t.default_language AS defaultLanguage,
                    t.business_type AS businessType, t.timezone AS timeZone, t.status,
                    t.paid_until AS paidUntil, t.location_lat AS locationLat, t.location_lng AS locationLng,
                    t.geofence_radius_meters AS geofenceRadiusMeters,
                    t.require_location_for_shift AS requireLocationForShift,
                    p.name AS planName, p.entitlements_json AS entitlementsJson,
                    p.max_employees AS maxEmployees
               FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
              WHERE t.id = ?',
            [$tenantId]
        );
    }

    /**
     * Port of the Cloudflare `loadTenantAccess()` context: plan columns are the
     * defaults, entitlements_json overrides them, and a grandfathered snapshot
     * freezes both the columns and the entitlements.
     *
     * @return array<string, mixed>
     */
    public function accessContext(string $tenantId): array
    {
        if (isset($this->accessCache[$tenantId])) {
            return $this->accessCache[$tenantId];
        }

        $row = $this->pdo === null
            ? $this->localAccessRow($tenantId)
            : $this->row(
                'SELECT t.id AS tenantId, t.plan_id AS planId, t.status,
                        t.paid_until AS paidUntil, t.trial_start AS trialStart, t.trial_end AS trialEnd,
                        t.grandfathered, t.plan_snapshot_json AS planSnapshotJson,
                        p.id AS planRecordId, p.name AS planName, p.max_items AS maxItems,
                        p.max_employees AS maxEmployees, p.max_branches AS maxBranches,
                        p.max_terminals AS maxTerminals, p.entitlements_json AS entitlementsJson
                   FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
                  WHERE t.id = ?',
                [$tenantId]
            );
        if ($row === null) {
            throw new HttpError(404, 'workspace_not_found');
        }
        // Cloudflare joins tenants to plans in the same SELECT, so a tenant with
        // no matching plan is indistinguishable from a missing workspace.
        if (($row['planRecordId'] ?? null) === null || ($row['planRecordId'] ?? '') === '') {
            throw new HttpError(404, 'workspace_not_found');
        }

        $maxItems = self::safeInteger($row['maxItems'] ?? null) ?? 150;
        $maxEmployees = self::safeInteger($row['maxEmployees'] ?? null) ?? 3;
        $maxBranches = self::safeInteger($row['maxBranches'] ?? null) ?? 1;
        $maxTerminals = self::safeInteger($row['maxTerminals'] ?? null) ?? 2;
        $rawEntitlements = $row['entitlementsJson'] ?? null;
        $grandfathered = (int) ($row['grandfathered'] ?? 0) === 1;
        $snapshotRaw = $row['planSnapshotJson'] ?? null;

        if ($grandfathered && self::hasText($snapshotRaw)) {
            try {
                $snapshot = json_decode((string) $snapshotRaw, true, 512, JSON_THROW_ON_ERROR);
                if ($snapshot === null) {
                    throw new \RuntimeException('Invalid plan snapshot.');
                }
                $maxItems = self::snapshotLimit($snapshot, 'maxItems');
                $maxEmployees = self::snapshotLimit($snapshot, 'maxEmployees');
                $maxBranches = self::snapshotLimit($snapshot, 'maxBranches');
                $maxTerminals = self::snapshotLimit($snapshot, 'maxTerminals');
                $snapshotEntitlements = is_array($snapshot)
                    ? ($snapshot['entitlementsJson'] ?? null) : null;
                $rawEntitlements = is_string($snapshotEntitlements) ? $snapshotEntitlements : null;
            } catch (\Throwable) {
                $grandfathered = false;
            }
        }

        $status = self::nullableString($row['status'] ?? null) ?? '';
        $paidUntil = self::nullableString($row['paidUntil'] ?? null);
        $trialStart = self::nullableString($row['trialStart'] ?? null);
        $trialEnd = self::nullableString($row['trialEnd'] ?? null);
        $billingStatus = self::deriveBillingStatus($status, $paidUntil, $trialEnd);
        $horizon = $status === 'TRIAL' ? ($trialEnd ?: $paidUntil) : $paidUntil;
        $mode = in_array($billingStatus, ['expired', 'canceled'], true) ? 'readonly' : 'full';

        $access = [
            'tenantId' => $tenantId,
            'planId' => (string) ($row['planId'] ?? ''),
            'planName' => (string) ($row['planName'] ?? ''),
            'status' => $status,
            'billingStatus' => $billingStatus,
            'mode' => $mode,
            'trialStart' => $trialStart,
            'trialEnd' => $trialEnd,
            'paidUntil' => $paidUntil,
            'daysLeft' => $mode === 'full' ? self::daysUntil($horizon) : 0,
            'grandfathered' => $grandfathered,
            'entitlements' => self::parseEntitlements($rawEntitlements, $maxItems, $maxEmployees, $maxBranches, $maxTerminals)
        ];
        $this->accessCache[$tenantId] = $access;
        return $access;
    }

    public function assertWritable(string $tenantId): void
    {
        $access = $this->accessContext($tenantId);
        if ($access['mode'] === 'readonly') {
            throw new HttpError(402, 'subscription_inactive', [
                'status' => $access['billingStatus'] === 'canceled' ? 'canceled' : 'expired'
            ]);
        }
    }

    public function assertFeature(string $tenantId, string $feature): void
    {
        $access = $this->accessContext($tenantId);
        if (($access['entitlements']['features'][$feature] ?? false) !== true) {
            throw new HttpError(403, 'feature_not_included', [
                'feature' => $feature,
                'plan' => (string) $access['planName']
            ]);
        }
    }

    public function employeeLimit(string $tenantId): int
    {
        $access = $this->accessContext($tenantId);
        return (int) ($access['entitlements']['limits']['max_employees'] ?? 0);
    }

    /** Pending new-hire invites reserve a slot until they are used or revoked. */
    public function employeeUsage(string $tenantId, bool $includePendingInvites = false): int
    {
        if ($this->pdo === null) {
            $state = LocalState::read();
            $employees = array_filter($state['employees'] ?? [], static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId && (int) ($row['active'] ?? 0) === 1);
            $pending = 0;
            if ($includePendingInvites) {
                $pending = count(array_filter($state['invites'] ?? [], static fn(array $row): bool =>
                    (string) ($row['tenantId'] ?? '') === $tenantId
                    && ($row['employeeId'] ?? null) === null
                    && (int) ($row['revoked'] ?? 0) === 0));
            }
            return count($employees) + $pending;
        }
        $statement = $this->pdo->prepare(
            'SELECT (SELECT COUNT(*) FROM employees WHERE tenant_id = ? AND active = 1) AS employees,
                    (SELECT COUNT(*) FROM employee_invites
                      WHERE tenant_id = ? AND employee_id IS NULL AND revoked = 0) AS pending'
        );
        $statement->execute([$tenantId, $tenantId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return (int) ($row['employees'] ?? 0) + ($includePendingInvites ? (int) ($row['pending'] ?? 0) : 0);
    }

    public function assertEmployeeCapacity(
        string $tenantId,
        bool $includePendingInvites = false,
        int $additional = 0
    ): void {
        $limit = $this->employeeLimit($tenantId);
        if ($this->employeeUsage($tenantId, $includePendingInvites) + $additional > $limit) {
            throw new HttpError(409, 'limit_exceeded', [
                'limit' => $limit,
                'resource' => 'max_employees',
                'plan' => (string) ($this->accessContext($tenantId)['planName'] ?? '')
            ]);
        }
    }

    /** @return array<string, mixed> */
    public function hoursTenant(string $tenantId): array
    {
        $tenant = $this->tenant($tenantId);
        if ($tenant === null) {
            throw new HttpError(404, 'tenant_not_found');
        }
        return [
            'businessType' => $tenant['businessType'] ?? null,
            'timeZone' => ($tenant['timeZone'] ?? null) ?: 'UTC'
        ];
    }

    public function assertHoursSupported(string $tenantId): array
    {
        $context = $this->hoursTenant($tenantId);
        // Fixture tenants without an explicit override have no reliable business
        // type; only the tenant record (or a local override) can reject a route.
        if ($this->pdo !== null && $context['businessType'] !== 'supermarket') {
            throw new HttpError(404, 'workforce_hours_not_supported');
        }
        if ($this->pdo === null && $context['businessType'] !== null
            && $context['businessType'] !== 'supermarket') {
            throw new HttpError(404, 'workforce_hours_not_supported');
        }
        return $context;
    }

    /* ------------------------------------------------------------------ *
     * Employees
     * ------------------------------------------------------------------ */

    /** @return list<array<string, mixed>> */
    public function employees(string $tenantId): array
    {
        if ($this->pdo === null) {
            $rows = $this->localRows('employees', static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId);
            return $this->localEmployeesWithVerification($tenantId, $rows);
        }
        return $this->rows(
            "SELECT e.id, e.tenant_id AS tenantId, e.branch_id AS branchId, e.user_id AS userId,
                    e.name, e.pin_hash AS pinHash, e.pin_salt AS pinSalt,
                    e.pin_lookup_hash AS pinLookupHash, e.role, e.pay_type AS payType,
                    e.pay_rate_minor AS payRateMinor, e.pay_period AS payPeriod, e.currency,
                    e.active, e.created_at AS createdAt, e.updated_at AS updatedAt,
                    e.permissions_json AS permissionsJson,
                    v.email AS verificationEmail, v.verified_at AS emailVerifiedAt,
                    v.sent_at AS verificationSentAt, v.expires_at AS verificationExpiresAt,
                    v.last_error AS verificationError
               FROM employees e
               LEFT JOIN employee_email_verifications v
                 ON v.employee_id = e.id AND v.tenant_id = e.tenant_id
              WHERE e.tenant_id = ?
              ORDER BY e.name LIMIT 500",
            [$tenantId]
        );
    }

    /** @return array<string, mixed>|null */
    public function employee(string $tenantId, string $employeeId): ?array
    {
        foreach ($this->employees($tenantId) as $row) {
            if ((string) ($row['id'] ?? '') === $employeeId) {
                return $row;
            }
        }
        return null;
    }

    /** @return string|null */
    public function employeeBranch(string $tenantId, string $employeeId): ?string
    {
        $employee = $this->employee($tenantId, $employeeId);
        return $employee === null ? null : ($employee['branchId'] ?? null);
    }

    /** @param array<string, mixed> $row */
    public function insertEmployee(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['employees'][] = $row;
            });
            return;
        }
        // `employees.user_id` has an immediate FK to users, so the user row must
        // exist first, matching the Cloudflare batch order.
        $this->exec(
            "INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id,
                                active, employee_id, created_at, email_verified)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)",
            [
                $row['userId'], $row['userEmail'] ?? ($row['id'] . '@employee.invalid'),
                $row['name'], $row['pinHash'], $row['pinSalt'], $row['role'],
                $row['tenantId'], $row['id'], $row['createdAt']
            ]
        );
        $this->exec(
            "INSERT INTO employees
             (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash,
              role, pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['branchId'], $row['userId'], $row['name'],
                $row['pinHash'], $row['pinSalt'], $row['pinLookupHash'], $row['role'],
                $row['payType'], $row['payRateMinor'], $row['payPeriod'], $row['currency'],
                (int) ($row['active'] ?? 1), $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    public function pinInUse(string $tenantId, string $lookupHash, ?string $exceptId = null): bool
    {
        foreach ($this->employees($tenantId) as $employee) {
            if ((string) ($employee['pinLookupHash'] ?? '') === $lookupHash
                && ($exceptId === null || (string) ($employee['id'] ?? '') !== $exceptId)) {
                return true;
            }
        }
        return false;
    }

    /** @param array<string, mixed> $fields column => value */
    public function updateEmployee(string $tenantId, string $employeeId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('employees', $tenantId, 'id', $employeeId, $fields);
            return;
        }
        $this->updateRows('employees', $tenantId, 'id', $employeeId, $fields);
    }

    public function deleteEmployee(string $tenantId, string $employeeId): void
    {
        $employee = $this->employee($tenantId, $employeeId) ?? [];
        $userId = (string) ($employee['userId'] ?? $employeeId);
        if ($this->pdo === null) {
            $entryIds = array_map(
                static fn(array $row): string => (string) $row['id'],
                array_values(array_filter(
                    $this->entries($tenantId),
                    static fn(array $row): bool => (string) ($row['employeeId'] ?? '') === $employeeId
                ))
            );
            LocalState::update(static function (array &$state) use (
                $tenantId, $employeeId, $entryIds
            ): void {
                foreach (['employees', 'verifications', 'entries', 'schedules', 'reviews', 'invites'] as $key) {
                    $state[$key] = array_values(array_filter(
                        $state[$key],
                        static fn(array $row): bool => !((string) ($row['tenantId'] ?? '') === $tenantId
                            && (string) ($row['employeeId'] ?? $row['id'] ?? '') === $employeeId)
                    ));
                }
                $state['swaps'] = array_values(array_filter(
                    $state['swaps'],
                    static fn(array $row): bool => !((string) ($row['tenantId'] ?? '') === $tenantId
                        && ((string) ($row['fromEmployeeId'] ?? '') === $employeeId
                            || (string) ($row['toEmployeeId'] ?? '') === $employeeId))
                ));
                $state['audit'] = array_values(array_filter(
                    $state['audit'],
                    static fn(array $row): bool => (string) ($row['tenantId'] ?? '') !== $tenantId
                        || ((string) ($row['actorId'] ?? '') !== $employeeId
                            && !in_array((string) ($row['entityId'] ?? ''), $entryIds, true))
                ));
            });
            return;
        }
        $entryIds = array_map(
            static fn(array $row): string => (string) $row['id'],
            $this->rows('SELECT id FROM time_entries WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId])
        );
        foreach ($entryIds as $entryId) {
            $this->exec('DELETE FROM employee_time_audit WHERE tenant_id = ? AND entry_id = ?', [$tenantId, $entryId]);
        }
        $this->exec('DELETE FROM time_entries WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId]);
        $this->exec('DELETE FROM employee_email_verifications WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId]);
        $this->exec('DELETE FROM employee_invites WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId]);
        $this->exec('DELETE FROM workforce_schedules WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId]);
        $this->exec('DELETE FROM workforce_time_reviews WHERE tenant_id = ? AND employee_id = ?', [$tenantId, $employeeId]);
        $this->exec(
            'DELETE FROM workforce_shift_swaps WHERE tenant_id = ? AND (from_employee_id = ? OR to_employee_id = ?)',
            [$tenantId, $employeeId, $employeeId]
        );
        $this->exec('DELETE FROM users WHERE tenant_id = ? AND id = ?', [$tenantId, $userId]);
    }

    /** @param array<string, mixed> $fields */
    public function updateUser(string $tenantId, string $userId, array $fields): void
    {
        if ($this->pdo === null) {
            return;
        }
        $this->updateRows('users', $tenantId, 'id', $userId, $fields);
    }

    /** @return list<array<string, mixed>> */
    private function localEmployeesWithVerification(string $tenantId, array $employees): array
    {
        $verifications = $this->localRows('verifications', static fn(array $row): bool =>
            (string) ($row['tenantId'] ?? '') === $tenantId);
        $byEmployee = [];
        foreach ($verifications as $verification) {
            $byEmployee[(string) ($verification['employeeId'] ?? '')] = $verification;
        }
        return array_map(static function (array $employee) use ($byEmployee): array {
            $verification = $byEmployee[(string) $employee['id']] ?? [];
            return array_merge($employee, [
                'verificationEmail' => $verification['email'] ?? null,
                'emailVerifiedAt' => $verification['verifiedAt'] ?? null,
                'verificationSentAt' => $verification['sentAt'] ?? null,
                'verificationExpiresAt' => $verification['expiresAt'] ?? null,
                'verificationError' => $verification['lastError'] ?? null
            ]);
        }, $employees);
    }

    /* ------------------------------------------------------------------ *
     * Invites and verification
     * ------------------------------------------------------------------ */

    /** @return list<array<string, mixed>> */
    public function invites(string $tenantId): array
    {
        if ($this->pdo === null) {
            return $this->localRows('invites', static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId);
        }
        return $this->rows(
            "SELECT i.id, i.tenant_id AS tenantId, i.employee_id AS employeeId,
                    i.invite_name AS inviteName, i.role, i.expires_at AS expiresAt,
                    i.requires_setup AS requiresSetup, i.used_at AS usedAt, i.revoked,
                    i.created_at AS createdAt, e.name AS employeeName
               FROM employee_invites i
               LEFT JOIN employees e ON e.id = i.employee_id AND e.tenant_id = i.tenant_id
              WHERE i.tenant_id = ? ORDER BY i.created_at DESC LIMIT 200",
            [$tenantId]
        );
    }

    /** @return array<string, mixed>|null */
    public function invite(string $tenantId, string $inviteId): ?array
    {
        if ($this->pdo === null) {
            return $this->localFind('invites', $tenantId, 'id', $inviteId);
        }
        return $this->row(
            "SELECT id, tenant_id AS tenantId, employee_id AS employeeId, role,
                    invite_name AS inviteName, expires_at AS expiresAt
               FROM employee_invites WHERE id = ? AND tenant_id = ?",
            [$inviteId, $tenantId]
        );
    }

    /** @param array<string, mixed> $row */
    public function insertInvite(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['invites'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO employee_invites
             (id, tenant_id, employee_id, invite_name, token_hash, role, expires_at,
              requires_setup, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['employeeId'], $row['inviteName'],
                $row['tokenHash'], $row['role'], $row['expiresAt'],
                (int) ($row['requiresSetup'] ?? 0), $row['createdBy'], $row['createdAt']
            ]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateInvite(string $tenantId, string $inviteId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('invites', $tenantId, 'id', $inviteId, $fields);
            return;
        }
        $this->updateRows('employee_invites', $tenantId, 'id', $inviteId, $fields);
    }

    public function deleteInvite(string $tenantId, string $inviteId): void
    {
        if ($this->pdo === null) {
            $this->localDelete('invites', $tenantId, 'id', $inviteId);
            return;
        }
        $this->exec('DELETE FROM employee_invites WHERE id = ? AND tenant_id = ?', [$inviteId, $tenantId]);
    }

    /** @return array<string, mixed>|null */
    public function verification(string $tenantId, string $employeeId): ?array
    {
        if ($this->pdo === null) {
            return $this->localFind('verifications', $tenantId, 'employeeId', $employeeId);
        }
        return $this->row(
            "SELECT employee_id AS employeeId, tenant_id AS tenantId, email,
                    verified_at AS verifiedAt, sent_at AS sentAt, expires_at AS expiresAt,
                    send_count AS sendCount, last_error AS lastError, token_hash AS tokenHash
               FROM employee_email_verifications WHERE tenant_id = ? AND employee_id = ?",
            [$tenantId, $employeeId]
        );
    }

    /** @param array<string, mixed> $row */
    public function upsertVerification(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                foreach ($state['verifications'] as $index => $existing) {
                    if ((string) ($existing['employeeId'] ?? '') === (string) $row['employeeId']
                        && (string) ($existing['tenantId'] ?? '') === (string) $row['tenantId']) {
                        $updated = array_merge($existing, $row);
                        $updated['sendCount'] = (int) ($existing['sendCount'] ?? 0) + 1;
                        $state['verifications'][$index] = $updated;
                        return;
                    }
                }
                $state['verifications'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO employee_email_verifications
             (employee_id, tenant_id, email, token_hash, expires_at, sent_at, verified_at,
              last_error, send_count, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)
             ON DUPLICATE KEY UPDATE
               email = VALUES(email), token_hash = VALUES(token_hash), expires_at = VALUES(expires_at),
               sent_at = VALUES(sent_at), verified_at = NULL, last_error = NULL,
               send_count = employee_email_verifications.send_count + 1, updated_at = VALUES(updated_at)",
            [
                $row['employeeId'], $row['tenantId'], $row['email'], $row['tokenHash'],
                $row['expiresAt'], $row['sentAt'], $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    public function deleteVerification(string $tenantId, string $employeeId): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($tenantId, $employeeId): void {
                $state['verifications'] = array_values(array_filter(
                    $state['verifications'],
                    static fn(array $row): bool => !((string) ($row['tenantId'] ?? '') === $tenantId
                        && (string) ($row['employeeId'] ?? '') === $employeeId)
                ));
            });
            return;
        }
        $this->exec(
            'DELETE FROM employee_email_verifications WHERE tenant_id = ? AND employee_id = ?',
            [$tenantId, $employeeId]
        );
    }

    /** @return array<string, mixed>|null */
    public function verificationByToken(string $tokenHash): ?array
    {
        if ($this->pdo === null) {
            foreach (LocalState::read()['verifications'] ?? [] as $row) {
                if (is_array($row) && hash_equals((string) ($row['tokenHash'] ?? ''), $tokenHash)) {
                    return $row;
                }
            }
            return null;
        }
        return $this->row(
            "SELECT employee_id AS employeeId, tenant_id AS tenantId, email,
                    verified_at AS verifiedAt, sent_at AS sentAt, expires_at AS expiresAt,
                    send_count AS sendCount, last_error AS lastError, token_hash AS tokenHash
               FROM employee_email_verifications WHERE token_hash = ?",
            [$tokenHash]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateVerification(string $tenantId, string $employeeId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('verifications', $tenantId, 'employeeId', $employeeId, $fields);
            return;
        }
        $this->updateRows('employee_email_verifications', $tenantId, 'employee_id', $employeeId, $fields);
    }

    /* ------------------------------------------------------------------ *
     * Schedules, swaps and time reviews
     * ------------------------------------------------------------------ */

    /** @return list<array<string, mixed>> */
    public function schedules(string $tenantId): array
    {
        return $this->listRows('schedules', $tenantId, 'workforce_schedules',
            "SELECT id, tenant_id AS tenantId, branch_id AS branchId, employee_id AS employeeId,
                    name, days_json AS daysJson, start_time AS startTime, end_time AS endTime,
                    color, active, effective_date AS effectiveDate, created_by AS createdBy,
                    created_at AS createdAt, updated_at AS updatedAt
               FROM workforce_schedules WHERE tenant_id = ?");
    }

    /** @return array<string, mixed>|null */
    public function schedule(string $tenantId, string $scheduleId): ?array
    {
        if ($this->pdo === null) {
            return $this->localFind('schedules', $tenantId, 'id', $scheduleId);
        }
        return $this->row(
            "SELECT id, tenant_id AS tenantId, branch_id AS branchId, employee_id AS employeeId,
                    name, days_json AS daysJson, start_time AS startTime, end_time AS endTime,
                    color, active, effective_date AS effectiveDate, created_by AS createdBy,
                    created_at AS createdAt, updated_at AS updatedAt
               FROM workforce_schedules WHERE id = ? AND tenant_id = ?",
            [$scheduleId, $tenantId]
        );
    }

    /** @param array<string, mixed> $row */
    public function insertSchedule(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['schedules'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO workforce_schedules
             (id, tenant_id, branch_id, employee_id, name, days_json, start_time, end_time,
              color, active, effective_date, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['branchId'], $row['employeeId'], $row['name'],
                $row['daysJson'], $row['startTime'], $row['endTime'], $row['color'],
                $row['effectiveDate'], $row['createdBy'], $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateSchedule(string $tenantId, string $scheduleId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('schedules', $tenantId, 'id', $scheduleId, $fields);
            return;
        }
        $this->updateRows('workforce_schedules', $tenantId, 'id', $scheduleId, $fields);
    }

    /** @return list<array<string, mixed>> */
    public function swaps(string $tenantId): array
    {
        return $this->listRows('swaps', $tenantId, 'workforce_shift_swaps',
            "SELECT id, tenant_id AS tenantId, branch_id AS branchId, schedule_id AS scheduleId,
                    from_employee_id AS fromEmployeeId, to_employee_id AS toEmployeeId,
                    effective_date AS effectiveDate, reason, status, requested_by AS requestedBy,
                    reviewed_by AS reviewedBy, reviewed_at AS reviewedAt,
                    created_at AS createdAt, updated_at AS updatedAt
               FROM workforce_shift_swaps WHERE tenant_id = ?");
    }

    /** @return array<string, mixed>|null */
    public function swap(string $tenantId, string $swapId): ?array
    {
        if ($this->pdo === null) {
            return $this->localFind('swaps', $tenantId, 'id', $swapId);
        }
        return $this->row(
            "SELECT id, tenant_id AS tenantId, branch_id AS branchId, schedule_id AS scheduleId,
                    from_employee_id AS fromEmployeeId, to_employee_id AS toEmployeeId,
                    effective_date AS effectiveDate, reason, status, requested_by AS requestedBy,
                    reviewed_by AS reviewedBy, reviewed_at AS reviewedAt,
                    created_at AS createdAt, updated_at AS updatedAt
               FROM workforce_shift_swaps WHERE id = ? AND tenant_id = ?",
            [$swapId, $tenantId]
        );
    }

    /** @param array<string, mixed> $row */
    public function insertSwap(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['swaps'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO workforce_shift_swaps
             (id, tenant_id, branch_id, schedule_id, from_employee_id, to_employee_id,
              effective_date, reason, status, requested_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['branchId'], $row['scheduleId'],
                $row['fromEmployeeId'], $row['toEmployeeId'], $row['effectiveDate'],
                $row['reason'], $row['requestedBy'], $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateSwap(string $tenantId, string $swapId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('swaps', $tenantId, 'id', $swapId, $fields);
            return;
        }
        $this->updateRows('workforce_shift_swaps', $tenantId, 'id', $swapId, $fields);
    }

    /** @return list<array<string, mixed>> */
    public function reviews(string $tenantId): array
    {
        if ($this->pdo === null) {
            return $this->localRows('reviews', static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId);
        }
        return $this->rows(
            "SELECT r.id, r.tenant_id AS tenantId, r.branch_id AS branchId,
                    r.employee_id AS employeeId, e.name AS employeeName, r.entry_id AS entryId,
                    r.kind, r.clock_in AS clockIn, r.clock_out AS clockOut,
                    r.break_minutes AS breakMinutes, r.reason, r.status,
                    r.requested_by AS requestedBy, r.reviewed_by AS reviewedBy,
                    r.reviewed_at AS reviewedAt, r.created_at AS createdAt, r.updated_at AS updatedAt
               FROM workforce_time_reviews r
               LEFT JOIN employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
              WHERE r.tenant_id = ?",
            [$tenantId]
        );
    }

    /** @return array<string, mixed>|null */
    public function review(string $tenantId, string $reviewId): ?array
    {
        foreach ($this->reviews($tenantId) as $row) {
            if ((string) ($row['id'] ?? '') === $reviewId) {
                return $row;
            }
        }
        return null;
    }

    /** @param array<string, mixed> $row */
    public function insertReview(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['reviews'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO workforce_time_reviews
             (id, tenant_id, branch_id, employee_id, entry_id, kind, clock_in, clock_out,
              break_minutes, reason, status, requested_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'requested', ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['branchId'], $row['employeeId'], $row['kind'],
                $row['clockIn'], $row['clockOut'], (int) $row['breakMinutes'], $row['reason'],
                $row['requestedBy'], $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateReview(string $tenantId, string $reviewId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('reviews', $tenantId, 'id', $reviewId, $fields);
            return;
        }
        $this->updateRows('workforce_time_reviews', $tenantId, 'id', $reviewId, $fields);
    }

    /* ------------------------------------------------------------------ *
     * Time entries
     * ------------------------------------------------------------------ */

    /** @return list<array<string, mixed>> */
    public function entries(string $tenantId): array
    {
        if ($this->pdo === null) {
            return $this->localRows('entries', static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId);
        }
        return $this->rows(
            "SELECT te.id, te.tenant_id AS tenantId, te.employee_id AS employeeId,
                    e.name AS employeeName, te.branch_id AS branchId, te.clock_in AS clockIn,
                    te.clock_out AS clockOut, te.break_minutes AS breakMinutes,
                    te.break_started_at AS breakStartedAt, te.notes, te.status,
                    te.approved_by AS approvedBy, te.approved_at AS approvedAt,
                    te.overtime_minutes AS overtimeMinutes, te.overtime_status AS overtimeStatus,
                    te.overtime_requested_at AS overtimeRequestedAt,
                    te.overtime_reviewed_by AS overtimeReviewedBy,
                    te.overtime_reviewed_at AS overtimeReviewedAt,
                    COALESCE(te.pay_type, e.pay_type) AS payType,
                    COALESCE(te.pay_rate_minor, e.pay_rate_minor) AS payRateMinor,
                    COALESCE(te.pay_period, e.pay_period) AS payPeriod,
                    COALESCE(te.currency, e.currency) AS currency,
                    te.clock_in_lat AS clockInLat, te.clock_in_lng AS clockInLng,
                    te.clock_in_distance_meters AS clockInDistanceMeters,
                    te.clock_source AS clockSource, te.schedule_id AS scheduleId,
                    te.scheduled_start AS scheduledStart, te.scheduled_end AS scheduledEnd,
                    te.late_minutes AS lateMinutes, te.early_minutes AS earlyMinutes,
                    te.created_at AS createdAt, te.updated_at AS updatedAt,
                    (SELECT r.status FROM workforce_time_reviews r
                      WHERE r.tenant_id = te.tenant_id AND r.entry_id = te.id
                      ORDER BY r.created_at DESC LIMIT 1) AS reviewStatus
               FROM time_entries te
               JOIN employees e ON e.id = te.employee_id AND e.tenant_id = te.tenant_id
              WHERE te.tenant_id = ?",
            [$tenantId]
        );
    }

    /** @return array<string, mixed>|null */
    public function entry(string $tenantId, string $entryId): ?array
    {
        if ($this->pdo === null) {
            return $this->localFind('entries', $tenantId, 'id', $entryId);
        }
        foreach ($this->entries($tenantId) as $row) {
            if ((string) ($row['id'] ?? '') === $entryId) {
                return $row;
            }
        }
        return null;
    }

    /** @return array<string, mixed>|null */
    public function openEntry(string $tenantId, string $employeeId): ?array
    {
        foreach ($this->entries($tenantId) as $row) {
            if ((string) ($row['employeeId'] ?? '') === $employeeId
                && ($row['clockOut'] ?? null) === null) {
                return $row;
            }
        }
        return null;
    }

    /** @param array<string, mixed> $row */
    public function insertEntry(array $row): void
    {
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use ($row): void {
                $state['entries'][] = $row;
            });
            return;
        }
        $this->exec(
            "INSERT INTO time_entries
             (id, tenant_id, employee_id, branch_id, clock_in, clock_out, break_minutes,
              break_started_at, notes, status, pay_type, pay_rate_minor, pay_period, currency,
              clock_in_lat, clock_in_lng, clock_in_distance_meters, clock_source, schedule_id,
              scheduled_start, scheduled_end, late_minutes, early_minutes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                $row['id'], $row['tenantId'], $row['employeeId'], $row['branchId'], $row['clockIn'],
                $row['clockOut'] ?? null, (int) ($row['breakMinutes'] ?? 0),
                $row['breakStartedAt'] ?? null, (string) ($row['notes'] ?? ''), $row['status'],
                $row['payType'] ?? null, $row['payRateMinor'] ?? null, $row['payPeriod'] ?? null,
                $row['currency'] ?? null, $row['clockInLat'] ?? null, $row['clockInLng'] ?? null,
                $row['clockInDistanceMeters'] ?? null, $row['clockSource'] ?? 'web',
                $row['scheduleId'] ?? null, $row['scheduledStart'] ?? null,
                $row['scheduledEnd'] ?? null, (int) ($row['lateMinutes'] ?? 0),
                (int) ($row['earlyMinutes'] ?? 0), $row['createdAt'], $row['updatedAt']
            ]
        );
    }

    /** @param array<string, mixed> $fields */
    public function updateEntry(string $tenantId, string $entryId, array $fields): void
    {
        if ($this->pdo === null) {
            $this->localFieldUpdate('entries', $tenantId, 'id', $entryId, $fields);
            return;
        }
        $this->updateRows('time_entries', $tenantId, 'id', $entryId, $fields);
    }

    /**
     * Conditional correction write mirroring the Cloudflare PATCH branch, which
     * returns `time_entry_changed` when the row is no longer in a reviewable state.
     *
     * @param array<string, mixed> $fields
     * @param list<string> $statuses
     */
    public function updateEntryWithStatus(string $tenantId, string $entryId, array $fields, array $statuses): int
    {
        if ($fields === [] || $statuses === []) {
            return 0;
        }
        $localFields = [];
        foreach ($fields as $field => $value) {
            $localFields[self::localFieldName((string) $field)] = $value;
        }
        if ($this->pdo === null) {
            $changed = 0;
            LocalState::update(static function (array &$state) use (
                $tenantId, $entryId, $localFields, $statuses, &$changed
            ): void {
                foreach ($state['entries'] as $index => $row) {
                    if ((string) ($row['tenantId'] ?? '') !== $tenantId
                        || (string) ($row['id'] ?? '') !== $entryId
                        || !in_array((string) ($row['status'] ?? ''), $statuses, true)) {
                        continue;
                    }
                    $state['entries'][$index] = array_merge($row, $localFields);
                    $changed = 1;
                    break;
                }
            });
            return $changed;
        }

        $assignments = [];
        $values = [];
        foreach ($fields as $field => $value) {
            $assignments[] = self::columnName((string) $field) . ' = ?';
            $values[] = $value;
        }
        $values[] = $entryId;
        $values[] = $tenantId;
        foreach ($statuses as $status) {
            $values[] = $status;
        }
        $placeholders = implode(', ', array_fill(0, count($statuses), '?'));
        return $this->exec(
            sprintf(
                'UPDATE time_entries SET %s WHERE id = ? AND tenant_id = ? AND status IN (%s)',
                implode(', ', $assignments),
                $placeholders
            ),
            $values
        );
    }

    public function deleteEntry(string $tenantId, string $entryId): void
    {
        if ($this->pdo === null) {
            $this->localDelete('entries', $tenantId, 'id', $entryId);
            return;
        }
        $this->exec('DELETE FROM time_entries WHERE id = ? AND tenant_id = ?', [$entryId, $tenantId]);
    }

    /** @return list<array<string, mixed>> */
    public function audit(string $tenantId, string $entryId): array
    {
        if ($this->pdo === null) {
            $rows = $this->localRows('audit', static function (array $row) use ($tenantId, $entryId): bool {
                return (string) ($row['tenantId'] ?? '') === $tenantId
                    && (string) ($row['entityId'] ?? '') === $entryId;
            });
            $result = array_map(static function (array $row): array {
                return [
                    'at' => $row['createdAt'] ?? '',
                    'actorId' => $row['actorId'] ?? '',
                    'action' => $row['action'] ?? '',
                    'reason' => (string) ($row['reason'] ?? ''),
                    'previous' => Support::safeJson($row['previousJson'] ?? null),
                    'current' => Support::safeJson($row['currentJson'] ?? $row['detailsJson'] ?? null)
                ];
            }, $rows);
            usort($result, static fn(array $a, array $b): int => strcmp((string) $b['at'], (string) $a['at']));
            return array_slice($result, 0, 200);
        }

        $corrections = $this->rows(
            "SELECT created_at AS at, actor_id AS actorId, action, reason,
                    previous_json AS previousJson, current_json AS currentJson
               FROM employee_time_audit WHERE tenant_id = ? AND entry_id = ?
              ORDER BY created_at DESC LIMIT 100",
            [$tenantId, $entryId]
        );
        $events = $this->rows(
            "SELECT created_at AS at, actor_id AS actorId, action, details_json AS detailsJson
               FROM audit_events
              WHERE tenant_id = ? AND entity_type = 'time_entry' AND entity_id = ?
              ORDER BY created_at DESC LIMIT 100",
            [$tenantId, $entryId]
        );
        $rows = [];
        foreach ($corrections as $row) {
            $rows[] = [
                'at' => $row['at'],
                'actorId' => $row['actorId'],
                'action' => $row['action'],
                'reason' => (string) ($row['reason'] ?? ''),
                'previous' => Support::safeJson($row['previousJson'] ?? null),
                'current' => Support::safeJson($row['currentJson'] ?? null)
            ];
        }
        foreach ($events as $row) {
            $rows[] = [
                'at' => $row['at'],
                'actorId' => $row['actorId'],
                'action' => $row['action'],
                'reason' => '',
                'previous' => [],
                'current' => Support::safeJson($row['detailsJson'] ?? null)
            ];
        }
        usort($rows, static fn(array $a, array $b): int => strcmp((string) $b['at'], (string) $a['at']));
        return $rows;
    }

    /**
     * @param array<string, mixed> $details
     */
    public function auditEvent(
        string $tenantId,
        string $actorId,
        string $action,
        string $entityType,
        string $entityId,
        array $details = [],
        ?string $reason = null,
        mixed $previous = null,
        mixed $current = null
    ): void {
        $at = Support::now();
        if ($this->pdo === null) {
            LocalState::update(static function (array &$state) use (
                $tenantId, $actorId, $action, $entityType, $entityId, $details, $at, $reason, $previous, $current
            ): void {
                $state['audit'][] = [
                    'tenantId' => $tenantId,
                    'entityType' => $entityType,
                    'entityId' => $entityId,
                    'actorId' => $actorId,
                    'action' => $action,
                    'reason' => $reason ?? '',
                    'previousJson' => $previous === null ? null : Support::encodeJson($previous),
                    'currentJson' => $current === null ? Support::encodeJson($details) : Support::encodeJson($current),
                    'detailsJson' => Support::encodeJson($details),
                    'createdAt' => $at
                ];
            });
            return;
        }
        if ($entityType === 'time_entry' && $reason !== null) {
            $this->exec(
                "INSERT INTO employee_time_audit
                 (id, tenant_id, entry_id, actor_id, action, previous_json, current_json, reason, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    Support::id(), $tenantId, $entityId, $actorId, $action,
                    $previous === null ? null : Support::encodeJson($previous),
                    Support::encodeJson($current ?? $details), $reason, $at
                ]
            );
            return;
        }
        $this->exec(
            "INSERT INTO audit_events
             (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [Support::id(), $tenantId, $actorId, $action, $entityType, $entityId, Support::encodeJson($details), $at]
        );
    }

    /* ------------------------------------------------------------------ *
     * Access and entitlement helpers
     * ------------------------------------------------------------------ */

    /** @return array<string, mixed> */
    private function localAccessRow(string $tenantId): ?array
    {
        $tenant = LocalState::tenant($tenantId);
        if ($tenant === null) {
            return null;
        }
        $planId = (string) ($tenant['planId'] ?? $tenant['plan_id'] ?? '');
        $planName = (string) ($tenant['planName'] ?? $tenant['plan'] ?? '');
        $plan = null;
        foreach (LocalState::fixture('plans') as $candidate) {
            if (!is_array($candidate)) {
                continue;
            }
            if ($planId !== '' && (string) ($candidate['id'] ?? '') === $planId) {
                $plan = $candidate;
                break;
            }
        }
        if ($plan === null && $planName !== '') {
            foreach (LocalState::fixture('plans') as $candidate) {
                if (is_array($candidate) && (string) ($candidate['name'] ?? '') === $planName) {
                    $plan = $candidate;
                    break;
                }
            }
        }
        if ($plan === null) {
            throw new HttpError(404, 'workspace_not_found');
        }

        $entitlements = $tenant['entitlementsJson'] ?? $tenant['entitlements_json'] ?? null;
        if ($entitlements === null) {
            $entitlements = $plan['entitlementsJson'] ?? $plan['entitlements_json'] ?? $plan['entitlements'] ?? null;
        }
        return [
            'tenantId' => $tenantId,
            'planId' => $planId !== '' ? $planId : (string) ($plan['id'] ?? ''),
            'planRecordId' => (string) ($plan['id'] ?? ''),
            'planName' => $planName !== '' ? $planName : (string) ($plan['name'] ?? ''),
            'status' => (string) ($tenant['status'] ?? 'ACTIVE'),
            'paidUntil' => $tenant['paidUntil'] ?? $tenant['paid_until'] ?? null,
            'trialStart' => $tenant['trialStart'] ?? $tenant['trial_start'] ?? null,
            'trialEnd' => $tenant['trialEnd'] ?? $tenant['trial_end'] ?? null,
            'grandfathered' => $tenant['grandfathered'] ?? 0,
            'planSnapshotJson' => $tenant['planSnapshotJson'] ?? $tenant['plan_snapshot_json'] ?? null,
            'maxItems' => $plan['maxItems'] ?? $plan['max_items'] ?? null,
            'maxEmployees' => $plan['maxEmployees'] ?? $plan['max_employees'] ?? null,
            'maxBranches' => $plan['maxBranches'] ?? $plan['max_branches'] ?? null,
            'maxTerminals' => $plan['maxTerminals'] ?? $plan['max_terminals'] ?? null,
            'entitlementsJson' => $entitlements
        ];
    }

    private static function safeInteger(mixed $value): ?int
    {
        if (is_int($value)) {
            return $value;
        }
        if (is_string($value) && preg_match('/^-?\d+$/', trim($value)) === 1) {
            return (int) trim($value);
        }
        return null;
    }

    /** Mirrors Cloudflare's `Number(snapshot.maxX) || 1` for plan snapshots. */
    private static function snapshotLimit(mixed $snapshot, string $key): int
    {
        $value = is_array($snapshot) ? ($snapshot[$key] ?? null) : null;
        if (is_int($value)) {
            return $value === 0 ? 1 : $value;
        }
        if (is_float($value)) {
            return $value == 0.0 ? 1 : (int) $value;
        }
        if (is_bool($value)) {
            return 1;
        }
        if (is_string($value) && is_numeric(trim($value))) {
            $number = trim($value) + 0;
            return $number == 0 ? 1 : (int) $number;
        }
        return 1;
    }

    private static function hasText(mixed $value): bool
    {
        return is_string($value) && trim($value) !== '';
    }

    private static function decodeValue(mixed $value): mixed
    {
        if (!is_string($value) || $value === '') {
            return $value;
        }
        try {
            return json_decode($value, true, 512, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return null;
        }
    }

    private static function nullableString(mixed $value): ?string
    {
        if (!is_string($value)) {
            return null;
        }
        $trimmed = trim($value);
        return $trimmed === '' ? null : $trimmed;
    }

    private static function deriveBillingStatus(string $status, ?string $paidUntil, ?string $trialEnd): string
    {
        if ($status === 'SUSPENDED') {
            return 'canceled';
        }
        if ($status === 'EXPIRED') {
            return 'expired';
        }
        $horizon = $status === 'TRIAL' ? ($trialEnd ?: $paidUntil) : $paidUntil;
        if ($horizon !== null && substr($horizon, 0, 10) < gmdate('Y-m-d')) {
            return 'expired';
        }
        return $status === 'TRIAL' ? 'trialing' : 'active';
    }

    private static function daysUntil(?string $date): int
    {
        if ($date === null) {
            return 0;
        }
        $difference = strtotime(substr($date, 0, 10) . 'T00:00:00Z') - strtotime(gmdate('Y-m-d') . 'T00:00:00Z');
        return $difference === false ? 0 : max(0, (int) ceil($difference / 86_400));
    }

    /** @return array{features: array<string, bool>, limits: array<string, int>} */
    private static function parseEntitlements(
        mixed $raw,
        int $maxItems,
        int $maxEmployees,
        int $maxBranches,
        int $maxTerminals
    ): array {
        $features = [
            'barcode_scanning' => true,
            'reports' => true,
            'web_push' => true,
            'ai_forecast' => false,
            'waste_audit' => false,
            'auto_order' => false,
            'pdf_export' => false,
            'excel_export' => false,
            'timesheets' => false,
            'branch_transfer' => false,
            'api_access' => false
        ];
        $limits = [
            'max_items' => $maxItems,
            'max_employees' => $maxEmployees,
            'max_branches' => $maxBranches,
            'max_terminals' => $maxTerminals
        ];

        if (!is_string($raw) || $raw === '') {
            return ['features' => $features, 'limits' => $limits];
        }
        $decoded = self::decodeValue($raw);
        if (!is_array($decoded) || array_is_list($decoded)) {
            return ['features' => $features, 'limits' => $limits];
        }
        $rawFeatures = $decoded['features'] ?? null;
        if (is_array($rawFeatures) && !array_is_list($rawFeatures)) {
            foreach ($features as $key => $unused) {
                if (is_bool($rawFeatures[$key] ?? null)) {
                    $features[$key] = $rawFeatures[$key];
                }
            }
        }
        $rawLimits = $decoded['limits'] ?? null;
        if (is_array($rawLimits) && !array_is_list($rawLimits)) {
            foreach ($limits as $key => $unused) {
                $value = self::safeInteger($rawLimits[$key] ?? null);
                if ($value !== null && $value >= 0) {
                    $limits[$key] = $value;
                }
            }
        }
        return ['features' => $features, 'limits' => $limits];
    }

    /* ------------------------------------------------------------------ *
     * Generic helpers
     * ------------------------------------------------------------------ */

    /** @return list<array<string, mixed>> */
    public function listRows(string $key, string $tenantId, string $table, string $select): array
    {
        if ($this->pdo === null) {
            return $this->localRows($key, static fn(array $row): bool =>
                (string) ($row['tenantId'] ?? '') === $tenantId);
        }
        return $this->rows($select, [$tenantId]);
    }

    /** @return list<array<string, mixed>> */
    private function rows(string $sql, array $params = []): array
    {
        if ($this->pdo === null) {
            return [];
        }
        $statement = $this->pdo->prepare($sql);
        $statement->execute($params);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        return is_array($rows) ? $rows : [];
    }

    /** @return array<string, mixed>|null */
    private function row(string $sql, array $params = []): ?array
    {
        $row = $this->rows($sql, $params)[0] ?? null;
        return is_array($row) ? $row : null;
    }

    private function exec(string $sql, array $params = []): int
    {
        if ($this->pdo === null) {
            return 0;
        }
        $statement = $this->pdo->prepare($sql);
        $statement->execute($params);
        return $statement->rowCount();
    }

    /** @param array<string, mixed> $fields */
    private function updateRows(string $table, string $tenantId, string $idColumn, string $id, array $fields): int
    {
        if ($fields === []) {
            return 0;
        }
        $assignments = [];
        $values = [];
        foreach ($fields as $field => $value) {
            $assignments[] = self::columnName($field) . ' = ?';
            $values[] = $value;
        }
        $values[] = $id;
        $values[] = $tenantId;
        return $this->exec(
            sprintf('UPDATE %s SET %s WHERE %s = ? AND tenant_id = ?', $table, implode(', ', $assignments), $idColumn),
            $values
        );
    }

    /** @param array<string, mixed> $fields */
    private function localFieldUpdate(string $key, string $tenantId, string $fieldName, string $id, array $fields): void
    {
        LocalState::update(static function (array &$state) use ($key, $tenantId, $fieldName, $id, $fields): void {
            foreach ($state[$key] as $index => $row) {
                if ((string) ($row['tenantId'] ?? '') === $tenantId
                    && (string) ($row[$fieldName] ?? '') === $id) {
                    $localFields = [];
                    foreach ($fields as $field => $value) {
                        $localFields[self::localFieldName($field)] = $value;
                    }
                    $state[$key][$index] = array_merge($row, $localFields);
                    return;
                }
            }
        });
    }

    private function localDelete(string $key, string $tenantId, string $fieldName, string $id): void
    {
        LocalState::update(static function (array &$state) use ($key, $tenantId, $fieldName, $id): void {
            $state[$key] = array_values(array_filter(
                $state[$key],
                static fn(array $row): bool => !((string) ($row['tenantId'] ?? '') === $tenantId
                    && (string) ($row[$fieldName] ?? '') === $id)
            ));
        });
    }

    private static function columnName(string $field): string
    {
        if (str_contains($field, '_')) {
            return $field;
        }
        return strtolower((string) preg_replace('/(?<!^)[A-Z]/', '_$0', $field));
    }

    private static function localFieldName(string $field): string
    {
        if (!str_contains($field, '_')) {
            return $field;
        }
        return lcfirst(str_replace(' ', '', ucwords(str_replace('_', ' ', $field))));
    }

    /** @return array<string, mixed>|null */
    private function localFind(string $key, string $tenantId, string $fieldName, string $id): ?array
    {
        foreach ($this->localRows($key, static fn(array $row): bool =>
            (string) ($row['tenantId'] ?? '') === $tenantId
            && (string) ($row[$fieldName] ?? '') === $id) as $row) {
            return $row;
        }
        return null;
    }

    /** @return list<array<string, mixed>> */
    private function localRows(string $key, ?callable $predicate = null): array
    {
        $state = LocalState::read();
        $rows = $state[$key] ?? [];
        if (!is_array($rows)) {
            return [];
        }
        if ($predicate === null) {
            return array_values($rows);
        }
        return array_values(array_filter($rows, static fn(mixed $row): bool => is_array($row) && $predicate($row)));
    }
}
