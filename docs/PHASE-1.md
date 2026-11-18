# Phase 1 — Permissions, role scoping and data leaks

Status: **complete** (commits `b8c7373`, `844f99c`)

## What changed

### Server side

| File | Change |
| --- | --- |
| `shared/permissions.ts` | New single source of truth: `Permission` union, `PERMISSION_MATRIX`, `API_ROUTE_RULES`, `VIEW_PERMISSIONS`, `can()`, `isOwnerLevel()`, `isViewId()`. |
| `functions/api/[[route]].ts` | Central role gate after `handleAuthRequest`. Every request is matched against `API_ROUTE_RULES`; a role that fails the rule gets `403` with a JSON error instead of a silent data leak. |
| `functions/api/[[route]].ts` | `GET /api/tenant/entitlements` is now Owner-only. `GET /api/tenant/lookup` (public) no longer returns plan/billing. `GET /api/tenants` returns a redacted tenant for non-Owners. |
| `functions/api/_lib/security.ts` | `enforceSendRateLimit()` — per-recipient and per-IP send throttles with a database-backed ledger. |
| `functions/api/_lib/auth.ts` | Verification resend is restricted to roles with `account.verify` (Owner/Admin). Resend is rate limited. |
| `functions/api/_lib/employeeVerification.ts` | New helper: issue / re-issue / confirm a work-email verification for a staff member. Tokens are stored as a SHA-256 hash, expire after 24 h and are single use. |
| `functions/api/_lib/email.ts` | `sendEmployeeVerificationEmail()` with an English and an Arabic body. |
| `functions/api/_lib/employeeVerification.ts` | Public confirmation page. `GET` renders a confirm button (so mail scanners cannot consume the token), `POST` consumes it. |

### Client side

| File | Change |
| --- | --- |
| `src/services/permissions.ts` | Client wrapper over the shared matrix. Maps UI roles (`admin` = business Owner, `superadmin` = platform admin) onto API roles. |
| `src/components/Navigation.tsx` | The menu is generated from `VIEW_PERMISSIONS`; a screen that the API would reject can no longer appear. |
| `src/components/ForbiddenScreen.tsx` | New 403 screen shown when a view is not permitted. |
| `src/components/PlanScreen.tsx` | New Owner-only plan and billing screen. |
| `src/App.tsx` | Render-time route guard, `?view=` deep links validated against the matrix, Owner-only banners, plan/license tabs and upgrade modal. |
| `src/components/Header.tsx` | Plan and license entry points are Owner-only. |
| `src/components/LicenseScreen.tsx` | The SaaS toolkit inside the license screen is platform-admin-only. |
| `src/components/TeamScreen.tsx` | Work email field, verification badge, re-send action. Owner/Manager only. |
| `src/components/ManageScreen.tsx` | Owner email and plan are hidden from Managers. |
| `src/services/apiService.ts` | `createEmployee({ email })`, `sendEmployeeVerification()`, `getEmployeeVerification()`. |
| `src/types/stock.ts` | Employee carries the verification state returned by the API. |

## Migrations

| Migration | Type | What it does | How to reverse |
| --- | --- | --- | --- |
| `migrations/0012_employee_email_verification.sql` | Additive | Creates `employee_email_verifications` and `email_verification_sends`, adds indexes, and marks the placeholder `%@employee.invalid` accounts as verified. | `DROP TABLE employee_email_verifications; DROP TABLE email_verification_sends;` — no existing column is dropped or rewritten, and the `users.email_verified` backfill can be reversed with `UPDATE users SET email_verified = 0 WHERE email LIKE '%@employee.invalid';`. |

The `employees` table is **not** touched. Verification state lives in its own table, so rolling the migration back never damages the staff roster.

## Behaviour after Phase 1

| Role | Sees |
| --- | --- |
| Owner (UI `admin`) | Everything, including plan, billing, license, staff emails and verification. |
| Manager | Stock, suppliers, orders, reports, the staff roster, verification status and re-send. **No** plan, billing, owner email or license. |
| Team Lead | Stock in, waste, stock levels, count. No roster, no plan. |
| Staff | Take, count, own history, own shift. No roster, no plan. |
| Platform admin | Everything, plus the SaaS console. |

Employees never receive their own verification token, and the roster response for a Manager contains only the fields a Manager needs.

## Test checklist

Run through the checklist on a phone sized viewport (360 × 740) in both English and Arabic.

### Owner
- [ ] Sign in with the owner account. The menu shows Plan & Billing and License.
- [ ] Plan & Billing renders the plan name, trial state and days left.
- [ ] `/?view=plan` opens the plan screen; `/?view=license` opens the license screen.
- [ ] Open Team, add a member with a work email, press **Verify** — the badge shows *Awaiting confirmation*.
- [ ] Open the confirmation link in a private window: the link asks before consuming the token, and the badge flips to *Verified*.
- [ ] Press **Re-send**: the old link stops working and the new one works.
- [ ] Open the same link twice: the second attempt reports an expired link.

### Manager
- [ ] Sign in as a manager. The menu has no Plan, Billing or License entry.
- [ ] Open `/?view=plan` — the 403 screen appears, not the plan.
- [ ] `GET /api/tenant/entitlements` returns 403 in the network tab.
- [ ] Team shows the roster and the verification badge, but no add/edit/delete buttons.
- [ ] The Manage screen shows no plan line and no owner email.

### Team Lead and Staff
- [ ] Sign in as a team lead: no Team, Plan or License entry; Stock In, Waste and Count are present.
- [ ] Sign in as staff: only Take, Count, History and the personal shift.
- [ ] `/?view=team` shows the 403 screen.

### Anyone
- [ ] A signed-out visitor calling `GET /api/tenant/lookup` receives no plan or billing fields.
- [ ] The public confirmation link is still reachable without signing in, and it reveals nothing except the store name.

## Assumptions

1. UI `admin` is the business Owner; UI `superadmin` is the SaaS platform operator. If the Owner should be a separate `owner` role, the matrix in `shared/permissions.ts` is the only file that needs to change.
2. A Manager may see and re-send work-email verification but may not add or remove staff. Change `team.manage` / `team.verify` in the matrix to loosen or tighten this.
3. Placeholder accounts (`%@employee.invalid`) are treated as already verified. A real address can be attached later from the team screen.
4. The verification token is hashed in the database, so a database leak does not expose usable links.
