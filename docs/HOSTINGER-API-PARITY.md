# Hostinger API parity

This matrix compares the native PHP handlers in `hostinger/src/Api/` with the Cloudflare front controller in `functions/api/[[route]].ts` and the client calls in `src/services/apiService.ts`. Routes owned by other port workstreams are listed for completeness but implemented by their assigned handlers.

## H6 route matrix

| Cloudflare route | PHP handler | Auth / scope | Response shape | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/tenant/billing?tenantId=` | `TenantHandler` | Session, `plan.view`, tenant scoped | `success`, `billing.invoices`, `billing.codes`, `billing.renewalRequests` | `tenantId` defaults to the session tenant; platform admins may query any tenant. |
| `POST /api/tenant/activate-code` | `TenantHandler` | Same-origin, session, `plan.view`, session tenant | `success`, `planId`, `paidUntil`, `invoiceId` | Verifies `LICENSE_SIGNING_SECRET` signature, tenant binding, single use, revocation, expiry, and plan existence. |
| `POST /api/tenant/renewal-request` | `TenantHandler` | Same-origin, session, `plan.view`, session tenant | `success`, `requestId` (201) | `termMonths` 1–1200; plan must exist. |
| `GET /api/support/tickets` | `SupportHandler` | Session | `success`, `tickets[]`, `supportEmail` | Scoped to `user_id`; replies embedded per ticket. |
| `POST /api/support/tickets` | `SupportHandler` | Same-origin, session | `success`, `ticket.id`, `ticket.ticketNumber`, `emailSent` (201) | Category allow-list, subject/message length limits, optional Resend acknowledgement. |
| `POST /api/support/tickets/{id}/replies` | `SupportHandler` | Same-origin, session, ticket owner or platform admin | `success` (201) | Closed tickets reject replies. |
| `GET /api/superadmin/license-codes` | `SuperAdminHandler` | Same-origin not needed, platform admin | `success`, `codes[]` | Hash and full code are never returned in list responses. |
| `POST /api/superadmin/license-codes` | `SuperAdminHandler` | Same-origin, platform admin | `success`, `code{id,code,hint,expiresAt,amountMinor,currency,emailSent}` (201) | Full code is returned once; only hash/hint are stored. |
| `POST /api/superadmin/license-codes/{id}/revoke` | `SuperAdminHandler` | Same-origin, platform admin | `success` | Used codes cannot be revoked. |
| `GET /api/superadmin/renewal-requests` | `SuperAdminHandler` | Platform admin | `success`, `requests[]` | Pending requests sort first. |
| `POST /api/superadmin/renewal-requests/{id}/resolve` | `SuperAdminHandler` | Same-origin, platform admin | `success` or `success`, `code`, `expiresAt`, `amountMinor`, `emailSent` | Approval issues a signed code and a pending invoice in one transaction. |
| `GET /api/superadmin/support-tickets` | `SuperAdminHandler` | Platform admin | `success`, `tickets[]` | Includes tenant/contact metadata and replies. |
| `POST /api/superadmin/support-tickets/{id}/reply` | `SuperAdminHandler` | Same-origin, platform admin | `success` (201) | Adds a `platform` reply and sets status `replied`. |
| `POST /api/superadmin/support-tickets/{id}/status` | `SuperAdminHandler` | Same-origin, platform admin | `success` | Status is `open`, `replied`, or `closed`. |
| `GET /api/superadmin/audit` | `SuperAdminHandler` | Platform admin | `success`, `entries[]` | `limit` clamped to 1–500, default 100; details scrubbed. |
| `GET /api/superadmin/analytics` | `SuperAdminHandler` | Platform admin | `success`, `analytics{totalTenants,activeTenants,monthlyRecurringRevenueMinor}` | Present in the Cloudflare controller but not currently used by `apiService.ts`. |

There are no `/api/admin/*` routes in `functions/api/[[route]].ts`. `AdminHandler` therefore registers no route; tenant updates stay in H2 (`/api/tenants/{id}` PUT) and platform administration stays under `/api/superadmin/*`.

## Routes owned elsewhere

| Owner | Paths | PHP handler |
| --- | --- | --- |
| H2 | `/api/auth/*`, `/api/me/preferences`, `/api/invite/*`, `/api/plans*`, `/api/content*`, `/api/tenants` (list), `/api/tenant/lookup`, `/api/tenant/entitlements`, `/api/tenants/{id}` PUT | `AuthHandler`, `PublicHandler`, and H2 tenant routes |
| H3 | `/api/inventory*`, `/api/sync` | `InventoryHandler` |
| H4 | `/api/pos*` | `PosHandler` |
| H5 | `/api/workforce*` | `WorkforceHandler` |

## JSON and storage parity

- All responses keep the Cloudflare `success` flag where the Cloudflare route has one. Errors use `ApiResult::error()` with the same error codes (`owner_only_billing`, `workspace_forbidden`, `invalid_activation_code`, `support_ticket_forbidden`, `invalid_reply`, `action_not_allowed`, and so on).
- MySQL columns use the same names as the D1 schema after aliasing to camelCase response keys. Money is cast to integer minor units; `termMonths`, `totalTenants`, and similar counters are integers.
- `license_codes` stores `code_hash` and `code_hint`, never the code. Activation compares the hash and verifies the HMAC before any state change.
- Audit rows are written to `audit_events` and `admin_audit_log` with the same action names as Cloudflare (`billing.code_redeemed`, `billing.renewal_approved`, `support.ticket_created`, etc.).

## Limitations and deliberate differences

1. **No Cloudflare bindings.** D1, KV, R2, and Workers secrets are replaced by MySQL tables, local files, and Hostinger environment variables. `wrangler.toml` and `migrations/` are not used by the PHP runtime.
2. **Mail.** Support acknowledgements and license-code delivery use Resend only when `RESEND_API_KEY` and `MAIL_FROM` are configured and outbound HTTPS is available. Otherwise `emailSent` is `false`; ticket creation and code issuance still succeed, matching Cloudflare's non-blocking delivery behavior.
3. **Local fixture fallback.** H6 GET endpoints can return empty fixture-shaped data only when `Config::devAuthBypassEnabled()` and `Connection::isConfigured()` is false. H6 writes fail with `503 database_not_configured` in that mode. No `/api/e2e/*` route is compiled into `api.php`.
4. **Rate limits.** Cloudflare does not apply route-level limits to these endpoints. The PHP port adds bounded `rate_limits` entries for activation, support ticket creation, and license issuance; exceeding them returns HTTP 429 with a fixed error code.
5. **Discount rounding.** Cloudflare computes term totals with JavaScript floating-point percentages. The PHP port converts the configured percentage to integer basis points and rounds once in integer arithmetic. Results match for whole or two-decimal percentages; a fractional percentage with more than two decimals may differ by one minor unit.
6. **Superadmin analytics.** Implemented for parity with the Cloudflare controller even though the current `apiService.ts` does not call it.
7. **No secrets in logs.** Errors and audits carry fixed codes and scrubbed details. The license code itself is returned only in the issuance/resolution response and is not written to an audit row.
8. **Scope boundary.** This document does not change Cloudflare behavior or any H2/H3/H4/H5 endpoint contract. The frontend continues to use the same `apiService.ts` base URL; deployment chooses which backend serves `/api`.
