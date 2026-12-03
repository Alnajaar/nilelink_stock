# Hostinger deployment

This document describes the Hostinger release path for the native PHP/MySQL port. It is additive to the Cloudflare deployment documented in `README.md`; it does not change or replace the Cloudflare workflow. No upload, migration application, or deploy command is executed as part of writing this document.

## Upload contract

The uploadable tree is exactly `hostinger/build/public_html/`:

- the built files from `dist/` (including `index.html`, `assets/`, `sw.js`, `manifest.json`, and localized manifests)
- `api.php` — a compiled single-file PHP front controller containing only the `NileLink\*` classes from `hostinger/src/`
- `.htaccess` — Apache rewrite, HTTPS, and security-header rules

Nothing else is uploaded: no `hostinger/sql/`, `hostinger/bin/`, `hostinger/config/`, `hostinger/tests/`, fixtures, `.env`, Cloudflare `functions/`, `migrations/`, `wrangler.toml`, `package.json`, `src/`, or `node_modules/`.

## 1. Build the bundle locally

```powershell
npm ci
npm run build
npm run bundle:hostinger
```

`npm run bundle:hostinger` fails without `dist/index.html` and verifies that the generated bundle contains no forbidden path. Confirm the output directory is `hostinger/build/public_html` before uploading.

## 2. Prepare Hostinger

1. Use a hosting plan with PHP 8.3, Apache `mod_rewrite` and `mod_headers`, and a dedicated MySQL database.
2. Set the site document root to `public_html`.
3. Enable SSL and confirm HTTPS redirects work before enabling authenticated routes.
4. Create a database, a dedicated database user, and a strong password in the Hostinger control panel. Record the variable names, not values, in your change ticket: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.

## 3. Apply the schema out of band

The schema is not part of the upload bundle. From a trusted local checkout, run `hostinger/bin/migrate.php` with `DB_*` pointed at the Hostinger database, or import `hostinger/sql/001_init_mysql.sql` and then `hostinger/sql/002_inventory_categories.sql` in that order through phpMyAdmin. Both files are required: `002` creates the per-tenant category customization table used by the POS catalog. Never place SQL files, migration binaries, or seed data in `public_html`.

Back up the database before applying any migration. Forward-only checksums in `schema_migrations` prevent edited applied baselines from being replayed. See `docs/HOSTINGER-DB-MIGRATION.md`.

## 4. Configure variables in the Hostinger panel

Set these names in the hosting control panel environment-variable section; do not upload `config.local.php` and do not put values in source control, chat, or logs:

- Transport/runtime: `HOSTINGER_ENV=production`, `APP_BASE_URL`
- Database: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`
- Sessions and PINs: `SESSION_TTL_HOURS`, `POS_SESSION_SECRET`, `EMPLOYEE_PIN_PEPPER`
- Platform bootstrap/MFA: `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_TOKEN`, `BOOTSTRAP_ADMIN_TOTP_SECRET`, `SUPER_ADMIN_PIN`
- Billing: `LICENSE_SIGNING_SECRET`
- Mail: `RESEND_API_KEY`, `MAIL_FROM`, `SUPPORT_EMAIL`
- Captcha/OAuth: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`

Leave `ALLOW_INSECURE_AUTH` and `HOSTINGER_E2E_MODE` unset (or `0`). They are ignored outside `local`, but keeping them absent makes the production posture explicit. `LICENSE_SIGNING_SECRET`, `POS_SESSION_SECRET`, and `EMPLOYEE_PIN_PEPPER` must be independently generated random values of at least 32 characters. After bootstrap succeeds, remove the one-time bootstrap token.

## 5. Upload only the bundle

Upload the **contents** of `hostinger/build/public_html/` to `public_html/`, overwriting stale hashed assets. Do not upload the `hostinger/` source directory itself, a local config file, `.env`, tests, SQL, or Cloudflare build metadata. `.htaccess` must remain at `public_html/.htaccess` and `api.php` at `public_html/api.php`.

## 6. Verify

1. `GET https://<domain>/api/health` returns HTTP 200 with `status: "ready"` and `devAuthBypass: false`.
2. `GET /api/definitely-not-a-route` returns JSON 404 with `error: "route_not_found"`.
3. `POST /api/*` without an `Origin` matching the host returns `403 cors_not_allowed`.
4. The SPA shell returns 200 with the Content-Security-Policy and Permissions-Policy values set by `public_html/.htaccess` (`_headers` is a Cloudflare-only file and is blocked by the Hostinger rewrite rules).
5. With an authenticated owner: `GET /api/tenant/billing`, `POST /api/tenant/activate-code`, `POST /api/tenant/renewal-request`, and support ticket create/reply.
6. With an authenticated platform admin: license code issue/revoke, renewal request resolve, support inbox reply/status, audit, and analytics.
7. Confirm a redeemed activation code sets the tenant to `ACTIVE` and creates a paid invoice; confirm a revoked code is rejected.
8. Check application logs for unexpected entries. API errors use fixed codes only; no secret value, license code, request body, or exception message should appear.

## 7. Rollback and operations

Keep the previous verified bundle and a tested database backup available. Roll back by restoring the previous bundle contents and, only if schema or data changed, restoring the backup into a separate database before switching traffic. Do not edit an applied migration in place; create a new numbered migration for forward changes.

This document only describes the procedure. It does not upload files, execute migrations, deploy, or print secret values.
