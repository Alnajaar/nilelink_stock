<?php
declare(strict_types=1);

// Copy to config.local.php for local development and fill real values there.
// config.local.php is gitignored and must never be uploaded to Hostinger.
// Use variable names only here; no secret values belong in this file.

return [
    'HOSTINGER_ENV' => 'local',
    'HOSTINGER_E2E_MODE' => '0',
    'ALLOW_INSECURE_AUTH' => '0',
    'APP_BASE_URL' => '',

    'DB_HOST' => '',
    'DB_PORT' => '3306',
    'DB_NAME' => '',
    'DB_USER' => '',
    'DB_PASSWORD' => '',

    'SESSION_TTL_HOURS' => '8',
    'POS_SESSION_SECRET' => '',
    'EMPLOYEE_PIN_PEPPER' => '',
    'LICENSE_SIGNING_SECRET' => '',
    'BOOTSTRAP_ADMIN_EMAIL' => '',
    'BOOTSTRAP_ADMIN_TOKEN' => '',
    'BOOTSTRAP_ADMIN_TOTP_SECRET' => '',
    'SUPER_ADMIN_PIN' => '',

    'TURNSTILE_SITE_KEY' => '',
    'TURNSTILE_SECRET_KEY' => '',
    'RESEND_API_KEY' => '',
    'MAIL_FROM' => '',
    'SUPPORT_EMAIL' => '',

    'GOOGLE_CLIENT_ID' => '',
    'GOOGLE_CLIENT_SECRET' => ''
];
