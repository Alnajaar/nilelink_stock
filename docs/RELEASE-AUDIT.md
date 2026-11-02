# POS release audit

## Executive summary

**Release is not verified.** Repository evidence confirms that NileLink Stock is
a Cloudflare Pages **Direct Upload** project. The README explicitly says that
GitHub pushes do not deploy it, and the repository has no deployment workflow.
Therefore, a push-only release would not update the live site. This is the
strongest repository-supported explanation for an apparently unchanged
deployment; the exact cause of any past deployment failure cannot be established
without the Pages deployment history.

The repo also has no `predeploy` script. Before a release, resolve the conditional
registration-verification bypass, confirm the platform administrator's actual
MFA requirements, and inspect the deployed Pages configuration and remote D1
migration state. No Cloudflare account, live deployment, production database, or
remote migration state was queried for this audit.

The POS work is present in the `pos-supermarket-snapshot` branch. The previously
run Phase 0 checks passed: TypeScript, unit tests (63 total: 62 passed, 1
skipped), i18n, migration idempotency, real-workerd HTTP, and POS Playwright (64
passed, 0 failed, 0 retried). `npm audit fix` updated the lockfile but exited
nonzero; 21 development-dependency advisories remained, while the production-only
audit reported zero. These results are from Phase 0 and are not a fresh rerun
for this document.

## Scope and evidence limits

This is a repository and existing-local-build audit, not a live-system
assessment. Findings below are based on the source, committed configuration and
documentation, and the existing `dist` output. The `dist` directory was not
rebuilt for this audit. Actual Pages production/preview branch settings, direct
upload history, environment secrets, custom-domain DNS, remote D1 migration
state, backups, and monitoring are unknown.

No secret values are included in this document. The runtime binding and
environment-variable **names** are listed for configuration inventory only.

## Deployment and build manifest

| Area | Repository evidence | Release implication |
|---|---|---|
| Pages project | `wrangler.toml`: project `nilelink-stock`, output `./dist`, compatibility date `2026-06-02` | Pages output is built by Vite; Cloudflare project configuration still needs live verification. |
| D1 bindings | Root binding `DB` names `nilelink-stock-production`; `env.preview` names `nilelink-stock-staging` | Binding names are repository evidence only; no remote connection was made. |
| Deployment mode | `README.md` says the project is Direct Upload and GitHub pushes do not deploy; it instructs operators to use `wrangler pages deploy` | A Git push alone cannot be treated as a release. The exact deployed commit must be matched to the manually uploaded build. |
| Production branch | README says `main` must be configured as the Pages production branch | The actual Pages branch setting was not inspected. This checkout is `pos-supermarket-snapshot`, not `main`. |
| CI | `.github/workflows/ci.yml` runs install, `npm audit --audit-level=high`, API/security tests, i18n, type-check, and build on push/PR | CI verifies code but does not deploy. The remaining development advisories may affect the audit gate; confirm its current CI result before release. |
| Release gate | `package.json` has no `predeploy` script | No single mandatory local pre-deploy gate exists. |
| SPA/functions routing | `functions/api/[[route]].ts` is the catch-all Pages API function. The G4 release process adds `public/_routes.json` to invoke Functions for `/api/*` only while static navigation uses the SPA fallback. | `release:build` verifies the generated route configuration and root `functions/` source. |

### Existing local `dist` file inventory

The existing output contains these 18 files:

```text
dist/apple-touch-icon.png
dist/icon.svg
dist/index.html
dist/manifest.ar.json
dist/manifest.json
dist/manifest.webmanifest
dist/pwa-192x192.png
dist/pwa-512x512.png
dist/pwa-maskable-512x512.png
dist/registerSW.js
dist/sw.js
dist/_headers
dist/assets/html2canvas-RNS1Rx5I.js
dist/assets/index-b57bP1zR.js
dist/assets/index-BRjHM9xo.css
dist/assets/index.es-BCxnyU-Y.js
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
| Health and public content | `GET /api/health`, `GET /api/plans`, `GET /api/content`, `GET /api/tenant/lookup` | Public. Health checks selected tables and a subset of auth/POS configuration; it is not a full release-readiness check. |
| Authentication | `GET /api/auth/config`, `GET /api/auth/me`, `GET /api/auth/verify-email`; `POST /api/auth/login`, `/pin`, `/register`, `/setup`, `/verify-email`, `/resend-verification`, `/change-password`, `/logout` | Login, registration and verification flows have handler checks. Email resend and password change require an authenticated user; setup is one-time and bootstrap-gated. |
| Invitations | `/api/invite/:token` for token lookup/setup and `/api/invite/:token/login` | Token-based employee invite flow; verify expiry and one-time handling in preview. |
| Tenant billing | `GET /api/tenant/entitlements`, `GET /api/tenant/billing`, `POST /api/tenant/activate-code`, `POST /api/tenant/renewal-request` | Owner-level plan permission; activation is tenant-bound. |
| Support | `POST /api/support/tickets`, `GET /api/support/tickets`, `POST /api/support/tickets/:id/replies` | Tenant support access is permission-gated and tenant-scoped. |
| Tenant/content administration | `GET /api/tenants`, `PUT /api/tenants/:id`, `GET/PUT /api/inventory`, `POST /api/sync`, `GET /api/content/draft`, `PUT /api/content`, `POST /api/plans`, `PUT /api/plans/:id` | Shared role rules plus handler checks; platform content/plan writes require platform administration. |
| Super Admin | `GET /api/superadmin/audit`, `/analytics`, `/license-codes`, `/renewal-requests`, `/support-tickets`; `POST /api/superadmin/license-codes`, `/license-codes/:id/revoke`, `/renewal-requests/:id/resolve`, `/support-tickets/:id/reply`, `/support-tickets/:id/status` | Platform-admin-only. Some sensitive reads and support reply/status writes do not create audit records. |
| Workforce | `/api/workforce/my-time`, `/clock`, `/overtime/request`, `/overtime/review`, `/time-entries`, `/time-entries/:id`, `/timesheets/approve`, `/payroll/export`, `/employees`, `/employees/:id`, `/employees/:id/pin`, `/employees/:id/verification`, `/invites`, `/invites/:id`, `/invites/:id/revoke`, `/invites/:id/regenerate`, `/verify-email` | Permission matrix distinguishes own time, team/employee management, approvals, export and owner-only payroll. Employee verification exposes limited data to owner/manager. |
| POS | `POST /api/pos/pin-session`; `GET /api/pos/catalog`, `/settings`, `/registers`, `/register-sessions/:id/summary`; `PUT /api/pos/settings`; `POST /api/pos/registers`, `/registers/:id/open`, `/sales`, `/refunds`, `/manager-override`, `/cash-movements`, `/register-sessions/:id/close` | Signed bearer POS token backed by a D1 session, active employee, tenant/branch validation, per-operation role checks, open-register checks and sale idempotency. |

`POST /api/tenants/register` returns a retired-route response; new registration
uses `/api/auth/register`. The local Express E2E routes require `E2E_MODE=1`.
No `/api/e2e/` marker was found in the existing built files, and no exact known
development PIN literal was found in the built JavaScript. The source demo PIN
values are guarded by `import.meta.env.DEV`. The demo-code phrase found in the
bundle is UI placeholder copy, not a credential. Because this was an existing
build rather than a fresh reproducible build, repeat this check against the
exact release artifact.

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
    "0020_pos_settings_admin.sql"
  ],
  "spa": [
    { "path": "/", "status": 200 },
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
`teamlead`, and `staff`. There is no separate backend `cashier` role; the
cashier experience uses `staff`. `platform_admin` receives every permission;
the tenant permission matrix is in `shared/permissions.ts`. In broad terms:

| Role | Main capabilities |
|---|---|
| Platform admin | SaaS-wide administration, content/plans, tenant support and licensing. |
| Owner / legacy admin | Tenant and team administration, plan/billing, payroll and owner POS actions. |
| Manager | Stock administration, team verification/view, workforce review/export and manager POS actions. |
| Team lead | Team-level stock-in/waste and workforce self-service; POS sales but not manager overrides. |
| Staff | Stock take/view, own workforce actions, support contact and POS sale; no Plan/Billing UI or API permission. |

The supermarket view allow-list in `src/businessTypes.ts` contains POS,
overview, stock, stock-in, count, waste, history, suppliers, team, workforce,
plan, support, manage and prediction. It does not expose a dedicated Reports
screen. Business-type modules and supermarket onboarding zones are separate
from coffee-shop/restaurant modules, and demo PIN helpers are development-only.
However, legacy coffee/cafe terminology and demo-oriented public copy remain in
shared surfaces; this is not a complete wording audit for every public or
onboarding screen.

## Database and runtime configuration

The repository has 20 ordered migrations, `0001_core.sql` through
`0020_pos_settings_admin.sql`. Migrations `0015`–`0020` add the POS ledger,
cash-change support, discount limit, discounted-base tax behavior, refund tax
and POS settings administration. Local migration idempotency tests passed in
Phase 0. No claim is made about which migrations have been applied remotely.

Runtime binding and environment-variable names used by Pages Functions:

```text
DB
APP_BASE_URL
BOOTSTRAP_ADMIN_EMAIL
BOOTSTRAP_ADMIN_TOKEN
CLOUDFLARE_ACCOUNT_ID
EMAIL_API_TOKEN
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

`BOOTSTRAP_ADMIN_TOTP_SECRET` is present in the environment type/documentation,
but the audit found no runtime use. Do not put secret values in source,
build-time Vite variables, logs, or this report.

The health endpoint's `ready` result requires the D1 binding, selected tables,
bootstrap email/token, a minimum-length Super Admin PIN, employee PIN pepper
and POS session secret. It does not check the license signing key, mail
provider/from address or Turnstile configuration. It also checks the Super
Admin PIN's configured length at four characters while the PIN verifier accepts
only six-to-eight-digit candidates. A `ready` response is therefore not
sufficient evidence that registration, verification email, CAPTCHA, billing
codes and Super Admin login are all usable.

## Authentication, authorization and security observations

### Blockers / high priority before a release

1. **Registration verification fails open when email delivery fails.**
   `functions/api/_lib/auth.ts` marks the newly registered owner verified and
   creates a session if the configured provider rejects or cannot deliver the
   verification email. If no provider is configured, registration also skips
   verification. This is incompatible with a release requirement that owner
   email verification be enforced. Decide whether verification is mandatory;
   if so, delivery failure must not activate the account.
2. **Registration CAPTCHA is optional by configuration.** `verifyCaptcha`
   returns successfully when `TURNSTILE_SECRET_KEY` is absent, and the health
   endpoint does not include Turnstile readiness. If public registration is
   enabled in production, verify the secret is configured or enforce a
   deliberate non-CAPTCHA abuse control.
3. **The documented Super Admin TOTP/MFA is not wired.** The README calls the
   sign-in MFA-protected and instructs the operator to configure a TOTP secret.
   The environment type declares that secret and `verifyTotp` has unit tests,
   but the runtime authentication paths do not call it. Current Super Admin
   authentication uses password plus a PIN, which are both knowledge factors.
   Do not describe this as TOTP/MFA until it is implemented and tested.
4. **Deployment provenance is not automatic or externally verified.** Direct
   Upload means GitHub pushes do not deploy. There is no deploy workflow, no
   `predeploy` script, and the actual Pages production branch/deployment record
   was not inspected. A push-only release can leave the live site unchanged.
   Match a manually uploaded build to its exact commit and verify the actual
   Pages settings before release.
5. **Current dependency-audit gate needs resolution.** Phase 0's `npm audit fix`
   updated the lockfile but exited nonzero with 21 development-dependency
   advisories remaining; the production-only audit showed zero. CI runs
   `npm audit --audit-level=high` without omitting development dependencies.
   Review the full advisory report and verify the current CI audit result; do
   not infer that the CI gate passes from the production-only audit.

### Medium / follow-up

- **POS PIN lockout is not per employee.** PINs are salted PBKDF2 hashes with a
  keyed lookup digest. POS PIN-session throttling is keyed by IP, tenant and
  branch; the employee `failed_pin_attempts` / `pin_locked_until` fields are
  not used by that POS login path. The legacy `/api/auth/pin` path has a
  tenant-level rate budget. Validate the intended shared-terminal threat model
  and monitor failed PIN attempts.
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
- **Readiness can overstate service completeness.** The `/api/health` check
  omits mail, CAPTCHA and license-signing configuration and has the PIN-length
  mismatch described above.
- **HTML verification responses have narrower headers than JSON/static
  responses.** `public/_headers` and the JSON helper include CSP/HSTS and
  related protections. Custom verification HTML responses set
  `X-Content-Type-Options` and `Referrer-Policy`, but not the same CSP/HSTS
  set. Verify response headers in preview and align them if policy requires.
- **POS offline failures need an operational review path.** The browser queue
  marks failed submissions and allows retry; it does not route them to a
  manager review queue even though the schema contains a `review` status.
- **PWA cache version is fixed in source.** `src/sw.ts` deletes cache names
  other than the current version on activation. Ensure the cache version is
  advanced when a release changes precached assets so existing clients do not
  retain stale content under the same cache names.

## Email and domain checklist

The server prefers Resend when `RESEND_API_KEY` is configured; otherwise it can
use Cloudflare Email Sending API when the account ID and email API token are
configured. Both require `MAIL_FROM`. The code supplies a sender and recipient
but does not set Reply-To. Existing bilingual transactional templates cover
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
| Production safety: E2E routes absent | **Present in inspected artifact** | Local Express E2E endpoints require `E2E_MODE=1`; existing bundle scan found no `/api/e2e/` marker. Repeat against the exact release build. |
| Production safety: no demo PINs | **Present in inspected artifact** | Four source PIN literals are behind development-only UI/storage paths; none were found as exact quoted values in the existing bundle. The artifact was not rebuilt during this audit. |
| PIN policy | **Present, with hardening gap** | Shared PIN policy is applied during owner setup; POS login has IP/tenant/branch throttling but no per-employee lockout integration. |
| `npm run predeploy` fails rather than skips | **Missing** | No `predeploy` script exists in `package.json`. |
| Security headers | **Partial** | Static `_headers` and JSON responses set CSP/HSTS and other headers; custom HTML verification pages use a narrower set. |
| `docs/DEPLOYMENT-POS.md` | **Present** | Contains migration, environment, functions, workerd, smoke-test and rollback guidance. It includes remote deployment commands, none of which were run for this audit. |
| `scripts/smoke-pos.mjs` | **Present** | Script exists and is documented; no live smoke test was run. |

Other POS observations: cashier switching clears the current cart; held carts
exist but are not automatically parked on switch. No POS inactivity auto-lock
was found. Barcode scanning uses browser `BarcodeDetector` with a `jsQR`
fallback (QR fallback, not broad-format ZXing). Shift QR links enter the normal
store/PIN flow rather than providing shift-specific authentication. Shift
schedules are localStorage-only and no shift-swap workflow was found. Failed
offline sales are retryable, but not manager-routed. Supermarket prediction is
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
3. Resolve whether registration verification and Turnstile are mandatory, and
   ensure delivery failure cannot silently activate an account if verification
   is required.
4. Correct the Super Admin MFA/documentation mismatch and verify login,
   recovery and session-revocation behavior.
5. Review the full npm advisory report and the CI audit job result.
6. Build the exact release commit, verify the produced Pages artifact and
   security headers, and perform authenticated acceptance and smoke checks in
   preview before any production action.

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
