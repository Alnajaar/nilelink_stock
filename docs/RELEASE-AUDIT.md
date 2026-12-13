# POS release audit

## Executive summary

**Release is not verified against Cloudflare.** Repository evidence confirms that
NileLink Stock is a Cloudflare Pages **Direct Upload** project. GitHub pushes
still do not deploy it. A manual, environment-approved deploy workflow now
exists, and `npm run predeploy` fails closed, but neither has been executed
against Cloudflare in this work. A push-only release still would not update the
live site; the exact cause of any past deployment failure cannot be established
without the Pages deployment history.

The registration/MFA hardening items from this audit have since been closed in
source: owner verification and Turnstile now fail closed outside a local-only
`ALLOW_INSECURE_AUTH=1` process, Super Admin sign-in/setup/password change verify
a TOTP code, the PIN format gate is consistent at 6–8 digits, POS honours
per-employee PIN lockout, and `/api/health` reports mail, CAPTCHA, MFA and
licensing readiness. Deployment provenance and remote state remain unverified.
No Cloudflare account, live deployment, production database, or remote migration
state was queried for this audit.

`0034_supermarket_management.sql` adds durable tenant-scoped tables and APIs for
customers and loyalty, promotions and coupons, expenses, suppliers, purchase
orders and receipts/payments, branches and transfer records, and report
snapshots. Owner/manager management screens are wired in the React shell. The
current implementation is local-build verified; signed owner-session acceptance,
real customer/payment history integration and production D1 migration acceptance
remain explicit release gates.

`0035_pos_receipt_identity.sql` adds owner-configurable merchant identity and
logo fields for customer receipts. QR receipt links serve a limited, read-only
receipt view containing item lines and totals.

`0036_pos_auto_print_receipt.sql` adds an owner-configurable POS preference to
open the browser/system print dialog for newly completed online sales.

The POS work is present in the `pos-supermarket-snapshot` branch. The earlier
Phase 0 checks were narrower (63 tests, 64 POS browser tests) and left
development-dependency advisories; those numbers are historical, not the current
gate result. The current local gate set passed: `npm ci`; full dependency audit
with zero advisories; TypeScript; ESLint; 92 unit/API tests with 91 passing and
one workerd-only test skipped; 3722/3722 English/Arabic keys with 2311 used
source keys and none unanswered; migration idempotency and manifest drift;
real-workerd HTTP; all three performance harnesses; release build; local
Pages/D1 route verification; dist security scan; and the full 214-test
Playwright suite with zero failures. `npm run predeploy` was then run
end-to-end and passed all 15 gates. EN/AR 360px/1280px screenshots and
cafe/restaurant regression cases were regenerated in `test-results`. No
Cloudflare account or remote database was contacted.

## Scope and evidence limits

This is a repository and local-build audit, not a live-system assessment.
Findings below are based on the source, configuration, documentation and a fresh
`release:build` output. Actual Pages production/preview branch settings, direct
upload history, environment secrets, custom-domain DNS, remote D1 migration
state, backups, and monitoring are unknown.

No secret values are included in this document. The runtime binding and
environment-variable **names** are listed for configuration inventory only.

## Deployment and build manifest

| Area | Repository evidence | Release implication |
|---|---|---|
| Pages project | `wrangler.toml`: project `nilelink-stock`, output `./dist`, compatibility date `2026-06-02` | Pages output is built by Vite; Cloudflare project configuration still needs live verification. |
| D1 bindings | Root binding `DB` names `nilelink-stock-production`; `env.preview` names `nilelink-stock-staging` | Binding names are repository evidence only; no remote connection was made. |
| Deployment mode | `README.md` says the project is Direct Upload and GitHub pushes do not deploy; deployment is through the manual workflow or `npm run deploy -- --confirm <branch>` | A Git push alone cannot be treated as a release. The deploy script now refuses a dirty checkout and passes `--commit-hash` so the uploaded build is tied to an exact commit. |
| Production branch | README says `main` must be configured as the Pages production branch | The actual Pages branch setting was not inspected. This checkout is `pos-supermarket-snapshot`, not `main`. |
| CI | `.github/workflows/ci.yml` runs install, full dependency audit, TypeScript, ESLint, API/security tests, i18n coverage and source-key scan, migration checks, real-workerd HTTP, performance harnesses, release build, local Pages/D1 route verification, dist scan, and the full Playwright suite on push/PR | CI verifies code but does not deploy. Cloudflare state and authenticated release acceptance remain external gates. |
| Release gate | `package.json` defines `predeploy` and `deploy`; `.github/workflows/deploy.yml` is manual, branch-restricted, environment-approved and requires a clean checkout with a recorded commit hash | A release is explicit. The predeploy gate reruns the mandatory local checks and the deploy workflow records the deployed commit; it has not been run against Cloudflare here. |
| SPA/functions routing | `functions/api/[[route]].ts` is the catch-all Pages API function. The G4 release process adds `public/_routes.json` to invoke Functions for `/api/*` only while static navigation uses the SPA fallback. | `release:build` verifies the generated route configuration and root `functions/` source. |

### Fresh release-build `dist` file inventory

A fresh `npm run release:build` produced 21 files. Hashed asset names change with
the source; the checked set is:

```text
dist/_headers
dist/_routes.json
dist/apple-touch-icon.png
dist/favicon.ico
dist/icon.svg
dist/index.html
dist/item-images/citrus.svg
dist/manifest.ar.json
dist/manifest.json
dist/manifest.webmanifest
dist/pwa-192x192.png
dist/pwa-512x512.png
dist/pwa-maskable-512x512.png
dist/registerSW.js
dist/sw.js
dist/assets/html2canvas-RNS1Rx5I.js
dist/assets/index-B7ghB-Yw.css
dist/assets/index-CzmG-sBQ.js
dist/assets/index.es-BHa6RWdC.js
dist/assets/purify.es-BZxk_wWO.js
dist/assets/rolldown-runtime-hePW80VL.js
```

`public/_headers` is copied into the output. The Pages function source lives
outside `dist`; Pages must package the repository's `functions` directory with
the Pages output when using the documented deployment flow.

## API route manifest

`functions/api/[[route]].ts` dispatches authentication and POS handlers before
applying `shared/permissions.ts` route rules. Those two route families therefore
depend on their own session, role, branch and tenant checks. Listed routes use
the shared permission gate, with handler-level checks and scoping where
implemented. Dynamic `:id` and `:token` segments below are placeholders.

| Family | Methods and paths | Access notes |
|---|---|---|
| Health and public content | `GET /api/health`, `GET /api/plans`, `GET /api/content`, `GET /api/tenant/lookup` | Public. Health checks selected tables plus auth, mail, Turnstile, MFA, POS and license-signing readiness; only `ALLOW_INSECURE_AUTH=1` local processes may bypass the production secrets. |
| Authentication | `GET /api/auth/config`, `GET /api/auth/me`, `GET /api/auth/verify-email`; `POST /api/auth/login`, `/pin`, `/register`, `/setup`, `/verify-email`, `/resend-verification`, `/change-password`, `/logout` | Login, registration and verification flows have handler checks. Email resend and password change require an authenticated user; setup is one-time and bootstrap-gated. |
| Invitations | `/api/invite/:token` for token lookup/setup and `/api/invite/:token/login` | Token-based employee invite flow; verify expiry and one-time handling in preview. |
| Tenant billing | `GET /api/tenant/entitlements`, `GET /api/tenant/billing`, `POST /api/tenant/activate-code`, `POST /api/tenant/renewal-request` | Owner-level plan permission; activation is tenant-bound. |
| Support | `POST /api/support/tickets`, `GET /api/support/tickets`, `POST /api/support/tickets/:id/replies` | Tenant support access is permission-gated and tenant-scoped. |
| Tenant/content administration | `GET /api/tenants`, `PUT /api/tenants/:id`, `GET/PUT /api/inventory`, `POST /api/sync`, `GET /api/content/draft`, `PUT /api/content`, `POST /api/plans`, `PUT /api/plans/:id` | Shared role rules plus handler checks; platform content/plan writes require platform administration. |
| Supermarket inventory scale | `GET/POST /api/inventory/categories`, `DELETE /api/inventory/categories/:id`, `/api/inventory/catalog/*` | Tenant-scoped; category changes require catalog permission, safe image validation and writable subscription status. POS catalog tiles receive the saved category colors and images. |
| Super Admin | `GET /api/superadmin/audit`, `/analytics`, `/license-codes`, `/renewal-requests`, `/support-tickets`; `POST /api/superadmin/license-codes`, `/license-codes/:id/revoke`, `/renewal-requests/:id/resolve`, `/support-tickets/:id/reply`, `/support-tickets/:id/status` | Platform-admin-only. Some sensitive reads and support reply/status writes do not create audit records. |
| Workforce | `/api/workforce/my-time`, `/clock`, `/overtime/request`, `/overtime/review`, `/time-entries`, `/time-entries/:id`, `/timesheets/approve`, `/payroll/export`, `/employees`, `/employees/:id`, `/employees/:id/pin`, `/employees/:id/verification`, `/invites`, `/invites/:id`, `/invites/:id/revoke`, `/invites/:id/regenerate`, `/verify-email` | Permission matrix distinguishes own time, team/employee management, approvals, export and owner-only payroll. Employee verification exposes limited data to owner/manager. |
| POS | `POST /api/pos/pin-session`; `GET /api/pos/catalog`, `/settings`, `/registers`, `/register-sessions/:id/summary`, `/receipt/:saleId`; `PUT /api/pos/settings`; `POST /api/pos/registers`, `/registers/:id/open`, `/sales`, `/refunds`, `/manager-override`, `/cash-movements`, `/register-sessions/:id/close` | POS writes and private reads require a signed POS bearer token, active employee, tenant/branch validation, per-operation role checks and an open register where required. `GET /receipt/:saleId` is a public, read-only capability URL intended for customer QR scans; it returns receipt lines and merchant details, not cashier or customer identifiers. |

`POST /api/tenants/register` returns a retired-route response; new registration
uses `/api/auth/register`. The local Express E2E routes require `E2E_MODE=1`.
No `/api/e2e/` marker was found in the fresh release build, and no exact known
development PIN literal was found in the built JavaScript. The source demo PIN
values are guarded by `import.meta.env.DEV`. The demo-code phrase found in the
bundle is UI placeholder copy, not a credential. `release:scan-dist` now repeats
this check against every fresh release artifact in CI and predeploy.

The following safe, read-only smoke routes are the executable release route
manifest. Both `release:verify-local` and `release:verify-url` use this list.
The verification-link endpoint is intentionally omitted: it returns a
purpose-built HTML confirmation page and requires a real verification token,
not the SPA shell.

```release-routes
{
  "migrations": [
    "0001_core.sql",
    "0002_public_site_controls.sql",
    "0003_editable_landing_details.sql",
    "0004_editable_public_page_labels.sql",
    "0005_time_entry_compensation_snapshot.sql",
    "0006_email_verification.sql",
    "0007_rebrand_nilelink_stock.sql",
    "0008_plan_presentation_fields.sql",
    "0009_tenant_welcome.sql",
    "0010_shift_overtime.sql",
    "0011_entitlements_trial_invites.sql",
    "0012_employee_email_verification.sql",
    "0013_user_preferences.sql",
    "0014_billing_support.sql",
    "0015_pos_ledger.sql",
    "0016_pos_cash_change.sql",
    "0017_pos_discount_limit.sql",
    "0018_pos_tax_on_discounted_base.sql",
    "0019_pos_refund_tax.sql",
    "0020_pos_settings_admin.sql",
    "0021_shift_geofence.sql",
    "0022_tenant_business_type.sql",
    "0023_preview_schema_reconciliation.sql",
    "0024_password_reset.sql",
    "0025_google_oauth.sql",
    "0026_pos_dashboard_indices.sql",
    "0027_pos_sales_history.sql",
    "0028_workforce_hours.sql",
    "0029_inventory_scale.sql",
    "0030_landing_default_copy_sync.sql",
    "0031_free_capacity_write_reduction.sql",
    "0032_cashier_role.sql",
    "0033_inventory_categories.sql",
    "0034_supermarket_management.sql",
    "0035_pos_receipt_identity.sql",
    "0036_pos_auto_print_receipt.sql",
    "0037_atomic_stock_guard.sql",
    "0038_normalize_legacy_tenant_currency.sql"
  ],
  "spa": [
    { "path": "/", "status": 200 },
    { "path": "/?receipt=00000000-0000-4000-8000-000000000000", "status": 200 },
    { "path": "/?view=pos", "status": 200 },
    { "path": "/?view=stock", "status": 200 },
    { "path": "/?view=overview", "status": 200 },
    { "path": "/?view=workforce", "status": 200 },
    { "path": "/?mode=superadmin", "status": 200 }
  ],
  "api": [
    { "method": "GET", "path": "/api/health", "status": 200 },
    { "method": "GET", "path": "/api/plans", "status": 200 },
    { "method": "GET", "path": "/api/content", "status": 200 },
    { "method": "GET", "path": "/api/auth/config", "status": 200 },
    { "method": "GET", "path": "/api/auth/me", "status": 401 },
    { "method": "GET", "path": "/api/tenant/entitlements?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/tenant/billing?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/support/tickets", "status": 401 },
    { "method": "GET", "path": "/api/tenants", "status": 401 },
    { "method": "GET", "path": "/api/inventory?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/inventory/categories?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/workforce/my-time", "status": 401 },
    { "method": "GET", "path": "/api/workforce/employees?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/workforce/time-entries?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/workforce/payroll/export?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/workforce/invites?tenantId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/superadmin/audit", "status": 401 },
    { "method": "GET", "path": "/api/superadmin/analytics", "status": 401 },
    { "method": "GET", "path": "/api/superadmin/license-codes", "status": 401 },
    { "method": "GET", "path": "/api/superadmin/renewal-requests", "status": 401 },
    { "method": "GET", "path": "/api/superadmin/support-tickets", "status": 401 },
    { "method": "GET", "path": "/api/pos/catalog?tenantId=release-probe&branchId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/pos/settings?tenantId=release-probe&branchId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/pos/registers?tenantId=release-probe&branchId=release-probe", "status": 401 },
    { "method": "GET", "path": "/api/pos/register-sessions/release-probe/summary?tenantId=release-probe&branchId=release-probe", "status": 401 }
  ]
}
```

## Role and page manifest

Backend roles are `platform_admin`, `owner`/legacy `admin`, `manager`,
`teamlead`, `cashier`, and `staff`. `cashier` is the dedicated till role;
legacy `staff` remains available for store employees. `platform_admin` receives every permission;
the tenant permission matrix is in `shared/permissions.ts`. In broad terms:

| Role | Main capabilities |
|---|---|
| Platform admin | SaaS-wide administration, content/plans, tenant support and licensing. |
| Owner / legacy admin | Tenant and team administration, plan/billing, payroll and owner POS actions. |
| Manager | Stock administration, team verification/view, workforce review/export and manager POS actions. |
| Team lead | Team-level stock-in/waste and workforce self-service; POS sales but not manager overrides. |
| Cashier | POS sale, own receipt/sales history, stock view/take/count and own workforce actions; no refunds, drawer control, overrides, reports or staff management. |
| Staff | Stock take/view, own workforce actions, support contact and POS sale; no Plan/Billing UI or API permission. |

`cashier` is offered in the team and invite role selectors only for supermarket
tenants; cafe/restaurant selectors keep their original role choices.

The supermarket view allow-list in `src/businessTypes.ts` contains POS,
overview, stock, stock-in, count, waste, history, suppliers, team, workforce,
plan, support, manage and prediction. It does not expose a dedicated Reports
screen. Business-type modules and supermarket onboarding zones are separate
from coffee-shop/restaurant modules, and demo PIN helpers are development-only.
However, legacy coffee/cafe terminology and demo-oriented public copy remain in
shared surfaces; this is not a complete wording audit for every public or
onboarding screen.

## Database and runtime configuration

The repository has 33 ordered migrations, `0001_core.sql` through
`0033_inventory_categories.sql`. The release-route manifest, the migration
directory and a unit test now all use the same list; `release:verify-local`
requires Wrangler to apply every listed migration instead of a hard-coded count.
Migrations `0015`–`0020` add the POS ledger, cash-change support, discount limit,
discounted-base tax behavior, refund tax and POS settings administration;
`0021`–`0030` add shift geofence, tenant business type, preview schema
reconciliation, password reset, Google OAuth, POS dashboard indices, sales
history, workforce hours, inventory scale and landing default-copy sync. `0031`
drops redundant write-path indexes and the 0029 sync triggers, and stores new
sale documents as JSON on the sale row so Free-plan checkout stays inside the
daily D1 row budget. Local
migration idempotency is part of `npm test`. No claim is made about which
migrations have been applied remotely.

A real workerd + D1 run of 2,000 sales measured 32,006 rows written and 57,992
rows read (`meta.rows_written` / `meta.rows_read`), i.e. 16 writes and 29 reads
per sale at steady state. The same run measured 0 writes for valid email, legacy
PIN and POS PIN sign-ins; 12 cold / 8 warm catalog reads; and 7 cashier / 62
manager dashboard reads per request after replacing ledger scans with bounded
summary tables. The steady-state sales budget supports 4,999 sales/day; the
conservative first-write-of-every-summary-key ceiling is 3,636 sales/day, and
the supported operating target is 2,000 sales/day. There is no in-app enforced
quota: once a Cloudflare Free daily limit is hit, Cloudflare rejects requests;
uncommitted sales remain in the client outbox, and committed sale/summary rows
are atomic. Refund writes are separate and were not part of this load shape.

Runtime binding and environment-variable names used by Pages Functions:

```text
DB
APP_BASE_URL
BOOTSTRAP_ADMIN_EMAIL
BOOTSTRAP_ADMIN_TOKEN
EMPLOYEE_PIN_PEPPER
LICENSE_SIGNING_SECRET
MAIL_FROM
POS_SESSION_SECRET
RESEND_API_KEY
SESSION_TTL_HOURS
SUPER_ADMIN_PIN
SUPPORT_EMAIL
TURNSTILE_SECRET_KEY
TURNSTILE_SITE_KEY
```

`BOOTSTRAP_ADMIN_TOTP_SECRET` is now consumed by Super Admin setup, login and
password change. Do not put secret values in source, build-time Vite variables,
logs, or this report.

The health endpoint's `ready` result now requires the D1 binding, selected
tables, bootstrap email/token, a 6–8 digit Super Admin PIN, employee PIN pepper,
POS session secret, mail provider/from address, Turnstile secret and site key,
TOTP secret and license signing key. A local-only `ALLOW_INSECURE_AUTH=1`
binding is the sole exception, used by the dev server and E2E backend; it must
never be set in preview or production. A production `ready` response is now
evidence that registration, verification email, CAPTCHA, billing codes and
Super Admin login are configured and usable.

## Authentication, authorization and security observations

### Blockers / high priority before a release

1. ~~**Registration verification fails open when email delivery fails.**~~
   **Resolved.** Registration now sends the verification email before writing
   any tenant/user rows. Provider rejection returns 502 and activates nothing;
   a missing mail provider returns 503. Only a local `ALLOW_INSECURE_AUTH=1`
   process may register without email verification. Resend-verification follows
   the same rule.
2. ~~**Registration CAPTCHA is optional by configuration.**~~ **Resolved.**
   `verifyCaptcha` now returns 503 when `TURNSTILE_SECRET_KEY` is absent unless
   the local dev flag is set, and the health endpoint includes Turnstile
   readiness.
3. ~~**The documented Super Admin TOTP/MFA is not wired.**~~ **Resolved.**
   Super Admin setup, login and password change now require a valid TOTP code
   from `BOOTSTRAP_ADMIN_TOTP_SECRET` in addition to password and PIN. The UI
   collects the authenticator code in EN and AR; local dev/E2E may bypass it
   explicitly.
4. ~~**Deployment provenance is not automatic or externally verified.**~~
   **Resolved in source.** Direct Upload still means GitHub pushes do not deploy,
   but the manual deploy workflow and `predeploy` gate now exist. The deploy
   script rejects a dirty checkout and records the exact commit hash in the Pages
   upload. The actual Pages production branch and deployment record still need
   external confirmation before release.
5. ~~**Current dependency-audit gate needs resolution.**~~ **Resolved in source.**
   The lockfile now upgrades Wrangler and scopes a `workbox-build` glob override
   so the full `npm audit --audit-level=high` gate reports zero advisories. The
   production-only audit also reports zero. CI and `predeploy` both run the full
   audit; no `--force` downgrade is used.

### Medium / follow-up

- ~~**POS PIN lockout is not per employee.**~~ **Resolved for the shared-terminal
  model.** PINs remain salted PBKDF2 hashes with a keyed lookup digest, so a
  wrong PIN cannot be attributed to a specific employee row. The IP/tenant/branch
  budget remains the shared-terminal control, while both POS PIN paths now read
  and enforce the employee `failed_pin_attempts` / `pin_locked_until` fields,
  count resolved-hash mismatches, and reset them after a valid login. The shell
  `/api/auth/pin` path does the same.
- **Administrative audit coverage is incomplete.** Sensitive Super Admin
  reads are not audit-logged, and support-ticket replies/status changes do not
  call the admin audit helper. License issue/revoke and renewal decisions do
  log events. Decide which reads and support actions require immutable
  attribution.
- **Legacy client licensing remains.** `src/services/licenseService.ts`
  contains a separate client-side licensing path and a compact-code fallback
  that accepts date-shaped values without signature validation. The current
  server entitlement routes still gate paid tenant state, so this is not
  evidence of a server-side billing bypass; remove or clearly isolate the
  legacy UI path before treating it as authoritative.
- ~~**Readiness can overstate service completeness.**~~ **Resolved.** Health now
  checks mail, CAPTCHA, MFA and license-signing configuration, and the
  Super Admin PIN format gate matches the verifier at 6–8 digits.
- ~~**HTML verification responses have narrower headers than JSON/static
  responses.**~~ **Resolved.** Server-rendered verification pages now use the
  same CSP/HSTS/no-store headers as JSON responses. `public/_headers` also
  allows same-origin `geolocation=(self)` so the shipped shift geofence works.
- **POS offline failures need an operational review path.** The browser queue
  marks failed submissions and allows retry; it does not route them to a
  manager review queue even though the schema contains a `review` status.
- **PWA cache version is fixed in source.** `src/sw.ts` deletes cache names
  other than the current version on activation. Ensure the cache version is
  advanced when a release changes precached assets so existing clients do not
  retain stale content under the same cache names.

## Email and domain checklist

Resend is the only transactional mail provider: both `RESEND_API_KEY` and
`MAIL_FROM` are required, and registration fails closed when delivery is
unavailable. `EMAIL_API_TOKEN` is not used. `CLOUDFLARE_ACCOUNT_ID` is only a
deploy-workflow authentication input, not a Pages environment value. The code
supplies a sender and recipient but does not set Reply-To. Existing bilingual transactional templates cover
owner verification, employee verification, activation codes and support
acknowledgement. No invite email, password/PIN reset email, renewal notification
or low-stock/expiry email path was found.

The repository cannot reveal the sender domain's actual DNS records. Obtain the
exact records from the selected provider for the configured sending domain:

- publish the provider's SPF instruction without creating multiple SPF TXT
  records;
- publish every provider-issued DKIM selector record;
- publish a DMARC TXT policy for the sender domain and monitor reports before
  tightening enforcement;
- preserve existing MX, verification and other mail records when editing DNS;
- verify the final From domain and delivery in preview using a real mailbox.

Exact hostnames, selectors and TXT/CNAME values depend on the domain and
provider; none were queried or guessed here.

## POS and supermarket feature status

| Task 3F item | Status | Evidence / limitation |
|---|---|---|
| Printable Z-report | **Partial** | `src/components/PosZReport.tsx` provides an isolated print root, A4/80 mm print styles, PDF download and blind-count suppression. The PDF uses English labels and does not include the printable signature fields; the 80 mm PDF uses a fixed-height page. |
| Production safety: E2E routes absent | **Gated** | Local Express E2E endpoints require `E2E_MODE=1`; `release:scan-dist` now runs against a fresh `release:build` in CI and predeploy and rejects `/api/e2e/` markers. |
| Production safety: no demo PINs | **Gated** | Four source PIN literals are behind development-only UI/storage paths; the fresh bundle scan rejects exact quoted demo PIN values. |
| PIN policy | **Resolved** | Shared PIN policy is applied during owner setup; both POS PIN paths now enforce per-employee `failed_pin_attempts` / `pin_locked_until` in addition to the IP/tenant/branch throttle. |
| Offline receipts | **Resolved** | `src/services/posLocalState.ts` stores a receipt snapshot with the offline outbox entry before the cart clears, shows it for print/PDF while offline, and marks it synced with the canonical sale id after reconnect. D1 writes are unchanged. |
| Held carts and switch parking | **Resolved** | Held carts persist in `pos_cache` with a localStorage mirror, survive reload, and the current cart is parked instead of discarded on cashier switch. Manager override tokens are stripped before persistence. |
| Backend cashier role | **Resolved** | Migration `0032` adds a `cashier_role` flag and compatibility views that expose the effective `role` as `cashier` without dropping tables or cascading child rows. The shared matrix grants till permissions only; POS PIN sessions, branch scoping, dashboard scoping and team/invite selectors recognise the role. Refund writes remain separate and still require manager evidence. |
| `npm run predeploy` fails rather than skips | **Present** | `package.json` defines `predeploy`; it fails on audit, TypeScript, ESLint, tests, i18n, migrations, workerd, performance, full Playwright, release build, Pages/D1 route verification or dist scan failure. |
| Security headers | **Resolved** | Static `_headers` and JSON responses set CSP/HSTS and other headers; custom HTML verification pages use the same set, and `geolocation=(self)` supports the shipped shift geofence. |
| `docs/DEPLOYMENT-POS.md` | **Present** | Contains migration, environment, functions, workerd, smoke-test and rollback guidance. It now documents the manual deploy workflow; no remote command was run for this audit. |
| `scripts/smoke-pos.mjs` | **Present** | Script exists and is documented; no live smoke test was run. |

Other POS observations: cashier switching now parks the current cart, and held
carts plus receipt snapshots survive reload. No POS inactivity auto-lock
was found. Barcode scanning uses browser `BarcodeDetector` with a `jsQR`
fallback (QR fallback, not broad-format ZXing). Shift QR links enter the normal
store/PIN flow rather than providing shift-specific authentication. Shift
schedules are localStorage-only and no shift-swap workflow was found. Offline
receipts are captured locally and reconciled after sync; failed offline sales
are retryable, but not manager-routed. Supermarket prediction is
available, but there is no dedicated Reports screen. Plan activation is based
on manually issued/redeemed codes and renewal requests; no payment processor
was found.

## Release decision and safe verification still required

Do not treat this repository audit as release approval. Before deployment,
the release owner should:

1. Confirm the production Pages project is Direct Upload, its configured
   production branch, and the last deployed commit in Cloudflare's dashboard.
2. Run the documented migration-list and backup/restore checks against the
   intended staging and production databases only under the organization's
   approved release process. The audit did not run any Cloudflare command.
3. Confirm the deployed environment has no `ALLOW_INSECURE_AUTH` binding, that
   mail and Turnstile secrets are present, and that `/api/health` reports `ready`
   without the development bypass.
4. Verify Super Admin password/PIN/TOTP sign-in, password change and session
   revocation in Preview with the configured authenticator.
5. Run the full audit, CI matrix, `npm run predeploy`, the manual deploy workflow
   and `npm run release:verify-url` against the exact release commit and Preview
   URL. All must pass; the local full audit is now clean, but CI and Cloudflare
   results are still external evidence.
6. Perform authenticated acceptance and smoke checks in Preview before any
   production action.

### Phase 0 record

Phase 0 created these commits on `pos-supermarket-snapshot`:

```text
4767091 security: merge API headers and PIN validation
c94736a test(pos): add POS, API, and bilingual coverage
46b850e chore(pos): add local release tooling and docs
aaed365 feat(pos): add supermarket point-of-sale experience
099869a feat(pos): add backend and shared sales logic
a4b21ee feat(pos): add sales and register migrations
```

The original `.kilo`, `.kombai` and `.vscode` untracked content was preserved
and not included in the Phase 0 commits. At audit start the only untracked
paths were those three folders. The backup comparison and wrong-worktree
security-change port are recorded in the Phase 0 conversation report; the
backup was not modified.
