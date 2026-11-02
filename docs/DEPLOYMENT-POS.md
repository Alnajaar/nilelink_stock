# POS deployment checklist (Cloudflare Pages + D1)

Verified locally with `wrangler` 4.95 against a real D1 database and the Workers
runtime (`wrangler pages dev`), not the node shim.

## 1. Migrations (order matters)

Apply in filename order; `wrangler d1 migrations apply` does this for you.

| # | File | Adds |
|---|------|------|
| 0015 | `pos_ledger.sql` | branches, settings, registers, sessions, PIN sessions, overrides, sales, sale items, payments, refunds, refund items, stock movements, audit log, append-only triggers |
| 0016 | `pos_cash_change.sql` | cash change on payments |
| 0017 | `pos_discount_limit.sql` | `pos_settings.max_discount_bps` |
| 0018 | `pos_tax_on_discounted_base.sql` | `pos_settings.tax_on_discounted_base` |
| 0019 | `pos_refund_tax.sql` | `pos_refunds.tax_minor`, `pos_refund_items.tax_minor` + backfill (drops and restores the append-only trigger while it backfills) |
| 0020 | `pos_settings_admin.sql` | `pos_settings.receipt_paper`, `receipt_footer`, `tax_number` |

```bash
npx wrangler d1 migrations apply nilelink-stock-production --remote
```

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

## 2. Required environment

Secrets (`wrangler pages secret put <NAME>` or the dashboard):

| Name | Purpose |
|------|---------|
| `POS_SESSION_SECRET` | HMAC for POS session and manager-override tokens (32+ chars) |
| `EMPLOYEE_PIN_PEPPER` | keyed lookup digest for employee PINs (32+ chars) |
| `BOOTSTRAP_ADMIN_TOKEN` | one-time platform admin bootstrap |
| `SUPER_ADMIN_PIN` | platform admin PIN |
| `TURNSTILE_SECRET_KEY` / `TURNSTILE_SITE_KEY` | registration CAPTCHA |
| `LICENSE_*` / mail provider keys | billing and email |

Bindings: `DB` (D1), configured in `wrangler.toml` under `[[d1_databases]]`.
Rotating `EMPLOYEE_PIN_PEPPER` invalidates every PIN lookup hash — re-seed PINs
in the same release.

## 3. Functions build

`functions/api/[[route]].ts` exports `onRequest` and dispatches `/api/pos/*`
through `handlePosRequest` in every build; it is not E2E-only. Confirmed on the
real runtime:

```
GET /api/pos/catalog  -> 401 {"error":"pos_session_required"}
GET /api/pos/nope     -> 404
GET /api/inventory    -> 401
```

## 4. Real-runtime HTTP suite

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

## 5. Post-deploy smoke test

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

## 6. POS endpoints added for the owner screen and the cash drawer

| Method | Path | Who | Purpose |
|--------|------|-----|---------|
| `GET` | `/api/pos/settings` | any PIN session | limits, tax mode, stock policy, receipt paper/footer/tax number, `lastChange` from the audit log |
| `PUT` | `/api/pos/settings` | owner/admin PIN session only | validated field by field, audited with before/after |
| `GET` | `/api/pos/register-sessions/:id/summary` | manager and owner (`pos.cash.manage`) | float, cash sales, cash refunds, pay in/out, expected cash, last 50 movements |
| `POST` | `/api/pos/cash-movements` | manager and owner | pay in / pay out, idempotent by `movementId`, reason required |
| `POST` | `/api/pos/register-sessions/:id/close` | manager and owner | counted cash, blind count, Z-report with the cash reconciliation |

A cashier PIN session gets `403` from every write above and from the summary;
the browser test asserts the cashier never even renders those controls.

## 7. Rollback

1. Re-deploy the previous Pages build (functions and assets ship together).
2. Restore the D1 export taken before the release:
   `npx wrangler d1 export nilelink-stock-production --remote --output backup.sql`.
3. Migrations 0017–0019 are additive (columns with defaults); leaving them in
   place is safe for older code. To undo manually, drop the added columns —
   SQLite requires a table rebuild, so prefer restoring the export.
4. Append-only triggers must never be dropped while the app is live: they are
   the only guard against editing posted sales.

## 8. What D1 differs on (observed)

- `compatibility_date` must be supported by the bundled workerd.
- `wrangler pages dev --d1=...` creates its own local database; use the binding
  from `wrangler.toml` so `d1 execute --local` and the dev server share data.
- `RETURNING`, `json_set`, partial indexes and `RAISE(ABORT)` triggers all
  behave as in the node shim; the append-only triggers reject `UPDATE` and
  `DELETE` on `pos_sales` with `pos_sales_are_append_only`.
