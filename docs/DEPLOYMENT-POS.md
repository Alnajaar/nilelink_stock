# POS deployment checklist (Cloudflare Pages + D1)

## Release mode and one-command deployment

This project uses Cloudflare Pages **Direct Upload**. A GitHub push does not
deploy it. Uploading or dragging only `dist/` in the dashboard is not a complete
deployment: Pages Functions are in the repository-root `functions/` directory,
not inside `dist/`. Deploy from the project root so Wrangler packages the
functions together with the static output.

The reviewed release path is the manual `Deploy to Cloudflare Pages` workflow in
`.github/workflows/deploy.yml`. Dispatch it with branch `preview` or `main`.
Configure the matching GitHub environment (`preview` or `production`) with
required reviewers plus the Cloudflare account/API-token secrets. The workflow
runs `predeploy` without secrets, then deploys with `--commit-hash` recorded.
A GitHub push never triggers it.

The local equivalent is:

```powershell
npm run deploy -- --confirm main
```

The explicit `--confirm <branch>` argument is required. The script prints the
equivalent Wrangler command, refuses a dirty checkout, records `git rev-parse
HEAD`, and npm runs `predeploy` as a lifecycle hook in the same command
invocation. It starts Wrangler only if every local gate passes. It will not
deploy without the confirmation argument. Run it from the intended clean release
checkout and confirm the branch and Pages project before proceeding.

The pre-deploy gate fails if any required command cannot start or exits
nonzero: full dependency audit, TypeScript, ESLint, unit/API tests, i18n
coverage and source-key scan, migrations, real-workerd HTTP, POS till/inventory/
dashboard performance harnesses, the full Playwright suite, release build, local
Pages/D1 route verification, or dist security scan. `npm run release:build` verifies the generated manifests,
hashed assets, `_headers`, `_routes.json`, `dist/sw.js`, registration of
`/sw.js`, and root `functions/` source. The route configuration includes
`/api/*` for Functions while allowing static SPA fallback elsewhere.

After deployment, the same safe GET route checks can be run read-only against
the live URL:

```powershell
npm run release:verify-url -- https://your-live-pages-domain.example
```

This checks the routes in the `release-routes` manifest in
`docs/RELEASE-AUDIT.md`. It does not submit forms or write application data.
Expected API outcomes are `200` for public health/content/config routes and
`401` for unauthenticated protected routes; API responses must be JSON and
must never fall back to the HTML app shell. SPA paths must return the app shell.

## Migrations (order matters)

Apply migrations in filename order, `0001_core.sql` through
`0030_landing_default_copy_sync.sql`. The full ordered list is:

```text
0001_core.sql
0002_public_site_controls.sql
0003_editable_landing_details.sql
0004_editable_public_page_labels.sql
0005_time_entry_compensation_snapshot.sql
0006_email_verification.sql
0007_rebrand_nilelink_stock.sql
0008_plan_presentation_fields.sql
0009_tenant_welcome.sql
0010_shift_overtime.sql
0011_entitlements_trial_invites.sql
0012_employee_email_verification.sql
0013_user_preferences.sql
0014_billing_support.sql
0015_pos_ledger.sql
0016_pos_cash_change.sql
0017_pos_discount_limit.sql
0018_pos_tax_on_discounted_base.sql
0019_pos_refund_tax.sql
0020_pos_settings_admin.sql
0021_shift_geofence.sql
0022_tenant_business_type.sql
0023_preview_schema_reconciliation.sql
0024_password_reset.sql
0025_google_oauth.sql
0026_pos_dashboard_indices.sql
0027_pos_sales_history.sql
0028_workforce_hours.sql
0029_inventory_scale.sql
0030_landing_default_copy_sync.sql
```

The release-route manifest in `docs/RELEASE-AUDIT.md` must match this list;
`npm test` and `npm run release:verify-local` both fail on drift.

To inspect applied migration state on remote D1, this is a read-only command;
do not confuse it with `migrations apply`:

```powershell
npx wrangler d1 migrations list nilelink-stock-production --remote
```

No remote migration command is part of `predeploy`. The deploy workflow applies
remote migrations only when its `apply_migrations` input is explicitly selected
in an approved dispatch; otherwise apply them only in a separately approved
release step, after a verified backup and restore plan.

| # | File | Adds |
|---|------|------|
| 0015 | `pos_ledger.sql` | branches, settings, registers, sessions, PIN sessions, overrides, sales, sale items, payments, refunds, refund items, stock movements, audit log, append-only triggers |
| 0016 | `pos_cash_change.sql` | cash change on payments |
| 0017 | `pos_discount_limit.sql` | `pos_settings.max_discount_bps` |
| 0018 | `pos_tax_on_discounted_base.sql` | `pos_settings.tax_on_discounted_base` |
| 0019 | `pos_refund_tax.sql` | `pos_refunds.tax_minor`, `pos_refund_items.tax_minor` + backfill (drops and restores the append-only trigger while it backfills) |
| 0020 | `pos_settings_admin.sql` | `pos_settings.receipt_paper`, `receipt_footer`, `tax_number` |
| 0021 | `shift_geofence.sql` | tenant location/radius settings and clock-in coordinates/distance |
| 0022 | `tenant_business_type.sql` | `tenants.business_type` with cafe/restaurant/supermarket values |
| 0023 | `preview_schema_reconciliation.sql` | forward-only reconciliation of billing/licensing tables for preview parity |
| 0024 | `password_reset.sql` | hashed, expiring password-reset tokens |
| 0025 | `google_oauth.sql` | `users.google_id` and its partial unique index |
| 0026 | `pos_dashboard_indices.sql` | dashboard and sale-item lookup indices |
| 0027 | `pos_sales_history.sql` | customer/barcode sale-history columns and lookup indices |
| 0028 | `workforce_hours.sql` | schedules, shifts, time reviews, swaps and hour-summary columns |
| 0029 | `inventory_scale.sql` | inventory catalog search/product-code read model and sync triggers |
| 0030 | `landing_default_copy_sync.sql` | one-time sync of known legacy landing defaults in draft and published content |

Local rehearsal (safe, uses `.wrangler/state`):

```bash
npx wrangler d1 migrations apply nilelink-stock-production --local
```

### Migration idempotency check (CI)

```bash
npm run check:migrations     # also part of `npm test`
```

It builds a database, puts a real sale (and therefore payments, stock
movements and audit rows) in it through the real endpoints, then applies every
migration file a second time. The check fails when a re-application hits a
constraint caused by the data that is already there — exactly the 0019 failure
described below — or when any row is lost, rewritten or duplicated. "already
exists" / "duplicate column" are the only accepted second-run errors, and the
append-only guards must still be armed afterwards.

### Runtime compatibility date

`wrangler.toml` pins `compatibility_date = "2026-06-02"`.

- Cloudflare Pages runs the same workerd generation that the bundled `wrangler`
  downloads, so the local date cap is the production cap: a date newer than the
  runtime rejects makes the deploy fail with *"This Worker requires compatibility
  date …, but the newest date supported by this server binary is …"*.
- The pin does not change any behaviour this app relies on. It only withholds
  flags introduced after 2026-06-02; `RETURNING`, `json_set`, partial indexes,
  `RAISE(ABORT)` triggers and WebCrypto all behave identically on it.
- To bump: upgrade `wrangler` (a pinned devDependency), run
  `npx wrangler --version`, start `npm run test:http:workerd` once — the newest
  date the runtime accepts is printed if the pin is too new — then set
  `compatibility_date` to that date, and re-run `npm test`,
  `npm run test:http:workerd` and the smoke test. Update the comment above the
  line in the same commit.

## Runtime bindings and environment variable names

Configure these names in the Pages environment. **This document intentionally
contains names only, never values.**

| Name | Type / purpose |
|------|---------|
| `DB` | D1 binding in `wrangler.toml` |
| `APP_BASE_URL` | Optional canonical URL for generated links |
| `BOOTSTRAP_ADMIN_EMAIL` | Bootstrap platform administrator identity |
| `BOOTSTRAP_ADMIN_TOKEN` | One-time bootstrap token |
| `BOOTSTRAP_ADMIN_TOTP_SECRET` | Required TOTP secret for Super Admin setup, login and password change |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Email Sending account |
| `EMAIL_API_TOKEN` | Cloudflare Email Sending API token |
| `EMPLOYEE_PIN_PEPPER` | HMAC lookup pepper for employee PINs (32+ characters) |
| `LICENSE_SIGNING_SECRET` | Server-side license-code signing key (32+ characters) |
| `MAIL_FROM` | Transactional email sender |
| `POS_SESSION_SECRET` | HMAC key for POS session/manager override tokens (32+ characters) |
| `RESEND_API_KEY` | Optional Resend provider API key |
| `SESSION_TTL_HOURS` | Optional session lifetime configuration |
| `SUPER_ADMIN_PIN` | Platform administrator PIN (6–8 digits, same format as login) |
| `SUPPORT_EMAIL` | Optional support address |
| `TURNSTILE_SECRET_KEY` | Turnstile verification secret |
| `TURNSTILE_SITE_KEY` | Public Turnstile widget key |

`RESEND_API_KEY` is preferred when present; otherwise the Cloudflare email
provider needs `EMAIL_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Both require
`MAIL_FROM`. Do not put secret values in Vite variables, source control, logs,
or chat.

Rotating `EMPLOYEE_PIN_PEPPER` invalidates every PIN lookup hash — re-seed PINs
in the same release.

## Functions build

`functions/api/[[route]].ts` exports `onRequest` and dispatches `/api/pos/*`
through `handlePosRequest` in every build; it is not E2E-only. Confirmed on the
real runtime:

```
GET /api/pos/catalog  -> 401 {"error":"pos_session_required"}
GET /api/pos/nope     -> 404
GET /api/inventory    -> 401
```

## Real-runtime HTTP suite

```bash
npm run test:http:workerd
```

One command, no mocks: it wipes `.wrangler/workerd-http`, applies every
migration with `wrangler d1 migrations apply --local`, seeds the demo tenant
into the miniflare SQLite file, builds the app, boots `wrangler pages dev` on
port 8788 and runs the shared POS scenario against it. The same scenario runs
on node:sqlite in `npm test`, so a green shim run and a red workerd run point
at a runtime difference rather than at the tests.

Database assertions inside the workerd run go through
`wrangler d1 execute --local --json` against the same persist directory, so
what is asserted is the real D1 file, not an in-memory copy. The run takes
roughly 20 s.

Extras the runner expects: `wrangler` is a pinned devDependency
(`node_modules/wrangler`), and every child process is started as
`node <entry>.js` with an argument array because this workspace path contains a
space that `cmd /c` quoting used to mangle.

## Post-deploy POS smoke test

```bash
POS_TENANT_ID=<tenant> POS_BRANCH_ID=<branch> POS_PIN=<cashier pin> \
POS_MANAGER_PIN=<manager pin> node scripts/smoke-pos.mjs
```

It logs in, opens a register if none is open, sells the first priced catalog
item for cash, refunds it (minting a manager override when the refund limit
requires one), then closes the register. Non-zero exit on the first failure.

For a local rehearsal, seed a disposable tenant/PIN first:

```bash
node --import tsx scripts/seed-local-pos.mjs
npx wrangler d1 execute nilelink-stock-production --local --file scripts/.d1-pos-smoke-seed.sql
POS_BASE_URL=http://127.0.0.1:8788 POS_TENANT_ID=d1-check POS_BRANCH_ID=d1-check \
  POS_PIN=123456 POS_MANAGER_PIN=123456 node scripts/smoke-pos.mjs
```

## POS endpoints added for the owner screen and the cash drawer

| Method | Path | Who | Purpose |
|--------|------|-----|---------|
| `GET` | `/api/pos/settings` | any PIN session | limits, tax mode, stock policy, receipt paper/footer/tax number, `lastChange` from the audit log |
| `PUT` | `/api/pos/settings` | owner/admin PIN session only | validated field by field, audited with before/after |
| `GET` | `/api/pos/register-sessions/:id/summary` | manager and owner (`pos.cash.manage`) | float, cash sales, cash refunds, pay in/out, expected cash, last 50 movements |
| `POST` | `/api/pos/cash-movements` | manager and owner | pay in / pay out, idempotent by `movementId`, reason required |
| `POST` | `/api/pos/register-sessions/:id/close` | manager and owner | counted cash, blind count, Z-report with the cash reconciliation |

A cashier PIN session gets `403` from every write above and from the summary;
the browser test asserts the cashier never even renders those controls.

## Rollback

1. Re-deploy the previous Pages build (functions and assets ship together).
2. Restore the D1 export taken before the release:
   `npx wrangler d1 export nilelink-stock-production --remote --output backup.sql`.
3. Migrations 0017–0019 are additive (columns with defaults); leaving them in
   place is safe for older code. To undo manually, drop the added columns —
   SQLite requires a table rebuild, so prefer restoring the export.
4. Append-only triggers must never be dropped while the app is live: they are
   the only guard against editing posted sales.

## What D1 differs on (observed)

- `compatibility_date` must be supported by the bundled workerd.
- `wrangler pages dev --d1=...` creates its own local database; use the binding
  from `wrangler.toml` so `d1 execute --local` and the dev server share data.
- `RETURNING`, `json_set`, partial indexes and `RAISE(ABORT)` triggers all
  behave as in the node shim; the append-only triggers reject `UPDATE` and
  `DELETE` on `pos_sales` with `pos_sales_are_append_only`.
