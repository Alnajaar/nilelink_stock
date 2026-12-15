# NileLink Stock

BarStock Pro is a mobile-first inventory and stock management app for cafes and restaurants. It includes stock tracking, branch transfers, supplier orders, waste reporting, inventory insights, and offline-friendly PWA support.

## Getting started

Requirements: Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

The local Express server starts on port `3000` by default. Set `PORT` to use a different port.

GitHub Actions runs the dependency audit, API/security tests, TypeScript and ESLint checks, i18n coverage, migration and workerd checks, performance harnesses, release build verification, and the full Playwright suite on pushes and pull requests. Although the repository also provides a manual, environment-approved Cloudflare Direct Upload workflow, the connected Pages project currently deploys pushes to `main` automatically. Treat every `main` push as a production deployment until that Git integration is disabled or gated; its deployments do not wait for the manual workflow's release checks.

## Available scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local development server |
| `npm run build` | Build the production frontend |
| `npm run preview` | Preview the production frontend |
| `npm run lint` | Run the TypeScript check |
| `npm test` | Run API and security tests on the local Node test backend |
| `npm run check:i18n` | Check English/Arabic key coverage |
| `npm run check:missing-keys` | Find source keys with no translation |
| `npm run check:migrations` | Re-apply every migration against populated data |
| `npm run test:http:workerd` | Run the POS HTTP scenario on real workerd + D1; also required by `npm run predeploy` |
| `npm run test:e2e` | Run the full Playwright suite |
| `npm run perf:pos-till`, `npm run perf:inventory-scale`, `npm run perf:pos-dashboard` | Run POS performance gates |
| `npm run release:build`, `npm run release:verify-local`, `npm run release:verify-url`, `npm run release:scan-dist` | Build and verify the exact release artifact |
| `npm run predeploy` | Run every mandatory local release gate |
| `npm run deploy -- --confirm <branch>` | Run `predeploy`, then deploy a clean checkout with its commit hash |
| `npm audit --audit-level=high` | Fail on high or critical dependency advisories |

## Demo data

The app includes synthetic tenant, supplier, access-code, and staff PIN data for demonstration. These values are not production credentials. The local Express API stores tenant and plan changes in memory, so they are reset when the server restarts.

## Cloudflare backend status

The Cloudflare Pages Functions backend provides D1-backed account registration, owner and Super Admin authentication, plan/content administration, employee records, and timekeeping. Wrangler binds the production Pages environment to `nilelink-stock-production` and the preview environment to `nilelink-stock-staging`; apply and verify migrations in each environment before deployment.

The D1 schema is in `migrations/`. Configure the required server-side variables and secrets (`BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_TOKEN`, `BOOTSTRAP_ADMIN_TOTP_SECRET`, `SUPER_ADMIN_PIN`, `EMPLOYEE_PIN_PEPPER`, `POS_SESSION_SECRET`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`, `LICENSE_SIGNING_SECRET`, `MAIL_FROM`, and a mail provider key) separately for preview and production before enabling account creation, administration, or POS. Never put secret values in Vite variables, source control, or chat. In the Cloudflare dashboard, open **Workers & Pages → nilelink-stock → Settings → Variables and Secrets**, select the Preview or Production environment, and add the values there. `POS_SESSION_SECRET`, `EMPLOYEE_PIN_PEPPER`, `BOOTSTRAP_ADMIN_TOKEN`, and `LICENSE_SIGNING_SECRET` must each be independently generated random values of at least 32 characters. `SUPER_ADMIN_PIN` must be a private 6–8 digit PIN. `TURNSTILE_SECRET_KEY` and `TURNSTILE_SITE_KEY` must come from a Turnstile widget configured for the app's hostnames. `MAIL_FROM` plus `RESEND_API_KEY` are required; Resend is the only mail provider, and registration fails closed when email delivery is unavailable. `CLOUDFLARE_ACCOUNT_ID` is only used by the deploy workflow for Wrangler authentication, not as a Pages environment value. Keep the bootstrap token only until the one-time setup succeeds. Set the bootstrap email to the administrator's email and generate/store the TOTP secret in an authenticator before setup.

`ALLOW_INSECURE_AUTH=1` is a local-only escape hatch for the dev server and E2E backend, where mail, Turnstile and MFA secrets are unavailable. Never set it in preview or production. `/api/health` reports `ready` only when the production secrets are usable unless that local flag is present.

Bootstrap the platform administrator once through the POST `/api/auth/setup` endpoint using the configured email, one-time token, a strong password, the configured 6–8 digit Super Admin PIN, and the current authenticator code; the endpoint rejects subsequent setup attempts. There is no browser setup form in this project yet, so use an approved secure API client or have the maintainer provide a setup screen; do not paste credentials into the browser address bar or a terminal command. The password is supplied only to this one-time setup request and is never a Cloudflare variable or `.env` entry. The public site has no Super Admin button: open `/?mode=superadmin` to reach the MFA-protected sign-in page, which requires password, PIN and authenticator code. After signing in, change the password from the Super Admin dashboard's **Security** tab (also PIN and authenticator protected). Do not put the one-time token, password, PIN, TOTP secret, PIN pepper, or Turnstile secret in a terminal command, issue, log, or chat message.

### Cloudflare release checklist

Run these checks from a clean checkout of the commit intended for release. The
local equivalent below also runs the full release gate; the reviewed path is the
manual `Deploy to Cloudflare Pages` workflow, which requires a clean checkout,
environment approval and an explicit `preview` or `main` branch input.

```powershell
git status --short
git switch main
git pull --ff-only origin main
npm ci
npm run predeploy
```

Deploy and verify Preview before Production. Set the required Preview secrets and variables in the dashboard (bootstrap identity/token/TOTP, PIN pepper, POS session secret, Turnstile keys, mail sender/provider, and license signing key), and inspect the staging migration state:

```powershell
npx wrangler d1 migrations list nilelink-stock-staging --remote --env preview
```

If migrations are pending, export a backup to a secure location outside the repository and verify that it can be restored into a separate disposable D1 database before applying them:

```powershell
npx wrangler d1 export nilelink-stock-staging --remote --env preview --output "$env:USERPROFILE\nilelink-stock-staging-backup.sql"
npx wrangler d1 migrations apply nilelink-stock-staging --remote --env preview
npx wrangler d1 migrations list nilelink-stock-staging --remote --env preview
npm run deploy -- --confirm preview
```

The backup contains business data: protect it, do not commit or upload it, and remove it only according to the organization's retention policy. Confirm the Preview deployment URL and verify `/api/health` reports HTTP 200 with `status` equal to `ready` and `devAuthBypass` false. Complete authenticated owner and Super Admin login/MFA checks, registration and Turnstile checks, tenant/role isolation, inventory writes and refresh, timekeeping and manager review, CMS draft/publish, and browser reload/offline checks. Do not proceed if a check fails.

Production must stay blocked until the Preview acceptance checks pass, the production secrets are configured, and a production D1 backup has been exported and its restore verified against a separate disposable database. The connected Pages project currently deploys pushes to `main` automatically, so treat every such push as a production deployment unless the Git integration has been disabled or gated. Review the exact production migrations and pending list before applying:

```powershell
npx wrangler d1 export nilelink-stock-production --remote --output "$env:USERPROFILE\nilelink-stock-production-backup.sql"
npx wrangler d1 migrations list nilelink-stock-production --remote
```

Only after reviewing the backup and migration results, apply pending production migrations and verify they are all applied:

```powershell
npx wrangler d1 migrations apply nilelink-stock-production --remote
npx wrangler d1 migrations list nilelink-stock-production --remote
```

Then, with `main` checked out and clean and all checks above passing, dispatch
the manual deploy workflow with branch `main`, or use the local equivalent. The
deploy script refuses a dirty checkout and passes the resolved commit hash to
Pages. The `main` branch must already be configured as the Pages production
branch; otherwise stop and resolve the Cloudflare project configuration first.

```powershell
npm run deploy -- --confirm main
```

After deployment, verify the production URL and custom domain, `/api/health` returning HTTP 200 with `status` equal to `ready` and `devAuthBypass` false, and the authenticated smoke checks listed above. Keep the verified backup and a tested rollback procedure available. A healthy frontend response alone is not a release pass.

Authenticated cloud accounts load their inventory from D1 through `/api/inventory`; the browser remains an offline cache/outbox. Idempotent `/api/sync` operations now apply stock-in, stock-out, and waste quantities to the D1 inventory snapshot, and clients refresh the snapshot after confirmed sync. Inventory imports are persisted to D1 and checked against the plan's item limit. The Super Admin can edit and publish the public brand/logo, home and pricing-page copy, navigation and calculator labels, feature cards, marketing metrics, multi-branch benefits and showcase details, and plan prices/limits from the dashboard. Private CMS drafts are saved in D1 and reload only through the authenticated platform-admin endpoint. Interactive demo-role launchers are restricted to development builds. Branch transfers and branch/zone setup are still local-only and must not be treated as durable cross-branch workflows. Workforce screens support clock-in/out, breaks, manager review and corrections with audit reasons, configurable hourly or salary compensation, and compensation updates from the team roster; time entries snapshot configured compensation at clock-in so later rate changes do not rewrite prior hourly gross estimates. Salary-period proration, payroll taxes, and statutory deductions are not calculated. Production must remain disabled until the release checklist above passes, including authenticated staging tests, verified backups/restores, monitoring/rollback, and final deployment smoke tests.

## Hostinger port documentation (additive)

- [Native PHP/MySQL architecture](docs/HOSTINGER-PORT.md)
- [Local development with portable MariaDB and the dev router](docs/HOSTINGER-LOCAL-DEV.md)
- [API parity matrix and limitations](docs/HOSTINGER-API-PARITY.md)
- [Hostinger deployment steps](docs/HOSTINGER-DEPLOY.md)
- [MySQL baseline and migration](docs/HOSTINGER-DB-MIGRATION.md)
