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

/** Tenant-visible support inbox and replies. */
final class SupportHandler implements Handler
{
    private const CATEGORIES = ['technical', 'billing', 'account', 'feature', 'other'];

    public static function handles(Request $request): bool
    {
        if ($request->path === '/api/support/tickets') {
            return in_array($request->method, ['GET', 'POST'], true);
        }
        return $request->method === 'POST'
            && preg_match('#^/api/support/tickets/([^/]+)/([^/]+)$#', $request->path) === 1;
    }

    public static function handle(Request $request): ApiResult
    {
        if ($request->method === 'GET') {
            return self::list($request);
        }
        if ($request->path === '/api/support/tickets') {
            return self::create($request);
        }
        return self::reply($request);
    }

    private static function list(Request $request): ApiResult
    {
        $user = Access::requireUser($request);
        if (Access::fixtureMode()) {
            return ApiResult::ok([
                'success' => true,
                'tickets' => [],
                'supportEmail' => SupportStore::supportEmail()
            ]);
        }

        $pdo = Access::requirePdo();
        $statement = $pdo->prepare(
            'SELECT id, ticket_number AS ticketNumber, category, subject, message, status,
                    created_at AS createdAt, updated_at AS updatedAt
               FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
        );
        $statement->execute([Access::stringValue($user['id'] ?? null)]);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);

        return ApiResult::ok([
            'success' => true,
            'tickets' => SupportStore::hydrate($pdo, is_array($rows) ? $rows : [], false),
            'supportEmail' => SupportStore::supportEmail()
        ]);
    }

    private static function create(Request $request): ApiResult
    {
        Access::assertSameOrigin($request);
        $user = Access::requireUser($request);
        $body = Access::body($request, 16384);

        $category = Access::stringValue($body['category'] ?? null);
        if (!in_array($category, self::CATEGORIES, true)) {
            $category = 'other';
        }
        $subject = trim(Access::stringValue($body['subject'] ?? null));
        $message = trim(Access::stringValue($body['message'] ?? null));
        if (
            Access::textLength($subject) < 3 || Access::textLength($subject) > 160
            || Access::textLength($message) < 10 || Access::textLength($message) > 5000
        ) {
            throw new HttpError(400, 'invalid_support_ticket');
        }
        $locale = str_starts_with(Access::stringValue($body['locale'] ?? null), 'ar') ? 'ar' : 'en';
        $appVersion = isset($body['appVersion']) && is_string($body['appVersion'])
            ? Access::truncate($body['appVersion'], 40)
            : null;
        $branch = isset($body['branch']) && is_string($body['branch'])
            ? Access::truncate($body['branch'], 120)
            : null;

        $pdo = Access::requirePdo();
        RateLimit::hit($pdo, 'support.ticket.create', Access::stringValue($user['id'] ?? null), 20, 3600, 'support_rate_limited');

        $ticketId = Ids::uuid();
        $ticketNumber = Ids::ticketNumber();
        $now = Billing::now();
        $statement = $pdo->prepare(
            'INSERT INTO support_tickets
               (id, ticket_number, tenant_id, user_id, name, email, category, subject, message,
                status, locale, app_version, role, branch, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'open\', ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            $ticketId,
            $ticketNumber,
            Rows::nullableString($user['tenantId'] ?? null),
            Access::stringValue($user['id'] ?? null),
            Access::stringValue($user['name'] ?? null) !== '' ? Access::stringValue($user['name'] ?? null) : Access::stringValue($user['email'] ?? null),
            Access::stringValue($user['email'] ?? null),
            $category,
            $subject,
            $message,
            $locale,
            $appVersion,
            Access::stringValue($user['role'] ?? null),
            $branch,
            $now,
            $now
        ]);

        $emailSent = Mail::supportAck(
            Access::stringValue($user['email'] ?? null),
            Access::stringValue($user['name'] ?? null) !== '' ? Access::stringValue($user['name'] ?? null) : Access::stringValue($user['email'] ?? null),
            $ticketNumber,
            $subject,
            $locale
        );
        Audit::tenant(
            $pdo,
            Access::stringValue($user['id'] ?? null),
            Rows::nullableString($user['tenantId'] ?? null),
            'support.ticket_created',
            'support_ticket',
            $ticketId,
            ['ticketNumber' => $ticketNumber, 'category' => $category]
        );

        return ApiResult::ok([
            'success' => true,
            'ticket' => ['id' => $ticketId, 'ticketNumber' => $ticketNumber],
            'emailSent' => $emailSent
        ], 201);
    }

    private static function reply(Request $request): ApiResult
    {
        Access::assertSameOrigin($request);
        $user = Access::requireUser($request);
        preg_match('#^/api/support/tickets/([^/]+)/([^/]+)$#', $request->path, $matches);
        $ticketId = rawurldecode((string) ($matches[1] ?? ''));
        if ($ticketId === '' || ($matches[2] ?? '') !== 'replies') {
            throw new HttpError(404, 'not_found');
        }
        $body = Access::body($request, 8192);
        $replyBody = trim(Access::stringValue($body['body'] ?? null));
        if (Access::textLength($replyBody) < 2 || Access::textLength($replyBody) > 4000) {
            throw new HttpError(400, 'invalid_reply');
        }

        $pdo = Access::requirePdo();
        $ticket = SupportStore::find($pdo, $ticketId);
        if ($ticket === null) {
            throw new HttpError(404, 'support_ticket_not_found');
        }
        $isPlatform = Access::stringValue($user['role'] ?? null) === 'platform_admin';
        if (!$isPlatform && Access::stringValue($ticket['userId'] ?? null) !== Access::stringValue($user['id'] ?? null)) {
            throw new HttpError(403, 'support_ticket_forbidden');
        }
        if (Access::stringValue($ticket['status'] ?? null) === 'closed') {
            throw new HttpError(409, 'support_ticket_closed');
        }

        $now = Billing::now();
        try {
            $pdo->beginTransaction();
            $insert = $pdo->prepare(
                'INSERT INTO support_ticket_replies
                   (id, ticket_id, author_id, author_role, body, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)'
            );
            $insert->execute([
                Ids::uuid(),
                $ticketId,
                Access::stringValue($user['id'] ?? null),
                $isPlatform ? 'platform' : 'user',
                $replyBody,
                $now
            ]);
            $update = $pdo->prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?');
            $update->execute([$isPlatform ? 'replied' : 'open', $now, $ticketId]);
            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        }

        return ApiResult::ok(['success' => true], 201);
    }
}
