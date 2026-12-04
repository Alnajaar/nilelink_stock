# Supermarket POS Audit

Audit date: 2026-12-04

## Scope and architecture

This audit covers the current supermarket-specific dashboard, point of sale, product/category entry, inventory, sales history, imports, purchasing, workforce and branch workflows. It is based on the React/TypeScript source, Cloudflare Pages Functions/D1 handlers, migrations, and the focused browser tests listed below. It is not a production penetration test or a deployment acceptance run.

The app remains a React 19 + TypeScript SPA backed by Cloudflare Pages Functions and D1. The till has server-side POS endpoints and an offline outbox; local inventory and several adjacent management workflows still use browser storage. No Firebase, blockchain, payment gateway, schema migration, or deployment was introduced.

## Verified capabilities

| Area | Status | Evidence / boundary |
|---|---|---|
| POS checkout | Implemented and tested | PIN sessions, register open/close, barcode/search, cart quantities, tax and discount calculations, split payments, cash change, holds, voids, refunds, manager overrides, receipts, cash movements, and Z reports. Critical sales are handled by the POS API and ledger. |
| Sales history | Implemented and tested | Date/search/filter/pagination, receipt detail and reprint logging, refund entry, and spreadsheet/PDF export exist for supermarket sales. |
| Owner dashboard | Implemented and tested, limited scope | Reads real POS dashboard API data, handles loading/error/empty states, refreshes periodically, and redacts cashier data. Current data is operational/day-focused, not a full accounting or configurable analytics center. |
| Inventory | Implemented, mixed persistence | Supermarket catalog search/pagination, receiving, counts, waste, variance, batches/expiry, and supplier price history have server-backed inventory API paths. The wider stock screens also use the local cache/outbox. |
| Products | Partially implemented | Product creation supports name, category, unit, barcode/SKU, stock thresholds, cost, supplier, and image. This change adds a validated supermarket selling price, stored as integer minor units. Existing product entry does not cover the full requested merchandising, variant, multi-barcode, scheduled pricing, or branch-price model. |
| Product/category images | Implemented with storage caveat | Product image processing/upload selection and category image/color/Arabic name/sort order are present. Images are stored as validated data URLs in current flows; there is no dedicated object-storage lifecycle, crop editor, or multi-image gallery. |
| Categories | Partially implemented | Tenant categories can be created, edited, sorted, assigned a color, Arabic name, and image; POS filters use the metadata. Parent/subcategory hierarchy, icon library, activation/POS visibility controls, and custom layout management are not present. |
| Excel import/export | Partially implemented | XLSX/XLS/CSV file selection, parse, preview, confirm import, template download, and catalog export exist. The workflow does not provide column mapping, row-level correction/error download, safe match/update modes, product-image URL import, or background/chunked processing. Do not treat it as a tested thousands-row import pipeline. |
| Workforce | Partially implemented | Team, role/permission checks, invitations, schedules, timekeeping, and manager review exist. Payroll calculations, statutory deductions, and a complete configurable role editor are not established by this audit. |
| Offline till | Implemented in existing code/tests | Durable held carts, receipt snapshots, outbox states, idempotent sync, and reconnect paths exist. Offline transaction recovery/conflict behavior should continue to be tested against production-like service-worker/browser conditions. |

## Incomplete or absent modules

| Requested capability | Current finding |
|---|---|
| Durable purchasing | Suppliers and auto-order/purchase-order screens exist, but purchase orders are saved through browser `StorageService`; no durable supplier invoice/payment ledger or confirmed goods-receiving workflow was found in the current API path. Do not rely on these as cross-device records. |
| Multi-branch operations | Branch selection and a transfer UI exist, but branch transfers use local storage and the navigation hides transfer in production. Independent branch inventory/prices, durable transfer acceptance, and consolidated branch reporting are not established. |
| Customers and loyalty | **Implemented as a management slice:** tenant-scoped customer records, loyalty numbers, points and credit balances via `0034_supermarket_management.sql` and `/api/supermarket/customers`. POS customer purchase history and server-side point redemption are not yet linked transactionally. |
| Promotions and coupons | **Implemented as a management slice:** tenant-scoped coupon/promotion records and scheduled dates/usage limits via `0034_supermarket_management.sql` and `/api/supermarket/promotions`. Automatic POS coupon resolution/redemption and campaign-product rules remain follow-up work. |
| Finance and expenses | **Partially implemented:** expense CRUD and report summary data exist through `0034_supermarket_management.sql` and `/api/supermarket/expenses`. Supplier payable/payments, COGS and net-profit accounting are not complete. Dashboard revenue must not be interpreted as net profit. |
| Unified reports center | **Implemented as a reporting summary slice:** `/api/supermarket/reports/summary`, report snapshot storage and the owner Reports screen exist. Full PDF/Excel export, purchasing/branch/employee distributions and accounting views remain follow-up work. |
| Full retail product model | No parent/variant catalog workflow, customer-specific pricing, scheduled/promotion prices, price-history editor, product-size/color dimensions, or batch-aware POS selection is established by this audit. |
| Production readiness | No deployment or production data/migration changes were made. Release still requires the repository's Preview backup/restore, migration, authenticated smoke-test, and deployment checklist. |

## Changes made in this task

- Added a supermarket selling-price field to product creation, with non-negative decimal validation and comma/period decimal input converted to integer minor units.
- Preserved `sellPriceMinor` in the `StockItem` built by the app so the POS can use newly entered prices.
- Improved POS category discovery using saved category color/image and product counts, with larger touch targets and accessible selected state.
- Improved mobile till header layout and added a persistent cart total/checkout affordance; moved stock exceptions ahead of secondary dashboard metrics on mobile.
- Added English/Arabic price copy and focused regression assertions.
- No database migrations or API contracts changed.

## Validation

- Combined focused run of `pos-item-images.spec.ts`, `category-customization.spec.ts`, `pos-dashboard.spec.ts`, and `pos.spec.ts`: 86 scenarios passed (4 + 2 + 16 + 64).
- The product form test verifies local saved price serialization to 425 minor units. It does not prove a newly created item is committed to the POS server catalog in the same E2E session because the local inventory fixture and POS test database are separate.
- `npm run lint`: passed.
- `npm run build`: passed. Existing warnings remain for the large main bundle and jsPDF/jsPDF-AutoTable modules imported both statically and dynamically.
- Snyk code scan was unavailable in the current tool session.

## Overall assessment

The supermarket till and inventory foundations are real and tested; the platform is not yet a complete supermarket ERP. The highest-risk gaps before daily multi-branch use are durable product/purchasing writes across devices, branch-level data isolation and transfer persistence, and absent customer, promotions, expense/accounting, and comprehensive reporting workflows. Build those as separate server-backed stages with migrations, tenant/branch authorization, idempotency, and tests rather than presenting local-only screens as durable business records.