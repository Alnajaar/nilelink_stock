# Hostinger MySQL baseline and migration

This document describes the native PHP/MySQL database layer under `hostinger/`. It is additive: the Cloudflare Functions, D1 migrations, Wrangler configuration, and release scripts remain unchanged.

## Scope

The consolidated baseline in `hostinger/sql/001_init_mysql.sql`, followed by `hostinger/sql/002_inventory_categories.sql`, reproduces the final post-`0032` contract shape as native MySQL 8 / InnoDB tables. It is intentionally not a literal replay of `migrations/0001`–`0032`.

Key conversions from the D1 history:

- `0032` compatibility views are collapsed into real `users`, `employees`, and `employee_invites` tables. `cashier` is a first-class role in the `role` CHECK constraints, with no generated `cashier_role` compatibility column.
- `0031` JSON sale documents are normalized into `pos_sale_items`, `pos_payments`, `pos_stock_movements`, `pos_sale_voids`, and `pos_audit_log` child tables. There are no `lines_json`, `payments_json`, `stock_movements_json`, or `audit_json` columns on `pos_sales`.
- SQLite partial unique indexes become MySQL generated columns:
  - `time_entries.open_shift_tenant_id` / `open_shift_employee_id`
  - `pos_register_sessions.open_session_tenant_id` / `open_session_register_id`
- SQLite `RAISE(ABORT, ...)` append-only guards become MySQL `BEFORE UPDATE` / `BEFORE DELETE` triggers using `SIGNAL SQLSTATE '45000'`.
- SQLite upserts become `ON DUPLICATE KEY UPDATE`.
- Idempotency keys are preserved:
  - `pos_sales(tenant_id, client_sale_id)`
  - `pos_sales(tenant_id, branch_id, device_id, device_sequence)`
  - `pos_cash_movements(tenant_id, client_movement_id)`
  - `pos_manager_overrides.nonce`
  - token and operation hashes for sessions, resets, invites, license codes, support tickets, and sync operations
- Persistent counters live in `rate_limits` and `cache_entries`; PHP process memory is not authoritative.
- The health probe uses `information_schema.TABLES` and requires `users`, `tenants`, `plans`, `time_entries`, `inventory_items`, `inventory_categories`, `pos_sales`, `pos_registers`, and `pos_register_sessions`.

Money is always `*_minor BIGINT`, quantities are `*_milli BIGINT`, and rates are `*_bps INT`. No currency field uses `FLOAT`, `DOUBLE`, `REAL`, or `DECIMAL`.

## Configuration

Copy `hostinger/config/config.example.php` to `hostinger/config/config.local.php` for local work, or supply the same names as process environment variables. The file is gitignored and is never included in the deploy bundle.

Database-related variable names:

- `HOSTINGER_ENV` — `local`, `staging`, or `production`
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`
- `EMPLOYEE_PIN_PEPPER` — required to generate PIN lookup hashes

`ALLOW_INSECURE_AUTH` and `HOSTINGER_E2E_MODE` are ignored outside `local`.

Do not put real secrets in `config.example.php`, the repository, or chat output.

## Migration runner

`hostinger/bin/migrate.php` maintains `schema_migrations` with `version`, `checksum`, and `applied_at`.

- Filenames must match `NNN_name.sql`; the baseline is `001_init_mysql.sql` and the additive category migration is `002_inventory_categories.sql`.
- Applied checksums are compared with `hash_file('sha256', ...)`. A changed applied file is refused with a forward-only error.
- `--dry-run` reports pending migrations without creating or modifying tables.
- `--env=local` selects the local environment even when another environment is configured.
- Applied migrations are never rerun or edited in place. Create a new numbered migration for forward changes on Hostinger.

Commands (local PHP path shown explicitly):

```powershell
& 'C:\tools\php83\php.exe' hostinger/bin/migrate.php --env=local --dry-run
& 'C:\tools\php83\php.exe' hostinger/bin/migrate.php --env=local
```

## Development seed

`hostinger/sql/seed_dev.sql` seeds three tenants only:

- `dev-cafe` — `coffee_shop`
- `dev-restaurant` — `restaurant`
- `dev-market` — `supermarket`, including a second branch and a sample cashier

No production data is used. No plaintext password, PIN, or pepper is stored in SQL. `hostinger/bin/seed.php` reads local candidates from `HOSTINGER_LOCAL_PASSWORD`, `HOSTINGER_LOCAL_PIN`, and `HOSTINGER_LOCAL_CASHIER_PIN` (or from the names passed with `--password-env`, `--pin-env`, and `--cashier-pin-env`), generates random 16-byte base64url salts, derives PBKDF2-HMAC-SHA256 hashes with 100,000 iterations, and derives PIN lookup hashes with HMAC-SHA256 of `tenantId:pin` using `EMPLOYEE_PIN_PEPPER`. Generated values are never printed.

```powershell
$env:HOSTINGER_LOCAL_PASSWORD = '<local-only value>'
$env:HOSTINGER_LOCAL_PIN = '<local-only value>'
$env:HOSTINGER_LOCAL_CASHIER_PIN = '<local-only value>'
& 'C:\tools\php83\php.exe' hostinger/bin/seed.php --env=local
```

The seed is idempotent: rows are upserted with `ON DUPLICATE KEY UPDATE`.

## Local MariaDB

The project uses portable MariaDB under the ignored `hostinger/.local-db/` directory. A system installation at `C:\Program Files\MariaDB 13.0` is also usable; initialize a private data directory rather than touching any shared service.

After migration and seed, verify the database invariants:

```powershell
& 'C:\tools\php83\php.exe' hostinger/bin/verify-db.php
```

The verification is local-only, runs inside a rolled-back transaction, and checks:

- health reports `databaseReady`
- no money, quantity, or rate column has a float type
- all four generated open-state columns exist
- duplicate `client_sale_id` is rejected
- replayed device sequence is rejected
- `pos_sales` append-only updates raise SQLSTATE `45000`
- a second open session for the same register is rejected
- `rate_limits` and `cache_entries` are writable

## Health and smoke

`GET /api/health` is handled in `hostinger/src/Http/Router.php` by `NileLink\Db\Health::snapshot()`. It returns the Cloudflare field names and uses HTTP 200 only when the whole deployment is ready; a missing or unready database returns HTTP 503 with `status: degraded` and `databaseReady: false`.

After starting the local PHP dev router, run:

```powershell
& 'C:\tools\php83\php.exe' -S 127.0.0.1:8787 -t dist hostinger/bin/dev-router.php
& 'C:\tools\php83\php.exe' hostinger/bin/smoke.php --url http://127.0.0.1:8787
```

PHP-only H1 checks:

```powershell
Get-ChildItem hostinger -Recurse -Filter *.php | ForEach-Object {
  & 'C:\tools\php83\php.exe' -l $_.FullName
}
& 'C:\tools\php83\php.exe' hostinger/tests/run.php
```

## Deploy bundle

`node scripts/build-hostinger-bundle.mjs` produces `hostinger/build/public_html` containing only built `dist/` files, `.htaccess`, and a compiled `api.php`. SQL, migration binaries, seed data, tests, fixtures, configuration files, and local DB state are excluded. On Hostinger, provide required variable names through the hosting control panel environment-variable section. Do not upload `config.local.php`, `.env`, or any secret-bearing file into `public_html`.
