-- 0023_preview_schema_reconciliation.sql
-- Forward-only migration that adds the billing-support schema that the
-- application expects. All historic migration IDs (0013–0015) are left
-- untouched, so the ledger will simply append this file as id 23.

-----------------------------------------------------------------
-- 1.  Add the JSON column to the `plans` table
-----------------------------------------------------------------
-- The code that reads this column (`functions/api/plans.ts`) does
--   JSON.parse(row.term_discounts_json ?? '{}')
-- and writes it with `JSON.stringify(value)` (no surrounding brackets).
-- Therefore the safest default is the empty object literal '{}'.
-- Already added in 0014_billing_support.sql
-- ALTER TABLE plans
--   ADD COLUMN term_discounts_json TEXT NOT NULL DEFAULT '{}';

-----------------------------------------------------------------
-- 2.  Create the licensing / subscription tables
-----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS license_codes (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  plan_id      TEXT NOT NULL,
  term_months  INTEGER NOT NULL CHECK (term_months > 0),
  amount_minor INTEGER NOT NULL DEFAULT 0,
  currency     TEXT NOT NULL DEFAULT 'USD',
  code_hash    TEXT NOT NULL UNIQUE,
  code_hint    TEXT NOT NULL,
  issued_by    TEXT NOT NULL,
  issued_at    TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  used_by      TEXT,
  revoked_at   TEXT,
  emailed_to   TEXT,
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_license_codes_tenant
  ON license_codes (tenant_id, issued_at DESC);

-----------------------------------------------------------------
-- 3.  Renewal request table
-----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS renewal_requests (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  plan_id      TEXT NOT NULL,
  term_months  INTEGER NOT NULL CHECK (term_months > 0),
  status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected','cancelled')),
  note         TEXT,
  created_at   TEXT NOT NULL,
  resolved_at  TEXT,
  resolved_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_renewal_requests_status
  ON renewal_requests (status, created_at DESC);

-----------------------------------------------------------------
-- 4.  Tenant invoice table
-----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenant_invoices (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency     TEXT NOT NULL,
  plan_id      TEXT,
  term_months  INTEGER,
  status       TEXT NOT NULL CHECK (status IN ('paid','pending','void')),
  issued_at    TEXT NOT NULL,
  paid_at      TEXT,
  note         TEXT,
  created_by   TEXT
);
CREATE INDEX IF NOT EXISTS idx_tenant_invoices_tenant
  ON tenant_invoices (tenant_id, issued_at DESC);

-----------------------------------------------------------------
-- 5.  Support-ticket tables (with proper FK)
-----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS support_tickets (
  id           TEXT PRIMARY KEY,
  ticket_number TEXT NOT NULL UNIQUE,
  tenant_id    TEXT,
  user_id      TEXT,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  category     TEXT NOT NULL,
  subject      TEXT NOT NULL,
  message      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open','replied','closed')),
  locale       TEXT NOT NULL DEFAULT 'en',
  app_version  TEXT,
  role         TEXT,
  branch       TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON support_tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_replies (
  id          TEXT PRIMARY KEY,
  ticket_id   TEXT NOT NULL,
  author_id   TEXT,
  author_role TEXT NOT NULL CHECK (author_role IN ('user','platform')),
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_support_ticket_replies_ticket
  ON support_ticket_replies (ticket_id, created_at ASC);
