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
use NileLink\Tenant\Mail;
use NileLink\Tenant\Rows;
use NileLink\Tenant\Support as SupportStore;
use PDO;
use Throwable;

/** Platform-admin billing, support inbox, and audit endpoints. */
final class SuperAdminHandler implements Handler
{
    private const GET_PATHS = [
        '/api/superadmin/audit',
        '/api/superadmin/analytics',
        '/api/superadmin/license-codes',
        '/api/superadmin/renewal-requests',
        '/api/superadmin/support-tickets'
    ];

    public static function handles(Request $request): bool
    {
        if ($request->method === 'GET') {
            return in_array($request->path, self::GET_PATHS, true);
        }
        if ($request->method === 'POST') {
            if ($request->path === '/api/superadmin/license-codes') {
                return true;
            }
            return preg_match(
                '#^/api/superadmin/(?:license-codes/[^/]+/[^/]+|renewal-requests/[^/]+/[^/]+|support-tickets/[^/]+/[^/]+)$#',
                $request->path
            ) === 1;
        }
        return false;
    }

    public static function handle(Request $request): ApiResult
    {
        if ($request->method === 'POST') {
            Access::assertSameOrigin($request);
        }
        $user = Access::requireUser($request);
        Access::requirePlatform($user);

        if ($request->method === 'GET') {
            return match ($request->path) {
                '/api/superadmin/audit' => self::audit($request),
                '/api/superadmin/analytics' => self::analytics(),
                '/api/superadmin/license-codes' => self::licenseCodes(),
                '/api/superadmin/renewal-requests' => self::renewalRequests(),
                '/api/superadmin/support-tickets' => self::supportTickets(),
                default => throw new HttpError(404, 'not_found')
            };
        }

        if ($request->path === '/api/superadmin/license-codes') {
            return self::issueCode($request, $user);
        }
        if (preg_match('#^/api/superadmin/license-codes/([^/]+)/([^/]+)$#', $request->path, $matches) === 1) {
            if ($matches[2] !== 'revoke') {
                throw new HttpError(404, 'not_found');
            }
            return self::revokeCode($user, rawurldecode($matches[1]));
        }
        if (preg_match('#^/api/superadmin/renewal-requests/([^/]+)/([^/]+)$#', $request->path, $matches) === 1) {
            if ($matches[2] !== 'resolve') {
                throw new HttpError(404, 'not_found');
            }
            return self::resolveRequest($request, $user, rawurldecode($matches[1]));
        }
        preg_match('#^/api/superadmin/support-tickets/([^/]+)/([^/]+)$#', $request->path, $matches);
        return self::supportAction($request, $user, rawurldecode((string) ($matches[1] ?? '')), (string) ($matches[2] ?? ''));
    }

    private static function audit(Request $request): ApiResult
    {
        $limit = Access::integerValue($request->query['limit'] ?? null) ?? 100;
        $limit = max(1, min(500, $limit));
        if (Access::fixtureMode()) {
            return ApiResult::ok(['success' => true, 'entries' => []]);
        }

        $statement = Access::requirePdo()->prepare(
            'SELECT id, actor_id AS actorId, action, entity_type AS entityType, entity_id AS entityId,
                    details_json AS detailsJson, created_at AS createdAt
               FROM admin_audit_log ORDER BY created_at DESC LIMIT ?'
        );
        $statement->bindValue(1, $limit, PDO::PARAM_INT);
        $statement->execute();
        $entries = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $entries[] = [
                'id' => Rows::string($row['id'] ?? null),
                'actorId' => Rows::nullableString($row['actorId'] ?? null),
                'action' => Rows::string($row['action'] ?? null),
                'entityType' => Rows::nullableString($row['entityType'] ?? null),
                'entityId' => Rows::nullableString($row['entityId'] ?? null),
                'details' => Rows::object($row['detailsJson'] ?? null),
                'createdAt' => Rows::string($row['createdAt'] ?? null)
            ];
        }
        return ApiResult::ok(['success' => true, 'entries' => $entries]);
    }

    private static function analytics(): ApiResult
    {
        if (Access::fixtureMode()) {
            return ApiResult::ok(['success' => true, 'analytics' => [
                'totalTenants' => 0,
                'activeTenants' => 0,
                'monthlyRecurringRevenueMinor' => 0
            ]]);
        }

        $pdo = Access::requirePdo();
        $counts = $pdo->query(
            "SELECT COUNT(*) AS totalTenants,
                    SUM(CASE WHEN status IN ('ACTIVE', 'TRIAL') THEN 1 ELSE 0 END) AS activeTenants
               FROM tenants"
        )->fetch(PDO::FETCH_ASSOC);
        $revenue = $pdo->query(
            "SELECT SUM(p.price_minor) AS monthlyRecurringRevenueMinor
               FROM tenants t JOIN plans p ON p.id = t.plan_id
              WHERE t.status = 'ACTIVE' AND p.billing_period = 'monthly'"
        )->fetch(PDO::FETCH_ASSOC);

        return ApiResult::ok(['success' => true, 'analytics' => [
            'totalTenants' => Rows::integer(is_array($counts) ? ($counts['totalTenants'] ?? 0) : 0),
            'activeTenants' => Rows::integer(is_array($counts) ? ($counts['activeTenants'] ?? 0) : 0),
            'monthlyRecurringRevenueMinor' => Rows::integer(is_array($revenue) ? ($revenue['monthlyRecurringRevenueMinor'] ?? 0) : 0)
        ]]);
    }

    private static function licenseCodes(): ApiResult
    {
        if (Access::fixtureMode()) {
            return ApiResult::ok(['success' => true, 'codes' => []]);
        }

        $statement = Access::requirePdo()->query(
            'SELECT c.id, c.tenant_id AS tenantId, t.name AS tenantName, c.plan_id AS planId,
                    p.name AS planName, c.term_months AS termMonths, c.amount_minor AS amountMinor,
                    c.currency, c.code_hint AS codeHint, c.issued_at AS issuedAt, c.expires_at AS expiresAt,
                    c.used_at AS usedAt, c.revoked_at AS revokedAt, c.emailed_to AS emailedTo
               FROM license_codes c
               JOIN tenants t ON t.id = c.tenant_id
               LEFT JOIN plans p ON p.id = c.plan_id
              ORDER BY c.issued_at DESC LIMIT 200'
        );
        $codes = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $codes[] = [
                'id' => Rows::string($row['id'] ?? null),
                'tenantId' => Rows::string($row['tenantId'] ?? null),
                'tenantName' => Rows::string($row['tenantName'] ?? null),
                'planId' => Rows::string($row['planId'] ?? null),
                'planName' => Rows::nullableString($row['planName'] ?? null),
                'termMonths' => Rows::integer($row['termMonths'] ?? 0),
                'amountMinor' => Rows::integer($row['amountMinor'] ?? 0),
                'currency' => Rows::string($row['currency'] ?? null),
                'codeHint' => Rows::string($row['codeHint'] ?? null),
                'issuedAt' => Rows::string($row['issuedAt'] ?? null),
                'expiresAt' => Rows::string($row['expiresAt'] ?? null),
                'usedAt' => Rows::nullableString($row['usedAt'] ?? null),
                'revokedAt' => Rows::nullableString($row['revokedAt'] ?? null),
                'emailedTo' => Rows::nullableString($row['emailedTo'] ?? null)
            ];
        }
        return ApiResult::ok(['success' => true, 'codes' => $codes]);
    }

    /** @param array<string, mixed> $user */
    private static function issueCode(Request $request, array $user): ApiResult
    {
        $actorId = Access::stringValue($user['id'] ?? null);
        $body = Access::body($request, 4096);
        $tenantId = Access::stringValue($body['tenantId'] ?? null);
        $planId = Access::stringValue($body['planId'] ?? null);
        $termMonths = Access::integerValue($body['termMonths'] ?? null);
        $expiresInDays = Access::integerValue($body['expiresInDays'] ?? 30);
        if ($tenantId === '' || $planId === '' || $termMonths === null || $termMonths < 1 || $termMonths > 1200) {
            throw new HttpError(400, 'invalid_license_code_request');
        }
        if ($expiresInDays === null || $expiresInDays < 1 || $expiresInDays > 365) {
            throw new HttpError(400, 'invalid_code_expiry');
        }
        $sendEmail = ($body['sendEmail'] ?? true) !== false;
        $noteValue = $body['note'] ?? null;
        $note = is_string($noteValue) ? Access::truncate($noteValue, 500) : null;

        $pdo = Access::requirePdo();
        RateLimit::hit($pdo, 'superadmin.license-code.create', $actorId, 60, 900, 'admin_rate_limited');

        $tenantStatement = $pdo->prepare(
            'SELECT id, name, admin_email AS adminEmail, default_language AS language FROM tenants WHERE id = ?'
        );
        $tenantStatement->execute([$tenantId]);
        $tenant = $tenantStatement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($tenant)) {
            throw new HttpError(404, 'tenant_not_found');
        }
        $plan = self::plan($pdo, $planId);
        if ($plan === null) {
            throw new HttpError(404, 'plan_not_found');
        }

        $secret = Billing::secret();
        $expiresAt = Billing::addDays($expiresInDays);
        $generated = Billing::createCode($tenantId, $planId, $termMonths, $expiresAt);
        $amountMinor = Billing::termTotalMinor(
            Rows::integer($plan['priceMinor'] ?? 0),
            Rows::string($plan['billingPeriod'] ?? null),
            $termMonths,
            Billing::discountBps(Rows::string($plan['termDiscountsJson'] ?? null), $termMonths)
        );
        $codeId = Ids::uuid();
        $now = Billing::now();
        $email = Rows::string($tenant['adminEmail'] ?? null);
        $language = Rows::string($tenant['language'] ?? null);

        $statement = $pdo->prepare(
            'INSERT INTO license_codes
               (id, tenant_id, plan_id, term_months, amount_minor, currency, code_hash, code_hint,
                issued_by, issued_at, expires_at, emailed_to, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            $codeId,
            $tenantId,
            $planId,
            $termMonths,
            $amountMinor,
            Rows::string($plan['currency'] ?? null),
            $generated['hash'],
            $generated['hint'],
            $actorId,
            $now,
            $expiresAt,
            $sendEmail ? $email : null,
            $note
        ]);

        $emailSent = false;
        if ($sendEmail) {
            $emailSent = Mail::licenseCode(
                $email,
                Rows::string($tenant['name'] ?? null),
                Rows::string($plan['name'] ?? null),
                $termMonths,
                (string) $generated['code'],
                $expiresAt,
                $language
            );
        }
        Audit::admin($pdo, $actorId, 'billing.code_issued', 'tenant', $tenantId, [
            'planId' => $planId,
            'termMonths' => $termMonths,
            'codeId' => $codeId
        ]);

        return ApiResult::ok([
            'success' => true,
            'code' => [
                'id' => $codeId,
                'code' => $generated['code'],
                'hint' => $generated['hint'],
                'expiresAt' => $expiresAt,
                'amountMinor' => $amountMinor,
                'currency' => Rows::string($plan['currency'] ?? null),
                'emailSent' => $emailSent
            ]
        ], 201);
    }

    /** @param array<string, mixed> $user */
    private static function revokeCode(array $user, string $codeId): ApiResult
    {
        if ($codeId === '') {
            throw new HttpError(404, 'not_found');
        }
        $pdo = Access::requirePdo();
        $statement = $pdo->prepare('SELECT id, used_at AS usedAt FROM license_codes WHERE id = ?');
        $statement->execute([$codeId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'license_code_not_found');
        }
        if (Rows::nullableString($row['usedAt'] ?? null) !== null) {
            throw new HttpError(409, 'license_code_already_used');
        }
        $update = $pdo->prepare('UPDATE license_codes SET revoked_at = ? WHERE id = ?');
        $update->execute([Billing::now(), $codeId]);
        Audit::admin($pdo, Access::stringValue($user['id'] ?? null), 'billing.code_revoked', 'license_code', $codeId);

        return ApiResult::ok(['success' => true]);
    }

    private static function renewalRequests(): ApiResult
    {
        if (Access::fixtureMode()) {
            return ApiResult::ok(['success' => true, 'requests' => []]);
        }

        $statement = Access::requirePdo()->query(
            'SELECT r.id, r.tenant_id AS tenantId, t.name AS tenantName, t.admin_email AS adminEmail,
                    r.plan_id AS planId, p.name AS planName, r.term_months AS termMonths, r.status,
                    r.note, r.created_at AS createdAt, r.resolved_at AS resolvedAt
               FROM renewal_requests r
               JOIN tenants t ON t.id = r.tenant_id
               LEFT JOIN plans p ON p.id = r.plan_id
              ORDER BY CASE r.status WHEN \'pending\' THEN 0 ELSE 1 END, r.created_at DESC
              LIMIT 200'
        );
        $requests = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (!is_array($row)) {
                continue;
            }
            $requests[] = [
                'id' => Rows::string($row['id'] ?? null),
                'tenantId' => Rows::string($row['tenantId'] ?? null),
                'tenantName' => Rows::string($row['tenantName'] ?? null),
                'adminEmail' => Rows::string($row['adminEmail'] ?? null),
                'planId' => Rows::string($row['planId'] ?? null),
                'planName' => Rows::nullableString($row['planName'] ?? null),
                'termMonths' => Rows::integer($row['termMonths'] ?? 0),
                'status' => Rows::string($row['status'] ?? null),
                'note' => Rows::nullableString($row['note'] ?? null),
                'createdAt' => Rows::string($row['createdAt'] ?? null),
                'resolvedAt' => Rows::nullableString($row['resolvedAt'] ?? null)
            ];
        }
        return ApiResult::ok(['success' => true, 'requests' => $requests]);
    }

    /** @param array<string, mixed> $user */
    private static function resolveRequest(Request $request, array $user, string $requestId): ApiResult
    {
        if ($requestId === '') {
            throw new HttpError(404, 'not_found');
        }
        $actorId = Access::stringValue($user['id'] ?? null);
        $body = Access::body($request, 2048);
        $status = Access::stringValue($body['status'] ?? null);
        if ($status !== 'approved' && $status !== 'rejected') {
            throw new HttpError(400, 'invalid_resolution');
        }

        $pdo = Access::requirePdo();
        $statement = $pdo->prepare(
            'SELECT r.id, r.tenant_id AS tenantId, r.plan_id AS planId, r.term_months AS termMonths,
                    r.status, t.name AS tenantName, t.admin_email AS adminEmail,
                    t.default_language AS language
               FROM renewal_requests r JOIN tenants t ON t.id = r.tenant_id WHERE r.id = ?'
        );
        $statement->execute([$requestId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'renewal_request_not_found');
        }
        if (Rows::string($row['status'] ?? null) !== 'pending') {
            throw new HttpError(409, 'renewal_request_already_resolved');
        }

        $now = Billing::now();
        if ($status === 'rejected') {
            $update = $pdo->prepare(
                'UPDATE renewal_requests SET status = \'rejected\', resolved_at = ?, resolved_by = ? WHERE id = ?'
            );
            $update->execute([$now, $actorId, $requestId]);
            Audit::admin($pdo, $actorId, 'billing.renewal_rejected', 'renewal_request', $requestId);
            return ApiResult::ok(['success' => true]);
        }

        $planId = Rows::string($row['planId'] ?? null);
        $plan = self::plan($pdo, $planId);
        if ($plan === null) {
            throw new HttpError(409, 'activation_plan_missing');
        }
        $secret = Billing::secret();
        $tenantId = Rows::string($row['tenantId'] ?? null);
        $termMonths = Rows::integer($row['termMonths'] ?? 0);
        $expiresAt = Billing::addDays(30);
        $generated = Billing::createCode($tenantId, $planId, $termMonths, $expiresAt);
        $amountMinor = Billing::termTotalMinor(
            Rows::integer($plan['priceMinor'] ?? 0),
            Rows::string($plan['billingPeriod'] ?? null),
            $termMonths,
            Billing::discountBps(Rows::string($plan['termDiscountsJson'] ?? null), $termMonths)
        );
        $codeId = Ids::uuid();
        $email = Rows::string($row['adminEmail'] ?? null);

        try {
            $pdo->beginTransaction();
            $insertCode = $pdo->prepare(
                'INSERT INTO license_codes
                   (id, tenant_id, plan_id, term_months, amount_minor, currency, code_hash, code_hint,
                    issued_by, issued_at, expires_at, emailed_to, note)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $insertCode->execute([
                $codeId,
                $tenantId,
                $planId,
                $termMonths,
                $amountMinor,
                Rows::string($plan['currency'] ?? null),
                $generated['hash'],
                $generated['hint'],
                $actorId,
                $now,
                $expiresAt,
                $email,
                'Issued from renewal request'
            ]);
            $insertInvoice = $pdo->prepare(
                'INSERT INTO tenant_invoices
                   (id, tenant_id, amount_minor, currency, plan_id, term_months, status, issued_at, note, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, \'pending\', ?, ?, ?)'
            );
            $insertInvoice->execute([
                Ids::uuid(),
                $tenantId,
                $amountMinor,
                Rows::string($plan['currency'] ?? null),
                $planId,
                $termMonths,
                $now,
                'Renewal request approved',
                $actorId
            ]);
            $resolve = $pdo->prepare(
                'UPDATE renewal_requests SET status = \'approved\', resolved_at = ?, resolved_by = ? WHERE id = ?'
            );
            $resolve->execute([$now, $actorId, $requestId]);
            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        }

        $emailSent = Mail::licenseCode(
            $email,
            Rows::string($row['tenantName'] ?? null),
            Rows::string($plan['name'] ?? null),
            $termMonths,
            (string) $generated['code'],
            $expiresAt,
            Rows::string($row['language'] ?? null)
        );
        Audit::admin($pdo, $actorId, 'billing.renewal_approved', 'renewal_request', $requestId, [
            'planId' => $planId,
            'termMonths' => $termMonths,
            'codeId' => $codeId
        ]);

        return ApiResult::ok([
            'success' => true,
            'code' => $generated['code'],
            'expiresAt' => $expiresAt,
            'amountMinor' => $amountMinor,
            'emailSent' => $emailSent
        ]);
    }

    private static function supportTickets(): ApiResult
    {
        if (Access::fixtureMode()) {
            return ApiResult::ok(['success' => true, 'tickets' => []]);
        }

        $statement = Access::requirePdo()->query(
            'SELECT s.id, s.ticket_number AS ticketNumber, s.tenant_id AS tenantId, t.name AS tenantName,
                    s.name, s.email, s.category, s.subject, s.message, s.status, s.locale,
                    s.app_version AS appVersion, s.role, s.branch, s.created_at AS createdAt,
                    s.updated_at AS updatedAt
               FROM support_tickets s LEFT JOIN tenants t ON t.id = s.tenant_id
              ORDER BY CASE s.status WHEN \'open\' THEN 0 WHEN \'replied\' THEN 1 ELSE 2 END,
                       s.created_at DESC LIMIT 200'
        );
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        return ApiResult::ok([
            'success' => true,
            'tickets' => SupportStore::hydrate(Access::requirePdo(), is_array($rows) ? $rows : [], true)
        ]);
    }

    /** @param array<string, mixed> $user */
    private static function supportAction(Request $request, array $user, string $ticketId, string $action): ApiResult
    {
        if ($ticketId === '' || !in_array($action, ['reply', 'status'], true)) {
            throw new HttpError(404, 'not_found');
        }
        $actorId = Access::stringValue($user['id'] ?? null);
        $pdo = Access::requirePdo();
        $ticket = SupportStore::find($pdo, $ticketId);
        if ($ticket === null) {
            throw new HttpError(404, 'support_ticket_not_found');
        }

        if ($action === 'reply') {
            $body = Access::body($request, 8192);
            $replyBody = trim(Access::stringValue($body['body'] ?? null));
            if (Access::textLength($replyBody) < 2 || Access::textLength($replyBody) > 4000) {
                throw new HttpError(400, 'invalid_reply');
            }
            $now = Billing::now();
            try {
                $pdo->beginTransaction();
                $insert = $pdo->prepare(
                    'INSERT INTO support_ticket_replies
                       (id, ticket_id, author_id, author_role, body, created_at)
                     VALUES (?, ?, ?, \'platform\', ?, ?)'
                );
                $insert->execute([Ids::uuid(), $ticketId, $actorId, $replyBody, $now]);
                $update = $pdo->prepare('UPDATE support_tickets SET status = \'replied\', updated_at = ? WHERE id = ?');
                $update->execute([$now, $ticketId]);
                $pdo->commit();
            } catch (Throwable $exception) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $exception;
            }
            return ApiResult::ok(['success' => true], 201);
        }

        $body = Access::body($request, 1024);
        $status = Access::stringValue($body['status'] ?? null);
        if (!in_array($status, ['open', 'replied', 'closed'], true)) {
            throw new HttpError(400, 'invalid_support_status');
        }
        $update = $pdo->prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?');
        $update->execute([$status, Billing::now(), $ticketId]);
        return ApiResult::ok(['success' => true]);
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function plan(PDO $pdo, string $planId): ?array
    {
        $statement = $pdo->prepare(
            'SELECT id, name, price_minor AS priceMinor, currency, billing_period AS billingPeriod,
                    term_discounts_json AS termDiscountsJson
               FROM plans WHERE id = ?'
        );
        $statement->execute([$planId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? $row : null;
    }
}
