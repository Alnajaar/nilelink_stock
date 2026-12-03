<?php
declare(strict_types=1);

namespace NileLink\Db;

use NileLink\Config;
use PDO;
use Throwable;

final class Health
{
    private const REQUIRED_TABLES = [
        'users',
        'tenants',
        'plans',
        'time_entries',
        'inventory_items',
        'inventory_categories',
        'pos_sales',
        'pos_registers',
        'pos_register_sessions'
    ];

    /** @return array<string, bool|string> */
    public static function snapshot(?PDO $connection = null): array
    {
        $databaseConfigured = Connection::isConfigured();
        $databaseReady = false;

        if ($databaseConfigured) {
            try {
                $pdo = $connection ?? Connection::connect();
                $placeholders = implode(', ', array_fill(0, count(self::REQUIRED_TABLES), '?'));
                $statement = $pdo->prepare(
                    "SELECT COUNT(*) AS count FROM information_schema.TABLES
                     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ($placeholders)"
                );
                $statement->execute(self::REQUIRED_TABLES);
                $databaseReady = (int) $statement->fetchColumn() === count(self::REQUIRED_TABLES);
            } catch (Throwable) {
                $databaseReady = false;
            }
        }

        $devAuthBypass = Config::devAuthBypassEnabled();
        $posSessionConfigured = self::hasMinimumLength('POS_SESSION_SECRET', 32);
        $mailConfigured = Config::has('RESEND_API_KEY') && Config::has('MAIL_FROM');
        $captchaConfigured = Config::has('TURNSTILE_SITE_KEY') && Config::has('TURNSTILE_SECRET_KEY');
        $licenseSigningConfigured = self::hasMinimumLength('LICENSE_SIGNING_SECRET', 32);
        $superAdminPinConfigured = (bool) preg_match('/^\d{6,8}$/', Config::get('SUPER_ADMIN_PIN'));

        $authConfigured = Config::has('BOOTSTRAP_ADMIN_EMAIL')
            && self::hasMinimumLength('BOOTSTRAP_ADMIN_TOKEN', 32)
            && self::hasMinimumLength('EMPLOYEE_PIN_PEPPER', 32)
            && $superAdminPinConfigured
            && $posSessionConfigured;

        $registrationReady = $devAuthBypass || ($mailConfigured && $captchaConfigured);
        $superAdminMfaReady = $devAuthBypass || Config::has('BOOTSTRAP_ADMIN_TOTP_SECRET');

        $ready = $databaseConfigured
            && $databaseReady
            && $authConfigured
            && $registrationReady
            && $superAdminMfaReady
            && ($devAuthBypass || $licenseSigningConfigured);

        return [
            'status' => $ready ? 'ready' : 'degraded',
            'databaseConfigured' => $databaseConfigured,
            'databaseReady' => $databaseReady,
            'authConfigured' => $authConfigured,
            'posSessionConfigured' => $posSessionConfigured,
            'mailConfigured' => $mailConfigured,
            'captchaConfigured' => $captchaConfigured,
            'registrationReady' => $registrationReady,
            'superAdminMfaReady' => $superAdminMfaReady,
            'licenseSigningConfigured' => $licenseSigningConfigured,
            'devAuthBypass' => $devAuthBypass,
            'timestamp' => gmdate('c')
        ];
    }

    private static function hasMinimumLength(string $key, int $minimum): bool
    {
        return strlen(Config::get($key)) >= $minimum;
    }
}
