<?php
declare(strict_types=1);

namespace NileLink;

final class Config
{
    /** @var array<string, string> */
    private static array $values = [];

    private const KEYS = [
        'HOSTINGER_ENV',
        'HOSTINGER_E2E_MODE',
        'ALLOW_INSECURE_AUTH',
        'APP_BASE_URL',
        'DB_HOST',
        'DB_PORT',
        'DB_NAME',
        'DB_USER',
        'DB_PASSWORD',
        'SESSION_TTL_HOURS',
        'POS_SESSION_SECRET',
        'EMPLOYEE_PIN_PEPPER',
        'LICENSE_SIGNING_SECRET',
        'BOOTSTRAP_ADMIN_EMAIL',
        'BOOTSTRAP_ADMIN_TOKEN',
        'BOOTSTRAP_ADMIN_TOTP_SECRET',
        'SUPER_ADMIN_PIN',
        'TURNSTILE_SITE_KEY',
        'TURNSTILE_SECRET_KEY',
        'RESEND_API_KEY',
        'MAIL_FROM',
        'SUPPORT_EMAIL',
        'GOOGLE_CLIENT_ID',
        'GOOGLE_CLIENT_SECRET'
    ];

    public static function load(string $configDirectory): void
    {
        $values = [];

        $local = rtrim($configDirectory, '/\\') . DIRECTORY_SEPARATOR . 'config.local.php';
        if (is_file($local)) {
            $loaded = require $local;
            if (is_array($loaded)) {
                foreach ($loaded as $key => $value) {
                    $values[(string) $key] = (string) $value;
                }
            }
        }

        foreach (self::KEYS as $key) {
            $environment = getenv($key);
            if ($environment !== false) {
                $values[$key] = $environment;
            }
        }

        self::$values = $values;
    }

    public static function get(string $key, string $default = ''): string
    {
        return self::$values[$key] ?? $default;
    }

    public static function has(string $key): bool
    {
        return isset(self::$values[$key]) && self::$values[$key] !== '';
    }

    public static function setEnvironment(string $environment): void
    {
        $environment = strtolower(trim($environment));
        if (!in_array($environment, ['local', 'staging', 'production'], true)) {
            throw new \InvalidArgumentException('Hostinger environment must be local, staging, or production.');
        }

        self::$values['HOSTINGER_ENV'] = $environment;
    }

    public static function environment(): string
    {
        $environment = strtolower(trim(self::get('HOSTINGER_ENV', 'local')));
        return in_array($environment, ['local', 'staging', 'production'], true) ? $environment : 'local';
    }

    public static function isLocal(): bool
    {
        return self::environment() === 'local';
    }

    /**
     * Insecure auth shortcuts are ignored outside local development, even if a
     * hosting environment variable or an uploaded config file sets them.
     */
    public static function devAuthBypassEnabled(): bool
    {
        return self::isLocal() && (
            self::get('ALLOW_INSECURE_AUTH') === '1' || self::get('HOSTINGER_E2E_MODE') === '1'
        );
    }
}
