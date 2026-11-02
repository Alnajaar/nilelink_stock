-- 0014: subscription license codes, renewal requests, invoices and support.
--
-- Activation codes are stored as SHA-256 hashes only; the plaintext code is
-- shown once to the platform admin (and optionally emailed to the owner).
-- Reversible with the DROP statements at the bottom of this file.

ALTER TABLE plans ADD COLUMN term_discounts_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS license_codes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  term_months INTEGER NOT NULL CHECK (term_months > 0),
  amount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL,
  issued_by TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT,
  revoked_at TEXT,
  emailed_to TEXT,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_license_codes_tenant
  ON license_codes (tenant_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS renewal_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  term_months INTEGER NOT NULL CHECK (term_months > 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_renewal_requests_status
  ON renewal_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS tenant_invoices (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  plan_id TEXT,
  term_months INTEGER,
  status TEXT NOT NULL CHECK (status IN ('paid', 'pending', 'void')),
  issued_at TEXT NOT NULL,
  paid_at TEXT,
  note TEXT,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_tenant_invoices_tenant
  ON tenant_invoices (tenant_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  ticket_number TEXT NOT NULL UNIQUE,
  tenant_id TEXT,
  user_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'replied', 'closed')),
  locale TEXT NOT NULL DEFAULT 'en',
  app_version TEXT,
  role TEXT,
  branch TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON support_tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_ticket_replies (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  author_id TEXT,
  author_role TEXT NOT NULL CHECK (author_role IN ('user', 'platform')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_replies_ticket
  ON support_ticket_replies (ticket_id, created_at ASC);

-- Rollback (run manually when reverting this migration):
--   DROP TABLE IF EXISTS support_ticket_replies;
--   DROP TABLE IF EXISTS support_tickets;
--   DROP TABLE IF EXISTS tenant_invoices;
--   DROP TABLE IF EXISTS renewal_requests;
--   DROP TABLE IF EXISTS license_codes;
--   ALTER TABLE plans DROP COLUMN term_discounts_json;
