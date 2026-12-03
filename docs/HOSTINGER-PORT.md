# Hostinger native PHP/MySQL port

This document describes the additive Hostinger runtime that lives beside the Cloudflare Pages Functions backend. The Cloudflare files, D1 migrations, Wrangler configuration, and Cloudflare documentation are unchanged.

## Architecture

The Hostinger target is a conventional PHP 8.3 application on Apache/MySQL (MariaDB is compatible):

- The browser receives the same Vite-built `dist/` SPA as the Cloudflare deployment.
- `public_html/.htaccess` forces HTTPS, blocks Cloudflare-only metadata files, rewrites every `/api/*` request to `api.php`, and serves the SPA shell for client-side routes.
- `api.php` is the single API front controller. It loads `config/bootstrap.php`, which registers a `NileLink\*` PSR-style autoloader (`NileLink\Foo\Bar` → `hostinger/src/Foo/Bar.php`) and loads configuration from process variables (or a local-only `config.local.php`).
- `NileLink\Http\Request` normalizes method, path, query, headers, and JSON body. `NileLink\Http\Router` dispatches to handlers that declare their own `handles()` predicate, then serializes `ApiResult` as JSON.
- `NileLink\Db\Connection` creates the MySQL PDO connection. `NileLink\Db\Migrator`, `Health`, and `SqlScript` support schema application and health checks.
- MySQL baseline: `hostinger/sql/001_init_mysql.sql` plus the additive category migration `hostinger/sql/002_inventory_categories.sql`. Money is always `*_minor BIGINT`, quantities are `*_milli BIGINT`, and rates are `*_bps INT`. Sale children are normalized tables; there are no JSON sale documents.

Source layout:

| Path | Responsibility |
| --- | --- |
| `hostinger/api.php` | API front controller |
| `hostinger/config/bootstrap.php` | Autoloader and config loading |
| `hostinger/src/Http/` | Request, Router, Response, Headers, ApiResult, Handler |
| `hostinger/src/Security/` | Sessions, cookies, HMAC, PIN/password helpers, permissions, SameOrigin, RateLimit, HttpError |
| `hostinger/src/Db/` | Connection, Migrator, Health, SqlScript |
| `hostinger/src/BusinessType/` | Generated business-type registry |
| `hostinger/src/Tenant/` | Billing, audit, mail, support-row, identifier, and access helpers used by the API handlers |
| `hostinger/src/Api/` | Route handlers for auth, public data, inventory, POS, workforce, tenant, support, admin, and superadmin |
| `hostinger/sql/` | MySQL baseline, seed data |
| `hostinger/bin/` | Migrate, seed, verify-db, smoke, dev-router |
| `hostinger/tests/` | PHP-only contract tests and local E2E fixtures |

## Request lifecycle

1. `Request::fromGlobals()` reads the incoming request.
2. `Router::dispatch()` handles `/api/health`, rejects `OPTIONS` and direct `/api.php` entry, then asks each registered handler whether it handles the path/method.
3. Handlers return `ApiResult::ok(...)` or throw `NileLink\Security\HttpError`, which the router converts to the same `{ "error": "code", "values": ... }` envelope used by Cloudflare.
4. Every mutation calls `SameOrigin::assert()` before doing work. Sessions are required through `Session::require(Request, PDO)` when a database is configured.
5. Authorization uses the generated `NileLink\Security\Permissions` registry; `plan.view`, `platform.manage`, and role checks gate tenant billing, support, and platform endpoints.

## Security properties

- Session tokens are HMAC-signed with `POS_SESSION_SECRET`; legacy DB sessions remain supported.
- License codes are `NLS1.<payload>.<HMAC>` values signed with `LICENSE_SIGNING_SECRET`. Only a SHA-256 hash and a short hint are stored in MySQL. Codes are tenant-bound, single-use, time-limited, and revocable.
- Money calculations are integer-only. Term discount percentages are converted to basis points before being applied to minor units.
- Audit writes are append-only and scrub keys such as codes, tokens, passwords, and secrets before storing details. API errors use fixed codes; no exception message, request body, or secret value is logged or returned.
- `RateLimit` uses the shared `rate_limits` table, so counters are persistent rather than per-process. The port adds conservative limits to activation, ticket creation, and license issuance.
- `devAuthBypassEnabled()` is true only for `HOSTINGER_ENV=local` with `ALLOW_INSECURE_AUTH=1` or `HOSTINGER_E2E_MODE=1`. It is ignored in staging and production.

## Configuration

Variable names are listed in `hostinger/config/config.example.php` and `.env.example`. Use names only in source control; real values belong in a local `config.local.php` (gitignored, never bundled) or in the Hostinger environment-variable panel. Required names for this port include `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `SESSION_TTL_HOURS`, `POS_SESSION_SECRET`, `LICENSE_SIGNING_SECRET`, `SUPPORT_EMAIL`, `RESEND_API_KEY`, and `MAIL_FROM`. See `docs/HOSTINGER-DB-MIGRATION.md` for schema-specific names.

## Route ownership

H2 owns `/api/auth/*`, `/api/me/preferences`, `/api/invite/*`, `/api/plans*`, `/api/content*`, `/api/tenants` (list), `/api/tenant/lookup`, `/api/tenant/entitlements`, and `/api/tenants/{id}` PUT. H3 owns `/api/inventory*` and `/api/sync`, H4 owns `/api/pos*`, and H5 owns `/api/workforce*`. This document's handler family covers tenant billing/activation/renewal, support tickets, and platform-admin billing/support/audit routes. There are no `/api/admin/*` routes in `functions/api/[[route]].ts`; `AdminHandler` is an explicit no-op.

## Local E2E fallback

When `Config::devAuthBypassEnabled()` is true **and** no database is configured, tenant/support/superadmin GET handlers can return empty fixture-shaped responses using the local E2E session cookie. This fallback is read-only: writes that need persistence return `503 database_not_configured`. No `/api/e2e/*` route is added by any API handler; those hooks stay in `hostinger/bin/dev-router.php` and are excluded from the deploy bundle.

See also:

- `docs/HOSTINGER-LOCAL-DEV.md`
- `docs/HOSTINGER-API-PARITY.md`
- `docs/HOSTINGER-DEPLOY.md`
- `docs/HOSTINGER-DB-MIGRATION.md`
