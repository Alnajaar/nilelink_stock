# NileLink Stock — Pre-upgrade audit

Stack: React 19 + TypeScript + Tailwind v4 + Vite (SPA) on Cloudflare Pages Functions + D1 (SQLite).
Roles: `platform_admin` (SaaS operator) · `owner`/`admin` (business Owner) · `manager` · `teamlead` · `cashier` (POS till) · `staff` (Employee).
The UI maps API `owner` → UI `admin`; the UI's "admin" is the business Owner.

---

## A. Broken flows, bugs and console errors

| # | Severity | Finding | Where |
|---|---|---|---|
| A1 | Critical | **Employee accounts are permanently "unverified" and see a broken verification banner.** `POST /api/workforce/employees` and invite activation insert `users` rows without `email_verified`, which defaults to `0`. `POST /api/auth/pin` then reports `emailVerified:false`, so every employee who signs in with a PIN gets the "Please verify your email… Resend email" banner, and pressing Resend tries to deliver to the placeholder address `<uuid>@employee.invalid`. | `functions/api/[[route]].ts:1315`, `:1747`, `:1983`; `functions/api/_lib/auth.ts:286-295`; `src/App.tsx:1013-1026` |
| A2 | Critical | **Employee email verification has no subject.** `employees` has no `email` column, no token, no expiry. The only verification state is the tenant **owner's** `users.verification_token_hash`. There is no way for an Owner/Manager to request, send, resend or observe a team member's email verification. | `migrations/0001_core.sql`, `0006_email_verification.sql` |
| A3 | High | **Employee "resend verification" is not rate limited per recipient.** `enforceLoginRateLimit` allows 10 attempts per 15 min per IP+user, which is generous for an email-send trigger, and there is no per-recipient cooldown at all. | `functions/api/_lib/auth.ts:144-147` |
| A4 | High | **`/api/tenant/lookup` is unauthenticated and leaks billing data** for any tenant whose UUID is known: `plan`, `planId`, `paidUntil`, `status`, `currency`, `city`. | `functions/api/[[route]].ts:157-183` |
| A5 | High | **`GET /api/tenants` returns full billing + owner contact data to every tenant member**, including `staff`. A staff session receives `adminEmail`, `adminPhone`, `plan`, `planId`, `paidUntil`, `status`, `trialStart/End`. | `functions/api/[[route]].ts:200-210`, `:404-423` |
| A6 | High | **"View Plan" is reachable by every role.** The trial banner and the read-only banner render for all authenticated users, and both open `UpgradeModal` (full plan list, prices, limits, upgrade request). `Header` also prints `cafe.plan` for every role. | `src/App.tsx:1028-1067`, `:1348-1355`; `src/components/Header.tsx:195` |
| A7 | High | **The license tab is Owner-invisible.** `license` is `minRole: 'superadmin'` and the App guard bounces `admin`/`manager` to `overview`, yet `Header` still passes `onOpenLicenseModal` for every role, so a Manager clicks a control that silently does nothing. | `src/components/Navigation.tsx:69`; `src/App.tsx:479-481`, `:1003` |
| A8 | Medium | **Route protection is reactive, not authoritative.** The only UI guard is a `useEffect` that rewrites `currentTab` *after* render; there is no URL router and no 403 surface, so a typed URL is not rejected. | `src/App.tsx:465-482` |
| A9 | Medium | **No central permission matrix.** Every check is an ad-hoc `includes(currentUser.role)` in a different file; server checks are scattered `requireRole`/`requireTenantAccess` calls with no shared definition, so a page and its API can drift apart. | `src/App.tsx`, `src/components/Navigation.tsx`, `functions/api/[[route]].ts` |
| A10 | Medium | `App.tsx` `handleSelectCafe` sets `currentUser` to `null` but never signs the server session out, so a multi-branch switch leaves a live session for the previous branch. | `src/App.tsx:310-319` |
| A11 | Medium | `App.tsx` `handleDeleteEmployee` deactivates server-side but then filters the employee out of local state, so the row disappears and reappears on the next reload. | `src/App.tsx:716-730` |
| A12 | Low | `App.tsx` `handleUpdateCompensation` rethrows the API error and still writes local state, so the UI shows a saved value that the server rejected. | `src/App.tsx:695-714` |
| A13 | Low | `TeamScreen` PIN validation differs between dev (`4–8`) and prod (`6–8`); the label is computed inline from `import.meta.env.DEV`, so a production build and the server can disagree. | `src/components/TeamScreen.tsx:50-51`, `:160-165` |
| A14 | Low | `public/sw.js` and the VitePWA manifest still say **"BarStock Pro"**; the rebrand migration renamed the product but not the PWA assets. `public/manifest.json` has no `lang`/`dir`. | `public/sw.js:4`; `vite.config.ts:17-18` |
| A15 | Low | `vite.config.ts` generates a second, stale `manifest.webmanifest` that omits `icon.svg`, so the two manifests disagree. | `vite.config.ts:12-53` |

## B. Mobile-friendliness

| # | Finding | Where |
|---|---|---|
| B1 | **No horizontal-scroll protection at any width.** There is no `overflow-x: hidden` guard on the shell, no `min-w-0` discipline on flex children in several screens, and tables such as `SmartInventoryAuditScreen` / `MLStockPredictionScreen` / `AutoOrderScreen` use wide grids without a mobile card layout. | `src/App.tsx:990`; `src/components/SmartInventoryAuditScreen.tsx`; `src/components/MLStockPredictionScreen.tsx`; `src/components/AutoOrderScreen.tsx` |
| B2 | **No bottom navigation is a real app navigation** — there is one, but it is `grid-cols-5` with 10 px labels truncated at 58 px, and it only shows 4 items + "More", so the Employee's core screens are two taps deep. | `src/components/Navigation.tsx:169-216` |
| B3 | **Sidebar does not exist on desktop** — desktop uses a horizontally scrolling top nav that can push the active tab off-screen at 1280 px with 12 tabs. | `src/components/Navigation.tsx:136-166` |
| B4 | **Touch targets below 44 px** in dense screens (32 px icon buttons in `TeamScreen`, `WasteScreen`, `StockCountScreen`, `SuppliersScreen`). | `src/components/TeamScreen.tsx:292-321` |
| B5 | **Quantity/PIN inputs do not use numeric keypads.** `TeamScreen` PIN uses `type="text" pattern="[0-9]*"`; quantity fields mix `type="number"` and `type="text"`. | `src/components/TeamScreen.tsx:161-171` |
| B6 | **Viewport blocks pinch-zoom** — `maximum-scale=1.0, user-scalable=no` fails WCAG 1.4.4. | `index.html` |
| B7 | **No dark mode, no RTL, no design tokens** — `src/index.css` is only `@import "tailwindcss"` plus two font rules; every screen hardcodes `slate`/`amber` hex-by-class. | `src/index.css` |
| B8 | **The "My History" screen re-reads `localStorage` on every render** and subscribes to a global event, so it can re-render in a loop. | `src/components/HistoryScreen.tsx` |

## C. Hardcoded English strings

**Every** user-facing string in the product is a hardcoded English literal. There is no i18n library, no translation file, no `lang`/`dir` attribute (the document is `lang="en"`), and no Arabic font. Representative hot spots:

- `src/App.tsx` — 40+ strings (toasts, banners, welcome text).
- `src/components/Navigation.tsx:53-70` — all 17 nav labels, plus "More", "Manager & Admin Tools", "Close".
- `src/components/TeamScreen.tsx` — every label, role option, and validation message.
- `src/components/ManageScreen.tsx`, `WorkforceScreen.tsx`, `DashboardScreen.tsx`, `AutoOrderScreen.tsx`, `MLStockPredictionScreen.tsx`, `SuppliersScreen.tsx`, `WasteScreen.tsx`, `StockCountScreen.tsx`, `StockInScreen.tsx`, `TakeItemsScreen.tsx`, `HistoryScreen.tsx`, `SmartInventoryAuditScreen.tsx`, `BranchTransferScreen.tsx`, `ExcelTemplateHub.tsx`, `LicenseScreen.tsx`, `UpgradeModal.tsx`, `LandingPage.tsx`, `InvitesPanel.tsx`, `InviteScreen.tsx`, `SuperAdminPortal.tsx`, `NotificationSettingsModal.tsx`, `PendingSyncModal.tsx`, `OfflineSyncModal.tsx`, `PrintLabelsModal.tsx`, `AddItemModal.tsx`, `CameraScannerModal.tsx`, `AuditLogPanel.tsx`, `Toast.tsx`, `PWAInstallButton.tsx`, `ShiftControl.tsx`.
- **Server-side** English only: every `HttpError` message, the verification landing page, the invite emails, the payroll CSV header row, and the PDF/Excel exports.
- `src/services/pdfReportService.ts` and `src/services/excelService.ts` emit English-only PDFs/Excel.

## D. Security gaps

| # | Severity | Finding |
|---|---|---|
| D1 | Critical | **No server-side role check on the "plan" surface.** `GET /api/tenant/entitlements` returns plan name, billing status, trial dates, limits and usage to *any* session belonging to the tenant — including `staff`. |
| D2 | Critical | **No server-side role check on the plan *list* inside the app** (`UpgradeModal` is fed by the public `GET /api/plans` plus `entitlements`), and the client renders it for every role. |
| D3 | High | **Verification state is exposed to employees** in the app shell (banner + resend button), and the account-level resend endpoint `/api/auth/resend-verification` accepts `staff`/`teamlead`/`manager` sessions. |
| D4 | High | **`/api/tenant/lookup` is public and returns billing fields** (see A4). |
| D5 | High | **`GET /api/tenants` returns owner contact + billing fields to staff** (see A5). |
| D6 | Medium | **No URL-level route guard.** There is no 403 surface; the app has no router, so "typing the URL" currently lands on the default view instead of being rejected. |
| D7 | Medium | **Missing `Content-Security-Policy`.** `public/_headers` sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`, but no CSP. |
| D8 | Medium | **`Permissions-Policy` disables `geolocation`**, which blocks the planned QR geofence (Phase 3) and must be relaxed to `self`. |
| D9 | Medium | **No `Content-Security-Policy` for `connect-src`/`worker-src`**, and the service worker is not versioned against the app build, so a stale SW can serve an old shell. |
| D10 | Low | `licenseService.ts` embeds a client-side `SECRET_KEY`/master salt. It is a demo/licence-file helper, but it is presented as a security control. |
| D11 | Low | No 2FA for Owner/Manager (TOTP exists only for `platform_admin`), no CSRF token beyond the same-origin check (which is adequate but untested for `DELETE`/PATCH). |

## E. Positive findings (keep)

- Passwords/PINs use PBKDF2-SHA256 100k iterations with per-record salt; PIN lookup uses HMAC-SHA256 with a pepper. Good.
- Sessions are `HttpOnly; Secure; SameSite=Strict` with hashed tokens and server-side expiry. Good.
- All mutating endpoints call `requireSameOrigin` and validate `Origin` + `Sec-Fetch-Site`. Good.
- `requireTenantRole` / `requireTenantAccess` enforce tenant scoping on every workforce route. Good.
- Every write is audited into `audit_events`; corrections additionally land in `employee_time_audit`. Good.
- CSV export escapes leading `=+-@` to prevent spreadsheet formula injection. Good.
- `readJson` caps request bodies. Good.
- PIN lockout (5 attempts / 15 min) exists on the invite login path.
- `npm test` runs a real D1 emulation (`node:sqlite`) through all 11 migrations.

---

## Remediation plan

**Phase 1 — bugs & permissions** (this work)
1. Employee email verification: new `employee_email_verifications` table, token generation/expiry, per-recipient resend rate limiting, Owner/Manager-only status + resend, server-side 403 for employees, bilingual success/failure pages.
2. Plan/billing/license restricted to the Owner; `GET /api/tenant/entitlements` → 403 for non-Owner; employee/manager sessions get redacted tenant payloads; URL route guard that renders a 403 screen.
3. One permission matrix in `shared/permissions.ts`, consumed by the API middleware and the UI guards.

**Phase 2 — design system, mobile-first, i18n, PWA**
**Phase 3 — QR attendance, working hours/overtime, scheduling**
**Phase 4 — smart features (scope to be confirmed)**
