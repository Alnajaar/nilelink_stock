# Architecture Decision: shared business-type registry and server-enforced permission model

## Decision

1. The single source of truth for tenant behavior is the shared business-type registry in `src/businessTypes.ts` plus the permission matrix in `shared/permissions.ts`.
2. The client is responsible for presenting the right experience and route gating, but the server remains the source of truth for any money, PIN, role, and tenant-isolation checks.
3. Existing businesses remain on their current type unless they are explicitly migrated. A missing or legacy `businessType` resolves to the coffee-shop default, which preserves old cafe/restaurant residents without visible change.

## Source of truth for sales, stock, shifts, permissions

- Sales and stock movement remain local-first in the current codebase, but all mutations should be recorded through a single canonical sync/path model.
- The registry decides which modules are available for a tenant (`stock`, `pos`, `cash_drawer`, etc.), while the permission matrix decides which roles may act on a given module and screen.
- Shift and money data should be append-only and tenant-scoped. The current UI can snapshot them locally, but the server should own final validation.

## Server enforcement checks that must exist before production POS release

- PIN or access-code validation must happen on the server for every cashier session and register open/close action.
- Every sale mutation must be tenant-scoped and verified against the current register and cashier session.
- Manager overrides must be signed and logged, not only masked by client-only conditionals.
- Closing a register or printing a Z-report must be immutable once posted, with idempotency keys to prevent duplicate cash-out actions.

## Multi-register sync design

- Use a UUID per sale and per register event.
- Each device keeps a per-register sequence number; the server accepts append-only entries and rejects duplicate client-generated IDs.
- The sync endpoint should be idempotent by `saleId` and `registerId` and should return the canonical server state to the client after each batch.
- The local queue stays until the server confirms the write; the app never silently drops a queued sale.

## Reversible migration plan

- Add `businessType` to tenant records with a safe default for older tenants.
- Add `branchTypeOverrides` for use where a single organization has mixed business types by branch.
- Keep the migration reversible by treating the old value as a fallback and by not rewriting historical stock log semantics.