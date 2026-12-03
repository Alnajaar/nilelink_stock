<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Request;
use NileLink\Security\HttpError;
use NileLink\Security\RateLimit;
use NileLink\Tenant\Access;
use NileLink\Tenant\Audit;
use NileLink\Tenant\Billing;
use NileLink\Tenant\Ids;
use NileLink\Tenant\Rows;
use PDO;
use Throwable;

/** Tenant-scoped billing endpoints owned by this port (not /api/tenants). */
final class TenantHandler implements Handler
{
    public static function handles(Request $request): bool
    {
        if ($request->method === 'GET') {
            return $request->path === '/api/tenant/billing';
        }
        if ($request->method === 'POST') {
            return in_array($request->path, ['/api/tenant/activate-code', '/api/tenant/renewal-request'], true);
        }
        return false;
    }

    public static function handle(Request $request): ApiResult
    {
        if ($request->method === 'GET') {
            return self::billing($request);
        }
        if ($request->path === '/api/tenant/activate-code') {
            return self::activateCode($request);
        }
        return self::renewalRequest($request);
    }

    private static function billing(Request $request): ApiResult
    {
        $user = Access::requireUser($request);
        $tenantId = Access::stringValue($request->query['tenantId'] ?? '');
        if ($tenantId === '') {
            $tenantId = Access::requireTenantId($user);
        }
        Access::assertTenantScope($user, $tenantId);
        Access::requireOwner($user);

        if (Access::fixtureMode()) {
            return ApiResult::ok([
                'success' => true,
                'billing' => ['invoices' => [], 'codes' => [], 'renewalRequests' => []]
            ]);
        }

        $pdo = Access::requirePdo();

        $invoiceStatement = $pdo->prepare(
            'SELECT id, amount_minor AS amountMinor, currency, plan_id AS planId,
                    term_months AS termMonths, status, issued_at AS issuedAt,
                    paid_at AS paidAt, note
               FROM tenant_invoices WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 50'
        );
        $invoiceStatement->execute([$tenantId]);
        $invoices = [];
        foreach ($invoiceStatement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $invoices[] = [
                    'id' => Rows::string($row['id'] ?? null),
                    'amountMinor' => Rows::integer($row['amountMinor'] ?? 0),
                    'currency' => Rows::string($row['currency'] ?? null),
                    'planId' => Rows::string($row['planId'] ?? null),
                    'termMonths' => Rows::nullableInteger($row['termMonths'] ?? null),
                    'status' => Rows::string($row['status'] ?? null),
                    'issuedAt' => Rows::string($row['issuedAt'] ?? null),
                    'paidAt' => Rows::nullableString($row['paidAt'] ?? null),
                    'note' => Rows::nullableString($row['note'] ?? null)
                ];
            }
        }

        $codeStatement = $pdo->prepare(
            'SELECT id, plan_id AS planId, term_months AS termMonths, amount_minor AS amountMinor,
                    currency, code_hint AS codeHint, issued_at AS issuedAt, expires_at AS expiresAt,
                    used_at AS usedAt, revoked_at AS revokedAt
               FROM license_codes WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 50'
        );
        $codeStatement->execute([$tenantId]);
        $codes = [];
        foreach ($codeStatement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $codes[] = [
                    'id' => Rows::string($row['id'] ?? null),
                    'planId' => Rows::string($row['planId'] ?? null),
                    'termMonths' => Rows::integer($row['termMonths'] ?? 0),
                    'amountMinor' => Rows::integer($row['amountMinor'] ?? 0),
                    'currency' => Rows::string($row['currency'] ?? null),
                    'codeHint' => Rows::string($row['codeHint'] ?? null),
                    'issuedAt' => Rows::string($row['issuedAt'] ?? null),
                    'expiresAt' => Rows::string($row['expiresAt'] ?? null),
                    'usedAt' => Rows::nullableString($row['usedAt'] ?? null),
                    'revokedAt' => Rows::nullableString($row['revokedAt'] ?? null)
                ];
            }
        }

        $renewalStatement = $pdo->prepare(
            'SELECT id, plan_id AS planId, term_months AS termMonths, status, note,
                    created_at AS createdAt, resolved_at AS resolvedAt
               FROM renewal_requests WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20'
        );
        $renewalStatement->execute([$tenantId]);
        $renewals = [];
        foreach ($renewalStatement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $renewals[] = [
                    'id' => Rows::string($row['id'] ?? null),
                    'planId' => Rows::string($row['planId'] ?? null),
                    'termMonths' => Rows::integer($row['termMonths'] ?? 0),
                    'status' => Rows::string($row['status'] ?? null),
                    'note' => Rows::nullableString($row['note'] ?? null),
                    'createdAt' => Rows::string($row['createdAt'] ?? null),
                    'resolvedAt' => Rows::nullableString($row['resolvedAt'] ?? null)
                ];
            }
        }

        return ApiResult::ok([
            'success' => true,
            'billing' => ['invoices' => $invoices, 'codes' => $codes, 'renewalRequests' => $renewals]
        ]);
    }

    private static function activateCode(Request $request): ApiResult
    {
        Access::assertSameOrigin($request);
        $user = Access::requireUser($request);
        $tenantId = Access::requireTenantId($user);
        Access::requireOwner($user);

        $body = Access::body($request, 8192);
        $code = trim(Access::stringValue($body['code'] ?? null));
        if (strlen($code) < 20 || strlen($code) > 512) {
            throw new HttpError(400, 'invalid_activation_code');
        }

        $pdo = Access::requirePdo();
        RateLimit::hit($pdo, 'tenant.activate-code', $user['id'] . ':' . $tenantId, 30, 900, 'activation_rate_limited');
        $secret = Billing::secret();
        $payload = Billing::verifyCode($secret, $code);
        if ($payload === null || Access::stringValue($payload['t'] ?? null) !== $tenantId) {
            throw new HttpError(400, 'invalid_activation_code');
        }

        $statement = $pdo->prepare(
            'SELECT id, tenant_id AS tenantId, plan_id AS planId, term_months AS termMonths,
                    used_at AS usedAt, revoked_at AS revokedAt, expires_at AS expiresAt,
                    amount_minor AS amountMinor, currency
               FROM license_codes WHERE code_hash = ?'
        );
        $statement->execute([Billing::hashCode($code)]);
        $record = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($record)) {
            throw new HttpError(400, 'invalid_activation_code');
        }
        if (Access::stringValue($record['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'activation_code_other_workspace');
        }
        if (Rows::nullableString($record['usedAt'] ?? null) !== null) {
            throw new HttpError(409, 'activation_code_used');
        }
        if (Rows::nullableString($record['revokedAt'] ?? null) !== null) {
            throw new HttpError(409, 'activation_code_revoked');
        }
        if (strtotime((string) ($record['expiresAt'] ?? '')) < time()) {
            throw new HttpError(410, 'activation_code_expired');
        }

        $planId = Rows::string($record['planId'] ?? null);
        $planStatement = $pdo->prepare('SELECT id FROM plans WHERE id = ?');
        $planStatement->execute([$planId]);
        if ($planStatement->fetch(PDO::FETCH_ASSOC) === false) {
            throw new HttpError(409, 'activation_plan_missing');
        }

        $tenantStatement = $pdo->prepare('SELECT paid_until AS paidUntil, status FROM tenants WHERE id = ?');
        $tenantStatement->execute([$tenantId]);
        $tenant = $tenantStatement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($tenant)) {
            throw new HttpError(404, 'tenant_not_found');
        }

        $termMonths = Rows::integer($record['termMonths'] ?? 0);
        $currentPaidUntil = Access::stringValue($tenant['status'] ?? null) === 'ACTIVE'
            ? Rows::nullableString($tenant['paidUntil'] ?? null)
            : null;
        $paidUntil = $termMonths >= 1200
            ? Billing::lifetimeUntil()
            : Billing::extendPaidUntil($currentPaidUntil, $termMonths);
        $now = Billing::now();
        $invoiceId = Ids::uuid();
        $codeId = Rows::string($record['id'] ?? null);
        $details = ['planId' => $planId, 'termMonths' => $termMonths, 'paidUntil' => $paidUntil];

        try {
            $pdo->beginTransaction();
            $updateTenant = $pdo->prepare(
                "UPDATE tenants SET plan_id = ?, status = 'ACTIVE', paid_until = ? WHERE id = ?"
            );
            $updateTenant->execute([$planId, $paidUntil, $tenantId]);
            $useCode = $pdo->prepare('UPDATE license_codes SET used_at = ?, used_by = ? WHERE id = ?');
            $useCode->execute([$now, Access::stringValue($user['id'] ?? null), $codeId]);
            $invoice = $pdo->prepare(
                'INSERT INTO tenant_invoices
                   (id, tenant_id, amount_minor, currency, plan_id, term_months, status,
                    issued_at, paid_at, note, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, \'paid\', ?, ?, ?, ?)'
            );
            $invoice->execute([
                $invoiceId,
                $tenantId,
                Rows::integer($record['amountMinor'] ?? 0),
                Rows::string($record['currency'] ?? null),
                $planId,
                $termMonths,
                $now,
                $now,
                'Activation code ' . Access::stringValue($payload['n'] ?? null),
                Access::stringValue($user['id'] ?? null)
            ]);
            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        }

        Audit::tenant($pdo, Access::stringValue($user['id'] ?? null), $tenantId, 'billing.code_redeemed', 'license_code', $codeId, $details);
        Audit::admin($pdo, Access::stringValue($user['id'] ?? null), 'billing.code_redeemed', 'tenant', $tenantId, $details);

        return ApiResult::ok(['success' => true, 'planId' => $planId, 'paidUntil' => $paidUntil, 'invoiceId' => $invoiceId]);
    }

    private static function renewalRequest(Request $request): ApiResult
    {
        Access::assertSameOrigin($request);
        $user = Access::requireUser($request);
        $tenantId = Access::requireTenantId($user);
        Access::requireOwner($user);

        $body = Access::body($request, 4096);
        $planId = Access::stringValue($body['planId'] ?? null);
        $termMonths = Access::integerValue($body['termMonths'] ?? null);
        if ($planId === '' || $termMonths === null || $termMonths < 1 || $termMonths > 1200) {
            throw new HttpError(400, 'invalid_renewal_request');
        }
        $noteValue = $body['note'] ?? null;
        $note = is_string($noteValue) ? Access::truncate(trim($noteValue), 1000) : null;

        $pdo = Access::requirePdo();
        $planStatement = $pdo->prepare('SELECT id FROM plans WHERE id = ?');
        $planStatement->execute([$planId]);
        if ($planStatement->fetch(PDO::FETCH_ASSOC) === false) {
            throw new HttpError(404, 'plan_not_found');
        }

        $requestId = Ids::uuid();
        $statement = $pdo->prepare(
            'INSERT INTO renewal_requests
               (id, tenant_id, requested_by, plan_id, term_months, status, note, created_at)
             VALUES (?, ?, ?, ?, ?, \'pending\', ?, ?)'
        );
        $statement->execute([
            $requestId,
            $tenantId,
            Access::stringValue($user['id'] ?? null),
            $planId,
            $termMonths,
            $note,
            Billing::now()
        ]);

        $details = ['planId' => $planId, 'termMonths' => $termMonths];
        Audit::tenant($pdo, Access::stringValue($user['id'] ?? null), $tenantId, 'billing.renewal_requested', 'renewal_request', $requestId, $details);
        Audit::admin($pdo, Access::stringValue($user['id'] ?? null), 'billing.renewal_requested', 'tenant', $tenantId, $details);

        return ApiResult::ok(['success' => true, 'requestId' => $requestId], 201);
    }
}
