-- Entitlements, plan-tied trials, and employee invite links.

-- Plans gain structured feature flags plus a numeric employee cap.
ALTER TABLE plans ADD COLUMN entitlements_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE plans ADD COLUMN max_employees INTEGER NOT NULL DEFAULT 3;

-- Tenants gain explicit trial bookkeeping and optional grandfathering.
ALTER TABLE tenants ADD COLUMN trial_start TEXT;
ALTER TABLE tenants ADD COLUMN trial_end TEXT;
ALTER TABLE tenants ADD COLUMN grandfathered INTEGER NOT NULL DEFAULT 0 CHECK (grandfathered IN (0, 1));
ALTER TABLE tenants ADD COLUMN plan_snapshot_json TEXT;

-- Employees gain per-employee permissions plus PIN lockout state.
ALTER TABLE employees ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE employees ADD COLUMN failed_pin_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE employees ADD COLUMN pin_locked_until TEXT;

-- Single-use, revocable, regenerable invite links (token is never stored in plaintext).
CREATE TABLE employee_invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id TEXT,
  invite_name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'manager', 'teamlead', 'staff')),
  expires_at TEXT NOT NULL,
  requires_setup INTEGER NOT NULL DEFAULT 1 CHECK (requires_setup IN (0, 1)),
  used_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX employee_invites_tenant_idx ON employee_invites(tenant_id, created_at);

-- Platform-wide audit trail for plan and client administration.
CREATE TABLE admin_audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX admin_audit_log_created_idx ON admin_audit_log(created_at);

-- Seed entitlements for the three default plans.
UPDATE plans SET max_employees = 3, entitlements_json = '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"timesheets":true,"ai_forecast":false,"waste_audit":false,"auto_order":false,"pdf_export":false,"excel_export":false,"branch_transfer":false,"api_access":false},"limits":{"max_items":150,"max_employees":3,"max_branches":1,"max_terminals":2}}' WHERE id = 'plan-starter';
UPDATE plans SET max_employees = 10, entitlements_json = '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"timesheets":true,"branch_transfer":false,"api_access":false},"limits":{"max_items":750,"max_employees":10,"max_branches":2,"max_terminals":6}}' WHERE id = 'plan-pro';
UPDATE plans SET max_employees = 50, entitlements_json = '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"timesheets":true,"branch_transfer":true,"api_access":true},"limits":{"max_items":5000,"max_employees":50,"max_branches":10,"max_terminals":25}}' WHERE id = 'plan-enterprise';

-- Backfill trial bookkeeping for tenants still inside their opening trial window.
UPDATE tenants SET trial_start = created_at, trial_end = COALESCE(paid_until, created_at)
WHERE status = 'TRIAL' AND trial_end IS NULL;
