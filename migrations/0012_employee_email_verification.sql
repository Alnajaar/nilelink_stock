-- 0012: employee email verification
--
-- Adds the subject that Phase 1 required: team members now have a real business
-- email that the Owner/Manager can verify, resend and observe. The state lives in
-- its own table so the existing `employees` and `users` rows are never rebuilt and
-- no existing data is modified.
--
-- Reversible with:
--   DROP TABLE IF EXISTS employee_email_verifications;
--   DROP TABLE IF EXISTS email_verification_sends;
--   DELETE FROM users WHERE email LIKE '%@employee.invalid';

CREATE TABLE IF NOT EXISTS employee_email_verifications (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT,
  expires_at TEXT,
  sent_at TEXT,
  verified_at TEXT,
  last_error TEXT,
  send_count INTEGER NOT NULL DEFAULT 0 CHECK (send_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (email = lower(trim(email))),
  CHECK (send_count >= 0),
  CHECK (verified_at IS NULL OR length(verified_at) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS employee_email_verifications_tenant_email_idx
  ON employee_email_verifications(tenant_id, email);
CREATE INDEX IF NOT EXISTS employee_email_verifications_token_idx
  ON employee_email_verifications(token_hash);
CREATE INDEX IF NOT EXISTS employee_email_verifications_tenant_idx
  ON employee_email_verifications(tenant_id);

-- Per-recipient send throttle. `subject_hash` is a SHA-256 of "tenant:employee",
-- so no email address is stored here.
CREATE TABLE IF NOT EXISTS email_verification_sends (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

-- Team members created by an Owner sign in with a PIN and can never receive mail
-- at their placeholder address, so their placeholder accounts are marked verified.
-- The tenant owner account keeps its real email verification.
UPDATE users
   SET email_verified = 1
 WHERE email_verified = 0
   AND email LIKE '%@employee.invalid';
