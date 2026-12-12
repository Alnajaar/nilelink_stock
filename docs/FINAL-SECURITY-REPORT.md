# NileLink Production Security and POS Acceptance Report

Audit date: 2026-12-12

## 1. Security audit summary

Scope: React/TypeScript frontend, Cloudflare Pages Functions, D1-backed API routes, Hostinger PHP parity backend, POS transaction flows, authentication, authorization, migrations, receipt printing, PWA/offline state, dependencies, and local build/release configuration.

Evidence limits: this is a repository and local-build assessment. No live Cloudflare account, remote D1 database, production DNS/WAF, backup/restore target, or production secrets were inspected or changed.

## 2. Vulnerability register

| Severity | Finding | Affected component | Remediation / residual risk |
|---|---|---|---|
| Critical | Live infrastructure and backups are unknown | Cloudflare Pages/D1, DNS, R2, secrets, restore process | Not present locally. No production approval until live settings and restore are verified. |
| High | Remote deployment provenance is not established | Deployment and production database | Manual Direct Upload workflow exists, but no live deployment was queried. |
| High | Backup restore was not performed for this audit | Database disaster recovery | An executable migration/backup design can be tested locally only. A controlled restore in staging is still required. |
| Medium | Some adjacent management workflows remain browser-storage backed | Purchasing, branch operations and other non-POS records | Not durable cross-device records until server-backed migrations and APIs are complete. |
| Medium | Full variant/merchandising model is incomplete | Product/category/POS catalog | POS supports one-unit/multi-category flows and weight items, but parent variants, scheduled prices and branch-specific prices require follow-up. |
| Low | Main bundle and PDF modules produce build-size warnings | Frontend build | No failed build, but bundle splitting can reduce loading cost. |

## 3. Fixes implemented and verified

- Server-side POS operations use signed PIN sessions, tenant/branch validation, role/permission checks, integer minor-unit money math, replay protection and append-only refund/ledger patterns.
- Password and PIN handling use salted PBKDF2/password hashing and keyed HMAC PIN lookup patterns.
- Super Admin MFA is required outside explicitly unsafe local bypasses.
- Session, same-origin, CORS, security-header, JSON-body-limit and CSRF-oriented origin checks are implemented and covered by tests.
- POS receipt auto-print, paper width selection, thermal receipt output and receipt QR/barcode presentation are implemented.
- Employee PIN lockout and role restrictions are implemented in the POS API and tested.
- Sales, discounts, refunds, split payments, cash movements and stock updates are tested with integer-only calculations.
- The POS received a touchscreen PIN keypad with auto-unlock for 6-digit PINs and 8-digit fallback behavior.
- Desktop POS now uses a left category rail, center product workspace and right cart workspace.
- Mobile checkout now opens as a full-screen focused payment interface with large payment method cards.
- Clear-cart is a confirmed destructive action.
- English and Arabic locale coverage passed with matching keys and placeholders.

## 4. Security testing results

Verified locally:

- Full unit/API suite baseline: 107 passing, 1 workerd environment test skipped.
- POS HTTP suite: passed locally, including replay, discount, refund, settings, cash drawer and register flows.
- Password, HMAC, TOTP, same-origin and bounded-JSON tests: passing.
- Migration idempotency tests: passing.
- Production build: passing.
- i18n parity: 3851 matching English/Arabic keys.
- A representative Playwright POS EN/1280 checkout test: passing after PIN auto-login compatibility repair.

Not verified:

- Live Cloudflare WAF/rate-limit behavior.
- Remote D1 migration state and least-privilege credentials.
- Production backup and controlled restore.
- Production DNS/TLS/CORS/deployment provenance.
- Live secret inventory and credential rotation.
- Real thermal-printer hardware and silent kiosk printing.

## 5. Infrastructure review

Repository evidence confirms Cloudflare Pages Direct Upload packaging, D1 bindings and a manual deployment workflow. Security headers, CSP, permissions policy and route manifests exist in source. Live Pages settings and deployed bindings remain external gates.

Hostinger PHP parity has corresponding security, rate-limit, session and POS handlers, but live Hostinger deployment smoke and database migration state are not verified by this audit.

## 6. Remaining risks

- No live production security test or penetration test was performed.
- MFA for ordinary privileged business accounts remains architecture-dependent and is not equivalent to the verified Super Admin TOTP gate.
- Live payment credentials, if any, and secret rotation are not evidenced.
- Browser-storage-backed adjacent modules can be lost or diverge unless synchronized to server-backed APIs.
- Branch and customer workflows need broader production integration tests before being described as complete.
- Malware scanning for image/document uploads and production object-storage lifecycle controls require dedicated infrastructure verification.

## 7. Production readiness decision

**NOT APPROVED FOR PRODUCTION**

Reason: unresolved external infrastructure, backup/restore and live deployment acceptance gates remain. This decision does not assert that the local implementation is insecure; it states that public-launch acceptance cannot be claimed without the live evidence listed above.

## 8. Final checklist

| Requirement | Status | Evidence |
|---|---|---|
| Secure authentication | PARTIAL | Local password/PIN/TOTP/session tests pass; live account and session review remains. |
| Authorization and role security | PASS | Shared permissions and POS/tenant tests pass locally. |
| Business isolation | PASS | Tenant-scoped POS and inventory tests pass locally. Live cross-tenant audit remains. |
| SQL injection protection | PASS | Parameterized database paths and malformed/request tests pass locally. |
| XSS protection | PARTIAL | CSP/security headers and React rendering; no live security scan. |
| CSRF protection | PASS | Same-origin and mutation-origin protections pass source/tests. |
| POS server-side price integrity | PASS | Integer POS math and replay/discount tests pass. |
| Refund authorization | PASS | Manager/PIN/refund tests pass locally. |
| Stock transaction consistency | PASS | POS ledger and stock tests pass locally. |
| File upload security | PARTIAL | Image validation exists; malware scanning and signed private object delivery are not verified. |
| Excel formula injection protection | PARTIAL | Export escaping and import validation exist; oversized/live-malicious workbook acceptance is not fully verified. |
| Database permissions | FAIL | Live database credential least privilege was not inspected. |
| Secrets | PARTIAL | Source/config checks and dist scan pass; live secret inventory/rotation was not performed. |
| HTTPS and security headers | PARTIAL | Source and local verification pass; live TLS/DNS/WAF settings unknown. |
| Backups | FAIL | No restore test was performed. |
| Audit logging | PASS | Security/POS audit events and tests exist locally. |
| Dependency scan | PARTIAL | Repository scripts/test evidence exist, but no live rescan result is guaranteed after this change. |
| Static security scan | PARTIAL | Local build and tests pass; Snyk tool was unavailable in this session. |
| Authorization tests | PASS | POS, PIN, role and tenant tests pass locally. |
| Deployment protection | PARTIAL | Manual protected workflow exists; live environment approval is unverified. |
| Rollback procedure | PARTIAL | Release scripts/documentation exist; live rollback was not exercised. |

Residual risk: public launch should remain blocked until the FAIL items become PASS and the live PARTIAL infrastructure checks are evidenced.
