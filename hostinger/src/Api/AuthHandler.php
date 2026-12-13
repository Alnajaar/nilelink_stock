<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Config;
use NileLink\Db\Connection;
use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Headers;
use NileLink\Http\Request;
use NileLink\Http\Response;
use NileLink\Integration\Captcha;
use NileLink\Integration\GoogleVerifier;
use NileLink\Integration\Mailer;
use NileLink\Security\Cookie;
use NileLink\Security\HttpError;
use NileLink\Security\Hmac;
use NileLink\Security\Password;
use NileLink\Security\Permissions;
use NileLink\Security\Pin;
use NileLink\Security\RateLimit;
use NileLink\Security\SameOrigin;
use NileLink\Security\Session;
use NileLink\Security\Totp;
use PDO;
use Throwable;

/** H2 port of the Cloudflare auth, account and invite API. */
final class AuthHandler implements Handler
{
    private const LOCAL_AUTH_STATE = __DIR__ . '/../../.local-db/auth.json';

    public static function handles(Request $request): bool
    {
        $path = $request->path;
        return str_starts_with($path, '/api/auth/')
            || $path === '/api/me/preferences'
            || str_starts_with($path, '/api/invite/');
    }

    public static function handle(Request $request): ApiResult
    {
        $path = $request->path;
        // The verification form carries a single-use, high-entropy token in the
        // body, so it authorizes itself without an Origin header. Every other
        // state-changing API call must prove same-origin.
        $verificationForm = $path === '/api/auth/verify-email' && $request->method === 'POST';
        if ($request->method !== 'GET' && !$verificationForm) {
            SameOrigin::assert($request);
        }

        $method = $request->method;

        if ($method === 'GET' && $path === '/api/auth/config') {
            return self::authConfig();
        }
        if ($method === 'GET' && $path === '/api/auth/me') {
            return self::me($request);
        }
        if ($path === '/api/auth/verify-email') {
            return self::verifyEmail($request, $method);
        }
        if ($method === 'POST' && $path === '/api/auth/resend-verification') {
            return self::resendVerification($request);
        }
        if ($method === 'POST' && $path === '/api/auth/change-password') {
            return self::changePassword($request);
        }
        if ($method === 'POST' && $path === '/api/auth/forgot-password') {
            return self::forgotPassword($request);
        }
        if ($method === 'POST' && $path === '/api/auth/reset-password') {
            return self::resetPassword($request);
        }
        if ($method === 'POST' && $path === '/api/auth/google') {
            return self::google($request);
        }
        if ($method === 'POST' && $path === '/api/auth/login') {
            return self::login($request);
        }
        if ($method === 'POST' && $path === '/api/auth/pin') {
            return self::pinLogin($request);
        }
        if ($method === 'POST' && $path === '/api/auth/register') {
            return self::register($request);
        }
        if ($method === 'POST' && in_array($path, ['/api/auth/logout', '/api/auth/signout'], true)) {
            return ApiResult::ok(
                ['success' => true],
                200,
                ['Set-Cookie' => Cookie::clear('nl_session')]
            );
        }
        if ($path === '/api/me/preferences') {
            return self::preferences($request, $method);
        }
        if (str_starts_with($path, '/api/invite/')) {
            return self::invite($request);
        }

        throw new HttpError(404, 'not_found');
    }

    /**
     * Resolves the signed nl_session cookie without depending on Session::user(),
     * whose legacy import is not available on H2. MySQL remains the source of
     * truth; fixture users are only consulted in local E2E mode without MySQL.
     *
     * @return array<string, mixed>|null
     */
    public static function currentUser(Request $request, ?PDO $pdo = null): ?array
    {
        if ($pdo === null) {
            if (Connection::isConfigured()) {
                $pdo = Connection::connect();
            } else {
                if (!Config::devAuthBypassEnabled()) {
                    throw new HttpError(503, 'database_not_configured');
                }
                return self::fixtureUser($request);
            }
        }

        $token = Cookie::parse($request->header('cookie'))['nl_session'] ?? '';
        if ($token === '') {
            return null;
        }

        if (str_starts_with($token, 'v2.')) {
            $claims = self::readSignedToken($token);
            if ($claims === null) {
                return null;
            }
            return self::userById($pdo, $claims['sub'], $claims['pw']);
        }

        $statement = $pdo->prepare(
            'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
                    u.employee_id AS employeeId, u.email_verified AS emailVerified
               FROM sessions s JOIN users u ON u.id = s.user_id
               LEFT JOIN tenants t ON t.id = u.tenant_id
              WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
                AND (u.tenant_id IS NULL OR t.status <> \'SUSPENDED\')'
        );
        $statement->execute([hash('sha256', $token), self::nowIso()]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? self::shapeSessionUser($row) : null;
    }

    /** @return array<string, mixed> */
    public static function requireUser(Request $request, ?PDO $pdo = null): array
    {
        $user = self::currentUser($request, $pdo);
        if ($user === null) {
            throw new HttpError(401, 'authentication_required');
        }
        return $user;
    }

    private static function authConfig(): ApiResult
    {
        $siteKey = Config::get('TURNSTILE_SITE_KEY');
        $googleClientId = Config::get('GOOGLE_CLIENT_ID');
        return ApiResult::ok([
            'turnstileSiteKey' => $siteKey !== '' ? $siteKey : null,
            'emailVerificationEnabled' => Mailer::deliveryConfigured(),
            'googleClientId' => $googleClientId !== '' ? $googleClientId : null
        ]);
    }

    private static function me(Request $request): ApiResult
    {
        $user = self::currentUser($request);
        if ($user === null) {
            return ApiResult::ok(['authenticated' => false], 401);
        }
        return ApiResult::ok(['authenticated' => true, 'user' => $user]);
    }

    private static function verifyEmail(Request $request, string $method): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureVerifyEmail($request, $method);
        }
        $pdo = self::db();
        if ($method === 'GET') {
            $token = $request->query['token'] ?? null;
            $status = self::peekVerificationToken($pdo, $token);
            if ($status !== 'ok') {
                self::verificationPage($status);
            }
            self::verificationConfirmPage((string) $token);
        }
        if ($method !== 'POST') {
            throw new HttpError(405, 'method_not_allowed');
        }

        $body = self::body($request);
        $token = $body['token'] ?? ($request->query['token'] ?? null);
        $status = self::consumeVerificationToken($pdo, $token);
        self::verificationPage($status);
    }

    private static function resendVerification(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureResendVerification($request);
        }
        $pdo = self::db();
        $user = self::requireUser($request, $pdo);
        if ($user['role'] === 'platform_admin') {
            throw new HttpError(400, 'verification_not_required');
        }
        if (!Permissions::can($user['role'], 'account.verify')) {
            throw new HttpError(403, 'owner_only_verification');
        }
        if ($user['emailVerified']) {
            return ApiResult::ok(['success' => true, 'alreadyVerified' => true]);
        }

        if (!Mailer::deliveryConfigured()) {
            if (!Config::devAuthBypassEnabled()) {
                throw new HttpError(503, 'email_verification_unavailable');
            }
            $statement = $pdo->prepare(
                'UPDATE users SET email_verified = 1, verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?'
            );
            $statement->execute([$user['id']]);
            return ApiResult::ok(['success' => true, 'alreadyVerified' => true]);
        }

        $ip = self::clientIp($request);
        self::rate($pdo, 'auth:resend', $ip . ':' . $user['id'], 10, 900);
        self::rate($pdo, 'auth:send:hour', $user['id'], 3, 3600, 'verification_email_rate_limited');
        self::rate($pdo, 'auth:send:day', $user['id'], 10, 86400, 'verification_email_rate_limited');

        $token = Password::randomToken(32);
        $expires = self::nowIso(86400);
        $statement = $pdo->prepare(
            'UPDATE users SET verification_token_hash = ?, verification_expires_at = ?, verification_sent_at = ? WHERE id = ?'
        );
        $statement->execute([hash('sha256', $token), $expires, self::nowIso(), $user['id']]);

        $tenant = null;
        if ($user['tenantId'] !== null) {
            $tenantStatement = $pdo->prepare('SELECT name, default_language AS defaultLanguage FROM tenants WHERE id = ?');
            $tenantStatement->execute([$user['tenantId']]);
            $tenant = $tenantStatement->fetch(PDO::FETCH_ASSOC);
        }
        $link = self::appBaseUrl($request) . '/api/auth/verify-email?token=' . rawurlencode($token);
        $message = Mailer::verificationEmail(
            $user['email'],
            $user['name'],
            $link,
            is_array($tenant) ? (string) ($tenant['name'] ?? 'your business') : 'your business',
            is_array($tenant) ? (string) ($tenant['defaultLanguage'] ?? 'en') : 'en'
        );
        $delivery = Mailer::send($message);
        if (($delivery['sent'] ?? false) !== true) {
            throw new HttpError(502, 'email_send_failed');
        }
        return ApiResult::ok(['success' => true, 'sent' => true]);
    }

    private static function verificationConfirmPage(string $token): never
    {
        $safeToken = htmlspecialchars($token, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $html = '<!doctype html>'
            . '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>Confirm your email · NileLink Stock</title>'
            . '<style>'
            . "body{margin:0;background:#0f172a;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0}"
            . '.wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}'
            . '.card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center}'
            . '.brand{font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px}'
            . '.dot{width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:#f59e0b22;border:1px solid #f59e0b66}'
            . 'h1{font-size:20px;margin:0 0 8px;color:#f59e0b}'
            . 'p{font-size:14px;line-height:1.6;color:#94a3b8;margin:0 0 14px}'
            . '.ar{direction:rtl;font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin-top:4px}'
            . 'button{background:#f59e0b;color:#0f172a;font-weight:700;border:0;border-radius:12px;padding:14px 26px;font-size:15px;cursor:pointer;min-height:48px}'
            . 'a{display:inline-block;background:#1e293b;color:#e2e8f0;font-weight:600;text-decoration:none;padding:14px 22px;border-radius:12px;font-size:14px;border:1px solid #334155;min-height:48px;line-height:18px}'
            . '</style></head><body><div class="wrap"><div class="card">'
            . '<div class="brand">NileLink Stock</div><div class="dot"></div>'
            . '<h1>Confirm your email</h1>'
            . '<p>Press the button to confirm your email address and activate your account.</p>'
            . '<p class="ar">اضغط الزر لتأكيد بريدك الإلكتروني وتنشيط حسابك.</p>'
            . '<form method="post" action="/api/auth/verify-email" style="margin-top:20px">'
            . '<input type="hidden" name="token" value="' . $safeToken . '">'
            . '<button type="submit">Confirm my email</button></form>'
            . '<p style="margin-top:16px"><a href="/">Open NileLink Stock</a></p>'
            . '</div></div></body></html>';
        Response::html($html);
    }

    private static function verificationPage(string $status): never
    {
        $content = [
            'ok' => [
                'title' => 'Email verified',
                'message' => 'Your email address has been confirmed and your 14-day trial is active. You can close this tab and sign in.',
                'arabic' => 'تم تأكيد بريدك الإلكتروني، وأصبحت فترتك التجريبية المجانية البالغة 14 يومًا نشطة. يمكنك إغلاق هذه الصفحة وتسجيل الدخول.',
                'accent' => '#10b981'
            ],
            'expired' => [
                'title' => 'Link expired',
                'message' => 'This verification link has expired. Return to NileLink Stock and request a new verification email.',
                'arabic' => 'انتهت صلاحية رابط التأكيد. عد إلى NileLink Stock واطلب رسالة تأكيد جديدة.',
                'accent' => '#f59e0b'
            ],
            'invalid' => [
                'title' => 'Invalid link',
                'message' => 'This verification link is not valid. It may have already been used.',
                'arabic' => 'رابط التأكيد غير صالح. ربما تم استخدامه من قبل.',
                'accent' => '#ef4444'
            ]
        ];
        $view = $content[$status] ?? $content['invalid'];
        $title = htmlspecialchars($view['title'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $message = htmlspecialchars($view['message'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $arabic = htmlspecialchars($view['arabic'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $accent = $view['accent'];
        $html = '<!doctype html>'
            . '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>' . $title . ' · NileLink Stock</title></head>'
            . '<body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0">'
            . '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px">'
            . '<div style="max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:20px;padding:32px;text-align:center">'
            . '<div style="font-size:20px;font-weight:800;color:#f59e0b;letter-spacing:-0.02em;margin-bottom:16px">NileLink Stock</div>'
            . '<div style="width:56px;height:56px;border-radius:16px;margin:0 auto 16px;background:' . $accent . '22;border:1px solid ' . $accent . '66"></div>'
            . '<h1 style="font-size:20px;margin:0 0 8px;color:' . $accent . '">' . $title . '</h1>'
            . '<p style="font-size:14px;line-height:1.6;color:#94a3b8;margin:0">' . $message . '</p>'
            . '<p dir="rtl" lang="ar" style="font-size:14px;line-height:1.9;color:#cbd5e1;border-top:1px solid #334155;padding-top:14px;margin:14px 0 0">' . $arabic . '</p>'
            . '</div></div></body></html>';
        Response::html($html, $status === 'ok' ? 200 : 400);
    }

    private static function changePassword(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureChangePassword($request);
        }
        $pdo = self::db();
        $user = self::requireUser($request, $pdo);
        $body = self::body($request);
        $subject = self::clientIp($request) . ':' . $user['id'];
        self::rate($pdo, 'auth:password-change', $subject, 10, 900);

        $current = self::validatePasswordForLogin($body['password'] ?? null);
        $next = self::validatePassword($body['newPassword'] ?? null);
        if (Hmac::equals($current, $next)) {
            throw new HttpError(400, 'new_password_reused');
        }
        self::assertAdminFactors($body, $user['role']);

        $existing = self::authenticate($pdo, $user['email'], $current);
        if ($existing === null || $existing['id'] !== $user['id']) {
            throw new HttpError(401, 'current_password_incorrect');
        }

        $credentials = Password::hash($next);
        $now = self::nowIso();
        $pdo->beginTransaction();
        try {
            $update = $pdo->prepare(
                'UPDATE users SET password_hash = ?, password_salt = ?
                  WHERE id = ? AND password_hash = ? AND password_salt = ?'
            );
            $update->execute([
                $credentials['hash'],
                $credentials['salt'],
                $user['id'],
                (string) ($existing['passwordHash'] ?? ''),
                (string) ($existing['passwordSalt'] ?? '')
            ]);
            self::audit($pdo, null, $user['id'], 'auth.password_changed', 'user', $user['id'], []);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        $authenticated = self::authenticate($pdo, $user['email'], $next);
        if ($authenticated === null || $authenticated['id'] !== $user['id']) {
            throw new HttpError(409, 'password_change_failed');
        }
        RateLimit::clear($pdo, 'auth:password-change', $subject);
        return self::sessionResult($pdo, $authenticated);
    }

    private static function forgotPassword(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureForgotPassword($request);
        }
        $pdo = self::db();
        $body = self::body($request);
        $email = self::validateEmail($body['email'] ?? null);
        self::rate($pdo, 'auth:forgot', self::clientIp($request) . ':' . $email, 10, 900);
        try {
            self::rate($pdo, 'auth:reset:hour', $email, 3, 3600, 'verification_email_rate_limited');
        } catch (HttpError $error) {
            if ($error->status === 429) {
                return ApiResult::ok(['success' => true]);
            }
            throw $error;
        }

        $statement = $pdo->prepare('SELECT id, email, name, tenant_id AS tenantId FROM users WHERE email = ? AND active = 1');
        $statement->execute([$email]);
        $user = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($user)) {
            return ApiResult::ok(['success' => true]);
        }

        $token = Password::randomToken(32);
        $now = self::nowIso();
        $pdo->beginTransaction();
        try {
            $delete = $pdo->prepare('DELETE FROM password_reset_tokens WHERE user_id = ?');
            $delete->execute([(string) $user['id']]);
            $insert = $pdo->prepare(
                'INSERT INTO password_reset_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
            );
            $insert->execute([hash('sha256', $token), (string) $user['id'], $now, self::nowIso(3600)]);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        $businessName = 'NileLink Stock';
        if (!empty($user['tenantId'])) {
            $tenantStatement = $pdo->prepare('SELECT name FROM tenants WHERE id = ?');
            $tenantStatement->execute([$user['tenantId']]);
            $businessName = (string) ($tenantStatement->fetch(PDO::FETCH_ASSOC)['name'] ?? $businessName);
        }
        $link = self::appBaseUrl($request) . '/?reset-token=' . rawurlencode($token);
        $message = Mailer::passwordResetEmail(
            (string) $user['email'],
            (string) $user['name'],
            $link,
            $businessName
        );
        Mailer::send($message);
        return ApiResult::ok(['success' => true]);
    }

    private static function resetPassword(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureResetPassword($request);
        }
        $pdo = self::db();
        $body = self::body($request);
        self::rate($pdo, 'auth:reset', self::clientIp($request), 10, 900);

        $token = $body['token'] ?? null;
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            throw new HttpError(400, 'This reset link is invalid or has expired.');
        }
        $tokenHash = hash('sha256', $token);
        $statement = $pdo->prepare('SELECT user_id AS userId, expires_at AS expiresAt FROM password_reset_tokens WHERE token_hash = ?');
        $statement->execute([$tokenHash]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(400, 'This reset link is invalid or has expired.');
        }
        if (self::expired((string) ($row['expiresAt'] ?? ''))) {
            $delete = $pdo->prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?');
            $delete->execute([$tokenHash]);
            throw new HttpError(400, 'This reset link has expired. Please request a new one.');
        }

        $password = self::validatePassword($body['newPassword'] ?? null);
        $credentials = Password::hash($password);
        $now = self::nowIso();
        $pdo->beginTransaction();
        try {
            $update = $pdo->prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?');
            $update->execute([$credentials['hash'], $credentials['salt'], (string) $row['userId']]);
            $delete = $pdo->prepare('DELETE FROM password_reset_tokens WHERE user_id = ?');
            $delete->execute([(string) $row['userId']]);
            self::audit($pdo, null, (string) $row['userId'], 'auth.password_reset', 'user', (string) $row['userId'], []);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
        return ApiResult::ok(['success' => true]);
    }

    private static function google(Request $request): ApiResult
    {
        $pdo = self::db();
        $body = self::body($request);
        $credential = $body['credential'] ?? null;
        if (!is_string($credential) || strlen($credential) < 100) {
            throw new HttpError(400, 'A valid Google credential is required.');
        }
        self::rate($pdo, 'auth:google', self::clientIp($request), 10, 900);

        $payload = GoogleVerifier::verify($credential);
        $byGoogleId = self::findUser($pdo, 'google_id', $payload['sub']);
        if ($byGoogleId !== null) {
            return self::sessionResult($pdo, $byGoogleId);
        }

        $byEmail = self::findUser($pdo, 'email', $payload['email']);
        if ($byEmail !== null) {
            $link = $pdo->prepare('UPDATE users SET google_id = ?, email_verified = 1 WHERE id = ?');
            $link->execute([$payload['sub'], $byEmail['id']]);
            $byEmail['emailVerified'] = true;
            return self::sessionResult($pdo, $byEmail);
        }

        return ApiResult::ok([
            'success' => false,
            'needsRegistration' => true,
            'email' => $payload['email'],
            'name' => $payload['name'],
            'googleId' => $payload['sub']
        ]);
    }

    private static function login(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureLogin($request);
        }
        $pdo = self::db();
        $body = self::body($request);
        $email = self::validateEmail($body['email'] ?? null);
        $password = self::validatePasswordForLogin($body['password'] ?? null);
        $subject = self::clientIp($request) . ':' . $email;
        self::rate($pdo, 'auth:login', $subject, 10, 900);

        $user = self::authenticate($pdo, $email, $password);
        if ($user === null) {
            throw new HttpError(401, 'invalid_login_credentials');
        }
        self::assertAdminFactors($body, $user['role']);
        RateLimit::clear($pdo, 'auth:login', $subject);
        return self::sessionResult($pdo, $user);
    }

    private static function pinLogin(Request $request): ApiResult
    {
        $pdo = self::db();
        $body = self::body($request);
        $tenantId = $body['tenantId'] ?? null;
        $pin = $body['pin'] ?? null;
        if (!is_string($tenantId) || !preg_match('/^[a-zA-Z0-9-]{8,64}$/', $tenantId)) {
            throw new HttpError(400, 'tenant_required');
        }
        if (!is_string($pin) || !preg_match('/^\d{6,8}$/', $pin)) {
            throw new HttpError(400, 'invalid_pin_format');
        }
        $pepper = self::pinPepper('employee_login_unavailable');
        $ip = self::clientIp($request);
        $deviceSubject = $ip . ':' . $tenantId;
        $tenantSubject = 'pin-tenant:' . $tenantId;
        self::rate($pdo, 'auth:pin-device', $deviceSubject, 5, 900);
        self::rate($pdo, 'auth:pin-tenant', $tenantSubject, 5, 900);

        $statement = $pdo->prepare(
            'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
                    u.email_verified AS emailVerified, e.id AS employeeRowId, e.pin_hash AS pinHash,
                    e.pin_salt AS pinSalt, e.failed_pin_attempts AS failedAttempts, e.pin_locked_until AS lockedUntil
               FROM employees e JOIN users u ON u.id = e.user_id
              WHERE e.tenant_id = ? AND e.pin_lookup_hash = ? AND e.active = 1 AND u.active = 1'
        );
        $statement->execute([$tenantId, Hmac::sha256($pepper, $tenantId . ':' . $pin)]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(401, 'pin_incorrect');
        }
        self::assertPinNotLocked($row);
        if (!Password::verify($pin, (string) ($row['pinSalt'] ?? ''), (string) ($row['pinHash'] ?? ''))) {
            self::recordFailedPin($pdo, (string) ($row['employeeRowId'] ?? ''), (int) ($row['failedAttempts'] ?? 0));
            throw new HttpError(401, 'pin_incorrect');
        }
        self::upgradeEmployeePin(
            $pdo,
            (string) ($row['id'] ?? ''),
            (string) ($row['employeeRowId'] ?? ''),
            $pin,
            (string) ($row['pinHash'] ?? ''),
            (string) ($row['pinSalt'] ?? '')
        );

        RateLimit::clear($pdo, 'auth:pin-device', $deviceSubject);
        RateLimit::clear($pdo, 'auth:pin-tenant', $tenantSubject);
        $user = self::shapeUser($row);
        $user['employeeId'] = (string) ($row['employeeId'] ?? $row['employeeRowId'] ?? '');
        return self::sessionResult($pdo, $user);
    }

    private static function register(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixtureRegister($request);
        }
        $pdo = self::db();
        $body = self::body($request);
        self::rate($pdo, 'auth:register', self::clientIp($request), 10, 900);
        Captcha::verifyRegistration($request, $body['turnstileToken'] ?? null);

        $email = self::validateEmail($body['email'] ?? null);
        $password = self::validatePassword($body['password'] ?? null);
        $ownerName = self::boundedString($body['ownerName'] ?? null, 'owner_name_invalid', 2, 120);
        $pinProblem = self::checkPin($body['pin'] ?? null);
        if ($pinProblem !== null) {
            throw new HttpError(400, $pinProblem);
        }
        $pepper = self::pinPepper('terminal_access_unavailable');
        $name = self::boundedString($body['name'] ?? null, 'business_name_invalid', 2, 120);
        $adminPhone = self::optionalProfileValue($body['adminPhone'] ?? null, 40);
        $city = self::optionalProfileValue($body['city'] ?? null, 120);
        $businessType = self::businessType($body['businessType'] ?? null);
        $planId = $body['planId'] ?? null;
        if (!is_string($planId) || !preg_match('/^[a-z0-9-]{1,64}$/', $planId)) {
            throw new HttpError(400, 'plan_required');
        }
        $planStatement = $pdo->prepare('SELECT id, name FROM plans WHERE id = ? AND published = 1');
        $planStatement->execute([$planId]);
        $plan = $planStatement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($plan)) {
            throw new HttpError(400, 'plan_unavailable');
        }

        $userId = self::uuid();
        $tenantId = self::uuid();
        $employeeId = self::uuid();
        $organizationId = self::uuid();
        $now = self::nowIso();
        $expiry = gmdate('Y-m-d', time() + 14 * 86400);
        $pinValue = (string) $body['pin'];
        $credentials = Password::hash($password);
        $pinCredentials = Password::hash($pinValue);
        $pinLookupHash = Hmac::sha256($pepper, $tenantId . ':' . $pinValue);
        $googleId = is_string($body['googleId'] ?? null) && $body['googleId'] !== '' ? $body['googleId'] : null;
        $currency = self::currency($body['currency'] ?? null);
        $timezone = self::timezone($body['timezone'] ?? null);

        $mailConfigured = Mailer::deliveryConfigured();
        $verificationRequired = $googleId === null && ($mailConfigured || !Config::devAuthBypassEnabled());
        if ($verificationRequired && !$mailConfigured) {
            throw new HttpError(503, 'email_verification_unavailable');
        }
        $verificationToken = $verificationRequired ? Password::randomToken(32) : null;
        $verificationHash = $verificationToken !== null ? hash('sha256', $verificationToken) : null;
        $verificationExpires = $verificationToken !== null ? self::nowIso(86400) : null;

        if ($verificationToken !== null) {
            $link = self::appBaseUrl($request) . '/api/auth/verify-email?token=' . rawurlencode($verificationToken);
            $delivery = Mailer::send(Mailer::verificationEmail($email, $ownerName, $link, $name));
            if (($delivery['sent'] ?? false) !== true) {
                throw new HttpError(502, 'verification_email_failed');
            }
        }

        $pdo->beginTransaction();
        try {
            $tenantInsert = $pdo->prepare(
                'INSERT INTO tenants
                 (id, name, admin_email, admin_phone, city, plan_id, status, currency, timezone, created_at,
                  paid_until, organization_id, is_multi_branch, trial_start, trial_end, business_type)
                 VALUES (?, ?, ?, ?, ?, ?, \'TRIAL\', ?, ?, ?, ?, ?, 0, ?, ?, ?)'
            );
            $tenantInsert->execute([
                $tenantId, $name, $email, $adminPhone, $city, (string) $plan['id'], $currency, $timezone,
                $now, $expiry, $organizationId, $now, $expiry, $businessType
            ]);

            $userInsert = $pdo->prepare(
                'INSERT INTO users
                 (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at,
                  email_verified, verification_token_hash, verification_expires_at, verification_sent_at, google_id)
                 VALUES (?, ?, ?, ?, ?, \'owner\', ?, 1, ?, ?, ?, ?, ?, ?, ?)'
            );
            $userInsert->execute([
                $userId, $email, $ownerName, $credentials['hash'], $credentials['salt'], $tenantId, $employeeId,
                $now, $verificationRequired ? 0 : 1, $verificationHash, $verificationExpires,
                $verificationToken !== null ? $now : null, $googleId
            ]);

            $employeeInsert = $pdo->prepare(
                'INSERT INTO employees
                 (id, tenant_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role, active, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, \'admin\', 1, ?, ?)'
            );
            $employeeInsert->execute([
                $employeeId, $tenantId, $userId, $ownerName, $pinCredentials['hash'], $pinCredentials['salt'],
                $pinLookupHash, $now, $now
            ]);
            self::audit($pdo, $tenantId, $userId, 'tenant.registered', 'tenant', $tenantId, []);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $duplicate = $pdo->prepare('SELECT id FROM users WHERE email = ?');
            $duplicate->execute([$email]);
            if ($duplicate->fetch(PDO::FETCH_ASSOC) !== false) {
                throw new HttpError(409, 'email_already_registered');
            }
            throw $error;
        }

        $tenantView = [
            'id' => $tenantId,
            'name' => $name,
            'adminEmail' => $email,
            'adminPhone' => $adminPhone,
            'city' => $city,
            'plan' => (string) ($plan['name'] ?? ''),
            'planId' => (string) ($plan['id'] ?? ''),
            'accessCode' => '',
            'paidUntil' => $expiry,
            'status' => 'TRIAL',
            'currency' => $currency,
            'created' => gmdate('Y-m-d'),
            'organizationId' => $organizationId,
            'isMultiBranch' => false,
            'businessType' => $businessType
        ];

        if ($verificationRequired) {
            return ApiResult::ok([
                'success' => true,
                'requiresVerification' => true,
                'email' => $email,
                'tenant' => $tenantView
            ]);
        }

        return self::sessionResult($pdo, [
            'id' => $userId,
            'email' => $email,
            'name' => $ownerName,
            'role' => 'owner',
            'tenantId' => $tenantId,
            'employeeId' => $employeeId,
            'emailVerified' => true
        ], ['tenant' => $tenantView, 'requiresVerification' => false]);
    }

    private static function preferences(Request $request, string $method): ApiResult
    {
        if (self::fixtureMode()) {
            return self::fixturePreferences($request, $method);
        }
        $pdo = self::db();
        $user = self::requireUser($request, $pdo);
        if ($method === 'GET') {
            return ApiResult::ok(['preferences' => self::loadPreferences($pdo, $user['id'])]);
        }
        if ($method !== 'PUT') {
            throw new HttpError(405, 'method_not_allowed');
        }

        $body = self::body($request);
        $preferences = [
            'language' => ($body['language'] ?? null) === 'ar' ? 'ar' : 'en',
            'numerals' => ($body['numerals'] ?? null) === 'arab' ? 'arab' : 'latn',
            'calendar' => ($body['calendar'] ?? null) === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
        ];
        $statement = $pdo->prepare('UPDATE users SET language = ?, numerals = ?, calendar = ? WHERE id = ?');
        $statement->execute([
            $preferences['language'],
            $preferences['numerals'],
            $preferences['calendar'],
            $user['id']
        ]);
        return ApiResult::ok(['preferences' => $preferences]);
    }

    private static function invite(Request $request): ApiResult
    {
        if (self::fixtureMode()) {
            throw new HttpError(404, 'invite_link_inactive');
        }
        $pdo = self::db();
        $parts = array_values(array_filter(explode('/', trim($request->path, '/')), static fn(string $part): bool => $part !== ''));
        $token = urldecode((string) ($parts[2] ?? ''));
        if (strlen($token) < 16 || strlen($token) > 256) {
            throw new HttpError(404, 'invite_link_invalid');
        }

        $statement = $pdo->prepare(
            'SELECT i.id, i.tenant_id AS tenantId, i.employee_id AS employeeId, i.invite_name AS inviteName,
                    i.role, i.expires_at AS expiresAt, i.requires_setup AS requiresSetup, i.used_at AS usedAt,
                    i.revoked, t.name AS tenantName
               FROM employee_invites i JOIN tenants t ON t.id = i.tenant_id
              WHERE i.token_hash = ?'
        );
        $statement->execute([hash('sha256', $token)]);
        $invite = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($invite) || (int) ($invite['revoked'] ?? 0) === 1) {
            throw new HttpError(404, 'invite_link_inactive');
        }
        if (self::expired((string) ($invite['expiresAt'] ?? ''))) {
            throw new HttpError(410, 'invite_link_expired');
        }

        $action = $parts[3] ?? null;
        $requiresSetup = (int) ($invite['requiresSetup'] ?? 0) === 1 && ($invite['usedAt'] ?? null) === null;

        if ($request->method === 'GET' && $action === null) {
            $displayName = (string) ($invite['inviteName'] ?? '') ?: 'Team member';
            if (!empty($invite['employeeId'])) {
                $employeeStatement = $pdo->prepare('SELECT name FROM employees WHERE id = ? AND tenant_id = ?');
                $employeeStatement->execute([$invite['employeeId'], $invite['tenantId']]);
                $name = (string) ($employeeStatement->fetch(PDO::FETCH_ASSOC)['name'] ?? '');
                if ($name !== '') {
                    $displayName = $name;
                }
            }
            return ApiResult::ok(['success' => true, 'invite' => [
                'tenantName' => (string) ($invite['tenantName'] ?? ''),
                'employeeName' => $displayName,
                'role' => (string) ($invite['role'] ?? 'staff'),
                'requiresPinSetup' => $requiresSetup,
                'expiresAt' => (string) ($invite['expiresAt'] ?? '')
            ]]);
        }

        if ($request->method !== 'POST') {
            throw new HttpError(405, 'method_not_allowed');
        }

        $body = self::body($request);
        $pin = $body['pin'] ?? null;
        if (!is_string($pin) || !preg_match('/^\d{6,8}$/', $pin)) {
            throw new HttpError(400, 'invalid_pin_format');
        }
        $pepper = self::pinPepper('employee_login_unavailable');
        self::rate(
            $pdo,
            'auth:invite',
            self::clientIp($request) . ':' . (string) ($invite['id'] ?? ''),
            5,
            900
        );

        if ($action === null) {
            return self::activateInvite($pdo, $invite, $pin, $pepper, $requiresSetup);
        }
        if ($action === 'login') {
            return self::inviteLogin($pdo, $invite, $pin);
        }
        throw new HttpError(405, 'method_not_allowed');
    }

    private static function activateInvite(PDO $pdo, array $invite, string $pin, string $pepper, bool $requiresSetup): ApiResult
    {
        $problem = self::checkPin($pin);
        if ($problem !== null) {
            throw new HttpError(400, $problem);
        }
        if (!$requiresSetup) {
            throw new HttpError(409, 'invite_already_activated');
        }
        $inviteName = (string) ($invite['inviteName'] ?? '');
        if ($inviteName === '') {
            throw new HttpError(404, 'invite_incomplete');
        }

        $tenantId = (string) ($invite['tenantId'] ?? '');
        $limit = self::employeeLimit($pdo, $tenantId);
        $countStatement = $pdo->prepare('SELECT COUNT(*) AS count FROM employees WHERE tenant_id = ? AND active = 1');
        $countStatement->execute([$tenantId]);
        if ((int) ($countStatement->fetch(PDO::FETCH_ASSOC)['count'] ?? 0) + 1 > $limit['limit']) {
            throw new HttpError(409, 'limit_exceeded', [
                'limit' => $limit['limit'],
                'resource' => 'max_employees',
                'plan' => $limit['plan']
            ]);
        }

        $role = in_array((string) ($invite['role'] ?? ''), ['admin', 'manager', 'teamlead', 'cashier', 'staff'], true)
            ? (string) $invite['role']
            : 'staff';
        $credentials = Password::hash($pin);
        $lookupHash = Hmac::sha256($pepper, $tenantId . ':' . $pin);
        $duplicate = $pdo->prepare('SELECT id FROM employees WHERE tenant_id = ? AND pin_lookup_hash = ?');
        $duplicate->execute([$tenantId, $lookupHash]);
        if ($duplicate->fetch(PDO::FETCH_ASSOC) !== false) {
            throw new HttpError(409, 'pin_already_assigned');
        }

        $employeeId = self::uuid();
        $email = $employeeId . '@employee.invalid';
        $now = self::nowIso();
        $pdo->beginTransaction();
        try {
            $userInsert = $pdo->prepare(
                'INSERT INTO users
                 (id, email, name, password_hash, password_salt, role, tenant_id, active, employee_id, created_at, email_verified)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 1)'
            );
            $userInsert->execute([
                $employeeId, $email, $inviteName, $credentials['hash'], $credentials['salt'],
                $role, $tenantId, $employeeId, $now
            ]);
            $employeeInsert = $pdo->prepare(
                'INSERT INTO employees
                 (id, tenant_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role, active, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
            );
            $employeeInsert->execute([
                $employeeId, $tenantId, $employeeId, $inviteName, $credentials['hash'], $credentials['salt'],
                $lookupHash, $role, $now, $now
            ]);
            $used = $pdo->prepare('UPDATE employee_invites SET employee_id = ?, requires_setup = 0, used_at = ? WHERE id = ?');
            $used->execute([$employeeId, $now, (string) $invite['id']]);
            self::audit($pdo, $tenantId, $employeeId, 'employee.invite_activated', 'employee', $employeeId, []);
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }

        return self::sessionResult($pdo, [
            'id' => $employeeId,
            'email' => $email,
            'name' => $inviteName,
            'role' => $role,
            'tenantId' => $tenantId,
            'employeeId' => $employeeId,
            'emailVerified' => true
        ]);
    }

    private static function inviteLogin(PDO $pdo, array $invite, string $pin): ApiResult
    {
        if ((int) ($invite['requiresSetup'] ?? 0) === 1 && ($invite['usedAt'] ?? null) === null) {
            throw new HttpError(409, 'invite_pin_setup_required');
        }
        $employeeId = (string) ($invite['employeeId'] ?? '');
        if ($employeeId === '') {
            throw new HttpError(404, 'employee_not_found');
        }
        $statement = $pdo->prepare(
            'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId, u.employee_id AS employeeId,
                    u.email_verified AS emailVerified, e.pin_hash AS pinHash, e.pin_salt AS pinSalt,
                    e.failed_pin_attempts AS failedAttempts, e.pin_locked_until AS lockedUntil
               FROM employees e JOIN users u ON u.id = e.user_id
              WHERE e.tenant_id = ? AND e.id = ? AND e.active = 1 AND u.active = 1'
        );
        $statement->execute([(string) $invite['tenantId'], $employeeId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(401, 'pin_incorrect');
        }
        self::assertPinNotLocked($row);
        if (!Password::verify($pin, (string) ($row['pinSalt'] ?? ''), (string) ($row['pinHash'] ?? ''))) {
            self::recordFailedPin($pdo, $employeeId, (int) ($row['failedAttempts'] ?? 0));
            throw new HttpError(401, 'pin_incorrect');
        }
        self::upgradeEmployeePin(
            $pdo,
            (string) ($row['id'] ?? ''),
            $employeeId,
            $pin,
            (string) ($row['pinHash'] ?? ''),
            (string) ($row['pinSalt'] ?? '')
        );
        $clear = $pdo->prepare('UPDATE employees SET failed_pin_attempts = 0, pin_locked_until = NULL WHERE id = ? AND tenant_id = ?');
        $clear->execute([$employeeId, (string) $invite['tenantId']]);
        return self::sessionResult($pdo, self::shapeUser($row));
    }

    /** @param array<string, mixed> $extra */
    private static function sessionResult(PDO $pdo, array $user, array $extra = []): ApiResult
    {
        $public = self::publicUser($user);
        $hours = max(1, min(24, (int) (Config::get('SESSION_TTL_HOURS', '8') ?: 8)));
        $cookie = Cookie::header('nl_session', Session::token($pdo, $public), $hours * 3600);
        return ApiResult::ok(
            array_merge(['success' => true, 'user' => $public], $extra),
            200,
            ['Set-Cookie' => $cookie]
        );
    }

    private static function db(): PDO
    {
        if (!Connection::isConfigured()) {
            throw new HttpError(503, 'database_not_configured');
        }
        return Connection::connect();
    }

    /** @return array<string, mixed>|null */
    private static function userById(PDO $pdo, string $userId, ?string $passwordPrefix): ?array
    {
        $statement = $pdo->prepare(
            'SELECT u.id, u.email, u.name, u.role, u.tenant_id AS tenantId,
                    u.employee_id AS employeeId, u.email_verified AS emailVerified,
                    u.password_hash AS passwordHash
               FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
              WHERE u.id = ? AND u.active = 1
                AND (u.tenant_id IS NULL OR t.status <> \'SUSPENDED\')'
        );
        $statement->execute([$userId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return null;
        }
        if ($passwordPrefix !== null
            && !Hmac::equals(substr((string) ($row['passwordHash'] ?? ''), 0, 12), $passwordPrefix)) {
            return null;
        }
        return self::shapeSessionUser($row);
    }

    /** @return array{sub: string, pw: string, exp: int}|null */
    private static function readSignedToken(string $token): ?array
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
        } catch (Throwable) {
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
        return ['sub' => $sub, 'pw' => $pw, 'exp' => $exp];
    }

    /** @return array<string, mixed>|null */
    private static function fixtureUser(Request $request): ?array
    {
        $cookies = Cookie::parse($request->header('cookie'));
        $fixtures = self::fixtureData();
        $users = is_array($fixtures['users'] ?? null) ? $fixtures['users'] : [];

        $signed = $cookies['nl_session'] ?? '';
        if (str_starts_with($signed, 'v2.')) {
            $claims = self::readSignedToken($signed);
            if ($claims === null) {
                return null;
            }
            foreach (self::localAccounts() as $account) {
                if ((string) ($account['id'] ?? '') !== $claims['sub']) {
                    continue;
                }
                if (!Hmac::equals(substr((string) ($account['passwordHash'] ?? ''), 0, 12), $claims['pw'])) {
                    return null;
                }
                return self::shapeLocalUser($account);
            }
            foreach ($users as $key => $user) {
                if (!is_array($user) || (string) ($user['id'] ?? '') !== $claims['sub']) {
                    continue;
                }
                if (!Hmac::equals(self::fixturePasswordPrefix((string) ($user['id'] ?? '')), $claims['pw'])) {
                    return null;
                }
                return self::shapeFixtureUser((string) $key, $user);
            }
            return null;
        }

        $role = $cookies['nilelink_e2e_session'] ?? '';
        $user = is_string($role) ? ($users[$role] ?? null) : null;
        return is_array($user) ? self::shapeFixtureUser($role, $user) : null;
    }

    /** @return array<string, mixed> */
    private static function fixtureData(): array
    {
        $file = dirname(__DIR__, 2) . '/tests/fixtures/e2e-fixtures.json';
        if (!is_file($file)) {
            return [];
        }
        try {
            $decoded = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }

    /** @param array<string, mixed> $user @return array<string, mixed> */
    private static function shapeFixtureUser(string $role, array $user): array
    {
        return [
            'id' => (string) ($user['id'] ?? ''),
            'email' => (string) ($user['email'] ?? ''),
            'name' => (string) ($user['name'] ?? ''),
            'role' => (string) ($user['role'] ?? $role),
            'tenantId' => (string) ($user['role'] ?? '') === 'platform_admin' ? null : 'nile-flagship',
            'employeeId' => null,
            'emailVerified' => true
        ];
    }

    /**
     * Removes credential material before a user object is returned to a client
     * or used to mint a stateless session.
     *
     * @param array<string, mixed> $user @return array<string, mixed>
     */
    private static function publicUser(array $user): array
    {
        unset($user['passwordHash'], $user['passwordSalt'], $user['password_hash'], $user['password_salt']);
        return $user;
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function shapeSessionUser(array $row): array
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

    private static function base64UrlDecode(string $value): string
    {
        $remainder = strlen($value) % 4;
        if ($remainder > 0) {
            $value .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($value, '-_', '+/'), true);
        return $decoded === false ? '' : $decoded;
    }

    /** @return array<string, mixed> */
    private static function body(Request $request): array
    {
        if (strlen($request->rawBody) > 1_500_000) {
            throw new HttpError(413, 'body_too_large');
        }
        $body = $request->jsonBody();
        if ($body === [] && stripos((string) $request->header('content-type'), 'application/x-www-form-urlencoded') !== false) {
            parse_str($request->rawBody, $parsed);
            if (is_array($parsed)) {
                $body = $parsed;
            }
        }
        return $body;
    }

    private static function clientIp(Request $request): string
    {
        if (self::trustCfConnectingIp()) {
            $forwarded = $request->header('cf-connecting-ip');
            if ($forwarded !== null && filter_var($forwarded, FILTER_VALIDATE_IP) !== false) {
                return $forwarded;
            }
        }
        return (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    }

    private static function trustCfConnectingIp(): bool
    {
        return Config::get('TRUST_CF_CONNECTING_IP') === '1'
            || getenv('TRUST_CF_CONNECTING_IP') === '1';
    }

    private static function appBaseUrl(Request $request): string
    {
        $configured = rtrim(Config::get('APP_BASE_URL'), '/');
        if ($configured !== '') {
            return $configured;
        }
        $scheme = Headers::isHttps() ? 'https' : 'http';
        return $scheme . '://' . (string) ($request->header('host') ?? 'localhost');
    }

    private static function rate(
        PDO $pdo,
        string $scope,
        string $subject,
        int $maxAttempts = 10,
        int $windowSeconds = 900,
        string $errorCode = 'rate_limited'
    ): void {
        RateLimit::hit($pdo, $scope, $subject, $maxAttempts, $windowSeconds, $errorCode);
    }

    private static function findUser(PDO $pdo, string $column, string $value): ?array
    {
        if (!in_array($column, ['google_id', 'email'], true) || $value === '') {
            return null;
        }
        $statement = $pdo->prepare(
            'SELECT id, email, name, role, tenant_id AS tenantId, employee_id AS employeeId,
                    email_verified AS emailVerified, password_hash AS passwordHash, password_salt AS passwordSalt
               FROM users WHERE ' . $column . ' = ? AND active = 1'
        );
        $statement->execute([$value]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return is_array($row) ? self::shapeUser($row) : null;
    }

    private static function authenticate(PDO $pdo, string $email, string $password): ?array
    {
        $statement = $pdo->prepare(
            'SELECT id, email, name, role, tenant_id AS tenantId, employee_id AS employeeId,
                    email_verified AS emailVerified, password_hash AS passwordHash, password_salt AS passwordSalt
               FROM users WHERE email = ? AND active = 1'
        );
        $statement->execute([$email]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            $candidate = Password::hash($password, 'pbkdf2-sha256$600000$nilelink-invalid-account-salt');
            Hmac::equals($candidate['hash'], 'invalid');
            return null;
        }
        if (!Password::verify($password, (string) ($row['passwordSalt'] ?? ''), (string) ($row['passwordHash'] ?? ''))) {
            return null;
        }
        if (Password::needsRehash((string) ($row['passwordSalt'] ?? ''))) {
            $upgraded = Password::hash($password);
            $update = $pdo->prepare(
                'UPDATE users SET password_hash = ?, password_salt = ?
                  WHERE id = ? AND password_hash = ? AND password_salt = ?'
            );
            $update->execute([
                $upgraded['hash'],
                $upgraded['salt'],
                (string) ($row['id'] ?? ''),
                (string) ($row['passwordHash'] ?? ''),
                (string) ($row['passwordSalt'] ?? '')
            ]);
            $row['passwordHash'] = $upgraded['hash'];
            $row['passwordSalt'] = $upgraded['salt'];
        }
        return self::shapeUser($row);
    }

    private static function upgradeEmployeePin(
        PDO $pdo,
        string $userId,
        string $employeeId,
        string $pin,
        string $oldHash,
        string $oldSalt
    ): void {
        if (!Password::needsRehash($oldSalt)) {
            return;
        }
        $upgraded = Password::hash($pin);
        $pdo->beginTransaction();
        try {
            $employeeUpdate = $pdo->prepare(
                'UPDATE employees SET pin_hash = ?, pin_salt = ? WHERE id = ? AND pin_hash = ? AND pin_salt = ?'
            );
            $employeeUpdate->execute([$upgraded['hash'], $upgraded['salt'], $employeeId, $oldHash, $oldSalt]);
            $userUpdate = $pdo->prepare(
                'UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ? AND password_hash = ? AND password_salt = ?'
            );
            $userUpdate->execute([$upgraded['hash'], $upgraded['salt'], $userId, $oldHash, $oldSalt]);
            $pdo->commit();
        } catch (\Throwable $error) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $error;
        }
    }

    /** @param array<string, mixed> $row */
    private static function shapeUser(array $row): array
    {
        return [
            'id' => (string) ($row['id'] ?? ''),
            'email' => (string) ($row['email'] ?? ''),
            'name' => (string) ($row['name'] ?? ''),
            'role' => (string) ($row['role'] ?? 'staff'),
            'tenantId' => isset($row['tenantId']) && $row['tenantId'] !== null ? (string) $row['tenantId'] : null,
            'employeeId' => isset($row['employeeId']) && $row['employeeId'] !== null ? (string) $row['employeeId'] : null,
            'emailVerified' => (int) ($row['emailVerified'] ?? 0) === 1,
            'passwordHash' => (string) ($row['passwordHash'] ?? ''),
            'passwordSalt' => (string) ($row['passwordSalt'] ?? '')
        ];
    }

    private static function assertAdminFactors(array $body, string $role): void
    {
        if ($role !== 'platform_admin') {
            return;
        }
        $configuredPin = Config::get('SUPER_ADMIN_PIN');
        if (!preg_match('/^\d{6,8}$/', $configuredPin)) {
            throw new HttpError(503, 'super_admin_not_configured');
        }
        $candidate = $body['pin'] ?? null;
        if (!is_string($candidate)
            || !preg_match('/^\d{6,8}$/', $candidate)
            || !Hmac::equals($candidate, $configuredPin)) {
            throw new HttpError(401, 'super_admin_pin_invalid');
        }
        if (Config::devAuthBypassEnabled()) {
            return;
        }
        $secret = Config::get('BOOTSTRAP_ADMIN_TOTP_SECRET');
        if ($secret === '') {
            throw new HttpError(503, 'super_admin_mfa_not_configured');
        }
        $totp = $body['totp'] ?? null;
        if (!is_string($totp) || !Totp::verify($secret, $totp)) {
            throw new HttpError(401, 'super_admin_mfa_invalid');
        }
    }

    private static function validateEmail(mixed $value): string
    {
        if (!is_string($value) || strlen($value) > 254) {
            throw new HttpError(400, 'email_required');
        }
        $email = strtolower(trim($value));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new HttpError(400, 'email_required');
        }
        return $email;
    }

    private static function validatePassword(mixed $value): string
    {
        if (!is_string($value) || strlen($value) < 14 || strlen($value) > 256) {
            throw new HttpError(400, 'password_too_short');
        }
        return $value;
    }

    private static function validatePasswordForLogin(mixed $value): string
    {
        if (!is_string($value) || strlen($value) < 1 || strlen($value) > 256) {
            throw new HttpError(400, 'password_required');
        }
        return $value;
    }

    private static function checkPin(mixed $value): ?string
    {
        if (!is_string($value) || !preg_match('/^\d{6,8}$/', $value)) {
            return 'invalid_pin_format';
        }
        $weak = ['000000', '111111', '123456', '654321', '121212', '112233', '123123', '789012', '159753', '12345678', '87654321'];
        if (in_array($value, $weak, true)) {
            return 'pin_too_common';
        }
        if (count(array_unique(str_split($value))) === 1) {
            return 'pin_too_repetitive';
        }
        $step = (int) ($value[1] ?? '') - (int) ($value[0] ?? '');
        if (abs($step) === 1 || abs($step) === 2) {
            $arithmetic = true;
            for ($index = 1; $index < strlen($value) - 1; $index += 1) {
                if ((int) $value[$index + 1] - (int) $value[$index] !== $step) {
                    $arithmetic = false;
                    break;
                }
            }
            if ($arithmetic) {
                return 'pin_sequential';
            }
        }
        $length = strlen($value);
        for ($size = 1; $size <= intdiv($length, 2); $size += 1) {
            $block = substr($value, 0, $size);
            if (substr(str_repeat($block, (int) ceil($length / $size)), 0, $length) === $value) {
                return 'pin_too_repetitive';
            }
        }
        return null;
    }

    private static function pinPepper(string $unavailableCode): string
    {
        $pepper = Config::get('EMPLOYEE_PIN_PEPPER');
        if (strlen($pepper) < 32 && !Config::devAuthBypassEnabled()) {
            throw new HttpError(503, $unavailableCode);
        }
        return $pepper !== '' ? $pepper : hash('sha256', 'dev-only-pin-pepper');
    }

    private static function assertPinNotLocked(array $row): void
    {
        $lockedUntil = (string) ($row['lockedUntil'] ?? '');
        if ($lockedUntil !== '' && !self::expired($lockedUntil)) {
            throw new HttpError(429, 'pin_locked');
        }
    }

    private static function recordFailedPin(PDO $pdo, string $employeeId, int $attempts): void
    {
        $attempts += 1;
        $lockUntil = $attempts >= 5 ? self::nowIso(900) : null;
        $statement = $pdo->prepare('UPDATE employees SET failed_pin_attempts = ?, pin_locked_until = ? WHERE id = ?');
        $statement->execute([$attempts, $lockUntil, $employeeId]);
    }

    /** @return array{limit: int, plan: string} */
    private static function employeeLimit(PDO $pdo, string $tenantId): array
    {
        $statement = $pdo->prepare(
            'SELECT t.grandfathered, t.plan_snapshot_json AS planSnapshotJson, t.plan_id AS planId,
                    t.status, t.paid_until AS paidUntil, t.trial_end AS trialEnd,
                    p.name AS planName, p.entitlements_json AS entitlementsJson, p.max_employees AS maxEmployees
               FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ?'
        );
        $statement->execute([$tenantId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'workspace_not_found');
        }
        $status = (string) ($row['status'] ?? '');
        $horizon = $status === 'TRIAL'
            ? (self::nullable((string) ($row['trialEnd'] ?? '')) ?: self::nullable((string) ($row['paidUntil'] ?? '')))
            : self::nullable((string) ($row['paidUntil'] ?? ''));
        if (in_array($status, ['SUSPENDED', 'EXPIRED'], true)
            || ($horizon !== null && substr($horizon, 0, 10) < gmdate('Y-m-d'))) {
            throw new HttpError(402, 'subscription_inactive', [
                'status' => $status === 'SUSPENDED' ? 'canceled' : 'expired'
            ]);
        }
        $limit = (int) ($row['maxEmployees'] ?? 3);
        $planName = (string) ($row['planName'] ?? '');
        if ((int) ($row['grandfathered'] ?? 0) === 1 && !empty($row['planSnapshotJson'])) {
            $snapshot = json_decode((string) $row['planSnapshotJson'], true);
            if (is_array($snapshot)) {
                $limit = (int) ($snapshot['limits']['max_employees'] ?? $snapshot['maxEmployees'] ?? $limit);
            }
        } else {
            $entitlements = json_decode((string) ($row['entitlementsJson'] ?? ''), true);
            if (is_array($entitlements)) {
                $limit = (int) ($entitlements['limits']['max_employees'] ?? $limit);
            }
        }
        return ['limit' => max(1, $limit), 'plan' => $planName];
    }

    /** @return array{language: string, numerals: string, calendar: string} */
    private static function loadPreferences(PDO $pdo, string $userId): array
    {
        $statement = $pdo->prepare('SELECT language, numerals, calendar FROM users WHERE id = ?');
        $statement->execute([$userId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        $language = (string) ($row['language'] ?? 'en');
        $numerals = (string) ($row['numerals'] ?? 'latn');
        $calendar = (string) ($row['calendar'] ?? 'gregory');
        return [
            'language' => $language === 'ar' ? 'ar' : 'en',
            'numerals' => $numerals === 'arab' ? 'arab' : 'latn',
            'calendar' => $calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
        ];
    }

    private static function peekVerificationToken(PDO $pdo, mixed $token): string
    {
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            return 'invalid';
        }
        $statement = $pdo->prepare('SELECT verification_expires_at AS expiresAt FROM users WHERE verification_token_hash = ?');
        $statement->execute([hash('sha256', $token)]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return 'invalid';
        }
        return self::expired((string) ($row['expiresAt'] ?? '')) ? 'expired' : 'ok';
    }

    private static function consumeVerificationToken(PDO $pdo, mixed $token): string
    {
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            return 'invalid';
        }
        $hash = hash('sha256', $token);
        $statement = $pdo->prepare('SELECT id, verification_expires_at AS expiresAt FROM users WHERE verification_token_hash = ?');
        $statement->execute([$hash]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            return 'invalid';
        }
        if (self::expired((string) ($row['expiresAt'] ?? ''))) {
            $clear = $pdo->prepare('UPDATE users SET verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?');
            $clear->execute([(string) $row['id']]);
            return 'expired';
        }
        $verify = $pdo->prepare(
            'UPDATE users SET email_verified = 1, verification_token_hash = NULL, verification_expires_at = NULL WHERE id = ?'
        );
        $verify->execute([(string) $row['id']]);
        return 'ok';
    }

    private static function boundedString(mixed $value, string $errorCode, int $minimum, int $maximum): string
    {
        if (!is_string($value)) {
            throw new HttpError(400, $errorCode);
        }
        $value = trim($value);
        if (strlen($value) < $minimum || strlen($value) > $maximum) {
            throw new HttpError(400, $errorCode);
        }
        return $value;
    }

    private static function optionalProfileValue(mixed $value, int $maximum): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (!is_string($value) || strlen($value) > $maximum) {
            throw new HttpError(400, 'invalid_profile_field');
        }
        return trim($value);
    }

    private static function businessType(mixed $value): string
    {
        return in_array($value, ['coffee_shop', 'restaurant', 'supermarket'], true) ? (string) $value : 'coffee_shop';
    }

    private static function currency(mixed $value): string
    {
        if ($value === null || $value === '') {
            return 'USD';
        }
        if (!is_string($value) || !preg_match('/^[A-Z]{3}$/', $value)) {
            throw new HttpError(400, 'invalid_currency');
        }
        $supported = ['USD', 'EUR', 'GBP', 'AED', 'SAR', 'CAD', 'AUD', 'LBP', 'SDG'];
        if (!in_array($value, $supported, true)) {
            throw new HttpError(400, 'invalid_currency');
        }
        return $value;
    }

    private static function timezone(mixed $value): string
    {
        if ($value === null || $value === '') {
            return 'UTC';
        }
        if (!is_string($value) || strlen($value) > 64) {
            throw new HttpError(400, 'invalid_timezone');
        }
        try {
            new \DateTimeZone($value);
        } catch (Throwable) {
            throw new HttpError(400, 'invalid_timezone');
        }
        return $value;
    }

    private static function nowIso(int $offsetSeconds = 0): string
    {
        return gmdate('Y-m-d\TH:i:s.v\Z', time() + $offsetSeconds);
    }

    private static function nullable(string $value): ?string
    {
        return $value === '' ? null : $value;
    }

    private static function expired(string $timestamp): bool
    {
        if ($timestamp === '') {
            return true;
        }
        $parsed = strtotime($timestamp);
        return $parsed === false || $parsed < time();
    }

    private static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4)
            . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
    }

    private static function audit(
        PDO $pdo,
        ?string $tenantId,
        string $actorId,
        string $action,
        string $entityType,
        string $entityId,
        array $details
    ): void {
        $statement = $pdo->prepare(
            'INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            self::uuid(),
            $tenantId,
            $actorId,
            $action,
            $entityType,
            $entityId,
            json_encode($details, JSON_THROW_ON_ERROR),
            self::nowIso()
        ]);
    }

    private static function fixtureMode(): bool
    {
        return !Connection::isConfigured() && Config::devAuthBypassEnabled();
    }

    /** @param array<string, mixed> $extra */
    private static function fixtureSessionResult(array $user, array $extra = []): ApiResult
    {
        $public = self::publicUser($user);
        return ApiResult::ok(
            array_merge(['success' => true, 'user' => $public], $extra),
            200,
            ['Set-Cookie' => self::fixtureSessionCookie($public)]
        );
    }

    /** @param array<string, mixed> $user */
    private static function fixtureSessionCookie(array $user): string
    {
        $hours = max(1, min(24, (int) (Config::get('SESSION_TTL_HOURS', '8') ?: 8)));
        $userId = (string) ($user['id'] ?? '');
        $passwordPrefix = self::localPasswordPrefix($userId) ?? self::fixturePasswordPrefix($userId);
        $payload = self::base64UrlEncode((string) json_encode([
            'sub' => $userId,
            'pw' => $passwordPrefix,
            'exp' => time() + $hours * 3600,
            'v' => 1
        ], JSON_THROW_ON_ERROR));
        $token = 'v2.' . $payload . '.' . Hmac::sha256(Hmac::secret('POS_SESSION_SECRET'), $payload);
        return Cookie::header('nl_session', $token, $hours * 3600);
    }

    private static function fixturePasswordPrefix(string $userId): string
    {
        return substr(hash('sha256', 'fixture-user:' . $userId), 0, 12);
    }

    private static function localPasswordPrefix(string $userId): ?string
    {
        foreach (self::localAccounts() as $account) {
            if ((string) ($account['id'] ?? '') === $userId) {
                return substr((string) ($account['passwordHash'] ?? ''), 0, 12);
            }
        }
        return null;
    }

    /** @param array<string, mixed> $account @return array<string, mixed> */
    private static function shapeLocalUser(array $account): array
    {
        return [
            'id' => (string) ($account['id'] ?? ''),
            'email' => (string) ($account['email'] ?? ''),
            'name' => (string) ($account['name'] ?? ''),
            'role' => (string) ($account['role'] ?? 'owner'),
            'tenantId' => (string) ($account['tenantId'] ?? ''),
            'employeeId' => isset($account['employeeId']) ? (string) $account['employeeId'] : null,
            'emailVerified' => (bool) ($account['emailVerified'] ?? false)
        ];
    }

    /** @return array<string, array<string, mixed>> */
    private static function localAccounts(): array
    {
        $state = self::readLocalAuthState();
        $accounts = $state['users'] ?? null;
        if (!is_array($accounts)) {
            return [];
        }
        $result = [];
        foreach ($accounts as $key => $account) {
            if (is_array($account)) {
                $result[(string) $key] = $account;
            }
        }
        return $result;
    }

    /** @return array<string, mixed> */
    private static function findLocalAccountByEmail(string $email): ?array
    {
        return self::localAccounts()[strtolower($email)] ?? null;
    }

    /** @return array<string, mixed> */
    private static function findLocalAccountById(string $userId): ?array
    {
        foreach (self::localAccounts() as $account) {
            if ((string) ($account['id'] ?? '') === $userId) {
                return $account;
            }
        }
        return null;
    }

    /** @param array<string, mixed> $account */
    private static function saveLocalAccount(array $account): void
    {
        $state = self::readLocalAuthState();
        $users = is_array($state['users'] ?? null) ? $state['users'] : [];
        $users[strtolower((string) ($account['email'] ?? ''))] = $account;
        $state['users'] = $users;
        self::writeLocalAuthState($state);
    }

    /** @return array<string, mixed> */
    private static function readLocalAuthState(): array
    {
        if (!is_file(self::LOCAL_AUTH_STATE)) {
            return [];
        }
        try {
            $decoded = json_decode((string) file_get_contents(self::LOCAL_AUTH_STATE), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }

    /** @param array<string, mixed> $state */
    private static function writeLocalAuthState(array $state): void
    {
        $directory = dirname(self::LOCAL_AUTH_STATE);
        if (!is_dir($directory)) {
            mkdir($directory, 0775, true);
        }
        file_put_contents(
            self::LOCAL_AUTH_STATE,
            json_encode($state, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            LOCK_EX
        );
    }

    private static function fixtureRegister(Request $request): ApiResult
    {
        $body = self::body($request);
        Captcha::verifyRegistration($request, $body['turnstileToken'] ?? null);

        $email = self::validateEmail($body['email'] ?? null);
        if (self::findLocalAccountByEmail($email) !== null) {
            throw new HttpError(409, 'email_already_registered');
        }
        $password = self::validatePassword($body['password'] ?? null);
        $ownerName = self::boundedString($body['ownerName'] ?? null, 'owner_name_invalid', 2, 120);
        $pinProblem = self::checkPin($body['pin'] ?? null);
        if ($pinProblem !== null) {
            throw new HttpError(400, $pinProblem);
        }
        self::pinPepper('terminal_access_unavailable');
        $name = self::boundedString($body['name'] ?? null, 'business_name_invalid', 2, 120);
        $adminPhone = self::optionalProfileValue($body['adminPhone'] ?? null, 40);
        $city = self::optionalProfileValue($body['city'] ?? null, 120);
        $businessType = self::businessType($body['businessType'] ?? null);
        $planId = $body['planId'] ?? null;
        if (!is_string($planId) || !preg_match('/^[a-z0-9-]{1,64}$/', $planId)) {
            throw new HttpError(400, 'plan_required');
        }
        $plan = null;
        foreach (self::fixtureData()['plans'] ?? [] as $candidate) {
            if (is_array($candidate) && (string) ($candidate['id'] ?? '') === $planId) {
                $plan = $candidate;
                break;
            }
        }
        if ($plan === null) {
            throw new HttpError(400, 'plan_unavailable');
        }
        $currency = self::currency($body['currency'] ?? null);
        self::timezone($body['timezone'] ?? null);

        $googleId = is_string($body['googleId'] ?? null) && $body['googleId'] !== '' ? $body['googleId'] : null;
        $mailConfigured = Mailer::deliveryConfigured();
        $verificationRequired = $googleId === null && ($mailConfigured || !Config::devAuthBypassEnabled());
        if ($verificationRequired && !$mailConfigured) {
            throw new HttpError(503, 'email_verification_unavailable');
        }
        $verificationToken = $verificationRequired ? Password::randomToken(32) : null;
        $credentials = Password::hash($password);
        $tenantId = self::uuid();
        $expiry = gmdate('Y-m-d', time() + 14 * 86400);
        $tenantView = [
            'id' => $tenantId,
            'name' => $name,
            'adminEmail' => $email,
            'adminPhone' => $adminPhone,
            'city' => $city,
            'plan' => (string) ($plan['name'] ?? ''),
            'planId' => (string) ($plan['id'] ?? ''),
            'accessCode' => '',
            'paidUntil' => $expiry,
            'status' => 'TRIAL',
            'currency' => $currency,
            'created' => gmdate('Y-m-d'),
            'organizationId' => self::uuid(),
            'isMultiBranch' => false,
            'businessType' => $businessType
        ];
        $account = [
            'id' => self::uuid(),
            'email' => $email,
            'name' => $ownerName,
            'passwordHash' => $credentials['hash'],
            'passwordSalt' => $credentials['salt'],
            'role' => 'owner',
            'tenantId' => $tenantId,
            'employeeId' => self::uuid(),
            'tenant' => $tenantView,
            'emailVerified' => !$verificationRequired,
            'verificationTokenHash' => $verificationToken !== null ? hash('sha256', $verificationToken) : null,
            'verificationExpiresAt' => $verificationToken !== null ? self::nowIso(86400) : null,
            'resetTokenHash' => null,
            'resetExpiresAt' => null,
            'language' => 'en',
            'numerals' => 'latn',
            'calendar' => 'gregory'
        ];

        if ($verificationToken !== null) {
            $link = self::appBaseUrl($request) . '/api/auth/verify-email?token=' . rawurlencode($verificationToken);
            $delivery = Mailer::send(Mailer::verificationEmail($email, $ownerName, $link, $name));
            if (($delivery['sent'] ?? false) !== true) {
                throw new HttpError(502, 'verification_email_failed');
            }
        }
        self::saveLocalAccount($account);

        if ($verificationRequired) {
            return ApiResult::ok([
                'success' => true,
                'requiresVerification' => true,
                'email' => $email,
                'tenant' => $tenantView
            ]);
        }
        return self::fixtureSessionResult(self::shapeLocalUser($account), [
            'tenant' => $tenantView,
            'requiresVerification' => false
        ]);
    }

    private static function fixtureLogin(Request $request): ApiResult
    {
        $body = self::body($request);
        $email = self::validateEmail($body['email'] ?? null);
        $password = self::validatePasswordForLogin($body['password'] ?? null);
        $account = self::findLocalAccountByEmail($email);
        if ($account === null
            || !Password::verify($password, (string) ($account['passwordSalt'] ?? ''), (string) ($account['passwordHash'] ?? ''))) {
            throw new HttpError(401, 'invalid_login_credentials');
        }
        return self::fixtureSessionResult(self::shapeLocalUser($account));
    }

    private static function fixtureResendVerification(Request $request): ApiResult
    {
        $user = self::requireUser($request);
        if (($user['role'] ?? null) === 'platform_admin') {
            throw new HttpError(400, 'verification_not_required');
        }
        if (!Permissions::can((string) ($user['role'] ?? null), 'account.verify')) {
            throw new HttpError(403, 'owner_only_verification');
        }
        $account = self::findLocalAccountById((string) ($user['id'] ?? ''));
        if ($account === null || ($account['emailVerified'] ?? false) === true) {
            return ApiResult::ok(['success' => true, 'alreadyVerified' => true]);
        }
        if (!Mailer::deliveryConfigured()) {
            $account['emailVerified'] = true;
            $account['verificationTokenHash'] = null;
            $account['verificationExpiresAt'] = null;
            self::saveLocalAccount($account);
            return ApiResult::ok(['success' => true, 'alreadyVerified' => true]);
        }

        $token = Password::randomToken(32);
        $account['verificationTokenHash'] = hash('sha256', $token);
        $account['verificationExpiresAt'] = self::nowIso(86400);
        self::saveLocalAccount($account);
        $tenant = is_array($account['tenant'] ?? null) ? $account['tenant'] : [];
        $link = self::appBaseUrl($request) . '/api/auth/verify-email?token=' . rawurlencode($token);
        $message = Mailer::verificationEmail(
            (string) ($account['email'] ?? ''),
            (string) ($account['name'] ?? ''),
            $link,
            (string) ($tenant['name'] ?? 'your business'),
            (string) ($account['language'] ?? 'en')
        );
        if ((Mailer::send($message)['sent'] ?? false) !== true) {
            throw new HttpError(502, 'email_send_failed');
        }
        return ApiResult::ok(['success' => true, 'sent' => true]);
    }

    private static function fixtureVerifyEmail(Request $request, string $method): ApiResult
    {
        if ($method === 'GET') {
            $token = $request->query['token'] ?? null;
            $status = self::fixturePeekVerificationToken($token);
            if ($status !== 'ok') {
                self::verificationPage($status);
            }
            self::verificationConfirmPage((string) $token);
        }
        if ($method !== 'POST') {
            throw new HttpError(405, 'method_not_allowed');
        }
        $body = self::body($request);
        $token = $body['token'] ?? ($request->query['token'] ?? null);
        self::verificationPage(self::fixtureConsumeVerificationToken($token));
    }

    private static function fixturePeekVerificationToken(mixed $token): string
    {
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            return 'invalid';
        }
        $hash = hash('sha256', $token);
        foreach (self::localAccounts() as $account) {
            if (($account['verificationTokenHash'] ?? null) !== $hash) {
                continue;
            }
            $expires = (string) ($account['verificationExpiresAt'] ?? '');
            return self::expired($expires) ? 'expired' : 'ok';
        }
        return 'invalid';
    }

    private static function fixtureConsumeVerificationToken(mixed $token): string
    {
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            return 'invalid';
        }
        $hash = hash('sha256', $token);
        foreach (self::localAccounts() as $account) {
            if (($account['verificationTokenHash'] ?? null) !== $hash) {
                continue;
            }
            if (self::expired((string) ($account['verificationExpiresAt'] ?? ''))) {
                $account['verificationTokenHash'] = null;
                $account['verificationExpiresAt'] = null;
                self::saveLocalAccount($account);
                return 'expired';
            }
            $account['emailVerified'] = true;
            $account['verificationTokenHash'] = null;
            $account['verificationExpiresAt'] = null;
            self::saveLocalAccount($account);
            return 'ok';
        }
        return 'invalid';
    }

    private static function fixtureChangePassword(Request $request): ApiResult
    {
        $user = self::requireUser($request);
        $body = self::body($request);
        $current = self::validatePasswordForLogin($body['password'] ?? null);
        $next = self::validatePassword($body['newPassword'] ?? null);
        if (Hmac::equals($current, $next)) {
            throw new HttpError(400, 'new_password_reused');
        }
        self::assertAdminFactors($body, (string) ($user['role'] ?? ''));
        $account = self::findLocalAccountById((string) ($user['id'] ?? ''));
        if ($account === null
            || !Password::verify($current, (string) ($account['passwordSalt'] ?? ''), (string) ($account['passwordHash'] ?? ''))) {
            throw new HttpError(401, 'current_password_incorrect');
        }
        $credentials = Password::hash($next);
        $account['passwordHash'] = $credentials['hash'];
        $account['passwordSalt'] = $credentials['salt'];
        self::saveLocalAccount($account);
        return self::fixtureSessionResult(self::shapeLocalUser($account));
    }

    private static function fixtureForgotPassword(Request $request): ApiResult
    {
        $email = self::validateEmail(self::body($request)['email'] ?? null);
        $account = self::findLocalAccountByEmail($email);
        if ($account === null) {
            return ApiResult::ok(['success' => true]);
        }
        $token = Password::randomToken(32);
        $account['resetTokenHash'] = hash('sha256', $token);
        $account['resetExpiresAt'] = self::nowIso(3600);
        self::saveLocalAccount($account);
        if (Mailer::deliveryConfigured()) {
            $tenant = is_array($account['tenant'] ?? null) ? $account['tenant'] : [];
            $link = self::appBaseUrl($request) . '/?reset-token=' . rawurlencode($token);
            Mailer::send(Mailer::passwordResetEmail(
                $email,
                (string) ($account['name'] ?? ''),
                $link,
                (string) ($tenant['name'] ?? 'NileLink Stock')
            ));
        }
        return ApiResult::ok(['success' => true]);
    }

    private static function fixtureResetPassword(Request $request): ApiResult
    {
        $body = self::body($request);
        $token = $body['token'] ?? null;
        if (!is_string($token) || strlen($token) < 16 || strlen($token) > 256) {
            throw new HttpError(400, 'This reset link is invalid or has expired.');
        }
        $hash = hash('sha256', $token);
        foreach (self::localAccounts() as $account) {
            if (($account['resetTokenHash'] ?? null) !== $hash) {
                continue;
            }
            if (self::expired((string) ($account['resetExpiresAt'] ?? ''))) {
                $account['resetTokenHash'] = null;
                $account['resetExpiresAt'] = null;
                self::saveLocalAccount($account);
                throw new HttpError(400, 'This reset link has expired. Please request a new one.');
            }
            $password = self::validatePassword($body['newPassword'] ?? null);
            $credentials = Password::hash($password);
            $account['passwordHash'] = $credentials['hash'];
            $account['passwordSalt'] = $credentials['salt'];
            $account['resetTokenHash'] = null;
            $account['resetExpiresAt'] = null;
            self::saveLocalAccount($account);
            return ApiResult::ok(['success' => true]);
        }
        throw new HttpError(400, 'This reset link is invalid or has expired.');
    }

    private static function fixturePreferences(Request $request, string $method): ApiResult
    {
        $user = self::requireUser($request);
        $account = self::findLocalAccountById((string) ($user['id'] ?? ''));
        $preferences = [
            'language' => is_array($account) && ($account['language'] ?? '') === 'ar' ? 'ar' : 'en',
            'numerals' => is_array($account) && ($account['numerals'] ?? '') === 'arab' ? 'arab' : 'latn',
            'calendar' => is_array($account) && ($account['calendar'] ?? '') === 'islamic-umalqura'
                ? 'islamic-umalqura'
                : 'gregory'
        ];
        if ($method === 'GET') {
            return ApiResult::ok(['preferences' => $preferences]);
        }
        if ($method !== 'PUT') {
            throw new HttpError(405, 'method_not_allowed');
        }
        $body = self::body($request);
        $preferences = [
            'language' => ($body['language'] ?? null) === 'ar' ? 'ar' : 'en',
            'numerals' => ($body['numerals'] ?? null) === 'arab' ? 'arab' : 'latn',
            'calendar' => ($body['calendar'] ?? null) === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
        ];
        if (is_array($account)) {
            foreach ($preferences as $key => $value) {
                $account[$key] = $value;
            }
            self::saveLocalAccount($account);
        }
        return ApiResult::ok(['preferences' => $preferences]);
    }

    private static function base64UrlEncode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }
}
