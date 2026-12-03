# Hostinger local development

This workflow runs the native PHP front controller against a private portable MariaDB instance. It does not touch Cloudflare Workers, D1, Wrangler state, or any shared database service.

## Prerequisites

- Node.js 22.12 or newer and npm
- PHP 8.3 CLI (the examples below use `C:\tools\php83\php.exe`; otherwise use `php` on `PATH`)
- Portable MariaDB under the gitignored `hostinger/.local-db/` directory, or a private data directory from a local MariaDB installation

## First-time setup

```powershell
npm ci
npm run build
Copy-Item hostinger/config/config.example.php hostinger/config/config.local.php
```

Set values only in `hostinger/config/config.local.php` or as process environment variables. `config.local.php` is gitignored, is never uploaded, and must not contain values copied from a production environment. Variable names are listed in `hostinger/config/config.example.php` and `.env.example`; no secret values belong in either file or in terminal output.

For a private MariaDB instance, initialize its data directory under `hostinger/.local-db/`, start it on a loopback port, create a dedicated database and user, and set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` accordingly. Do not point local configuration at staging or production.

## PHP checks and schema

```powershell
& 'C:\tools\php83\php.exe' -l hostinger/api.php
Get-ChildItem hostinger -Recurse -Filter *.php | ForEach-Object {
  & 'C:\tools\php83\php.exe' -l $_.FullName
}
& 'C:\tools\php83\php.exe' hostinger/tests/run.php
& 'C:\tools\php83\php.exe' hostinger/bin/migrate.php --env=local --dry-run
& 'C:\tools\php83\php.exe' hostinger/bin/migrate.php --env=local
```

The migration runner records applied checksums in `schema_migrations` and refuses to replay or modify an applied baseline. Forward changes require a new numbered SQL file. See `docs/HOSTINGER-DB-MIGRATION.md` for the full schema contract.

Seed development data with local-only credentials supplied through environment variable names. Values are never printed or stored in SQL:

```powershell
$env:HOSTINGER_LOCAL_PASSWORD = '<local-only value>'
$env:HOSTINGER_LOCAL_PIN = '<local-only value>'
$env:HOSTINGER_LOCAL_CASHIER_PIN = '<local-only value>'
& 'C:\tools\php83\php.exe' hostinger/bin/seed.php --env=local
& 'C:\tools\php83\php.exe' hostinger/bin/verify-db.php
```

## Run the API and SPA

```powershell
& 'C:\tools\php83\php.exe' -S 127.0.0.1:8787 -t dist hostinger/bin/dev-router.php
& 'C:\tools\php83\php.exe' hostinger/bin/smoke.php --url http://127.0.0.1:8787
```

`dev-router.php` serves static files from `dist/`, forwards `/api/*` to `api.php`, and keeps extra E2E hooks local to the development process. The compiled Hostinger bundle never includes `dev-router.php`, fixtures, SQL, config files, or tests.

To exercise the fixture-only E2E path, start the router with `HOSTINGER_ENV=local` and `HOSTINGER_E2E_MODE=1`, and leave `DB_*` unset:

```powershell
$env:HOSTINGER_ENV = 'local'
$env:HOSTINGER_E2E_MODE = '1'
& 'C:\tools\php83\php.exe' -S 127.0.0.1:8788 -t dist hostinger/bin/dev-router.php
```

In that mode the dev router supplies session fixtures for `/api/auth/me` and static fixtures for plans, content, tenants, inventory, employees, and entitlements. The H6 tenant, support, and superadmin handlers only fall back to empty fixture-shaped GET responses when `Config::devAuthBypassEnabled()` is true and no DB is configured; their write endpoints return `503 database_not_configured` because there is no durable store. No `/api/e2e/*` route is registered by an API handler.

If `DB_*` is configured locally, handlers use real MySQL sessions and real rows even when E2E mode is enabled; the fixture fallback is never used.

## Optional npm scripts

| Command | Purpose |
| --- | --- |
| `npm run bundle:hostinger` | Build the uploadable `hostinger/build/public_html` tree |
| `npm run php:lint` | Lint every PHP file under `hostinger/` |
| `npm run php:test` | Run `hostinger/tests/run.php` |
| `npm run php:migrate:local` | Apply pending local MySQL migrations (`--env=local`) |

Do not run `npm run predeploy` or `npm run deploy` as a substitute for these Hostinger checks; those commands target the Cloudflare release path.
