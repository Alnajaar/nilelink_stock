-- 0028: Supermarket working-hours source, schedule markers and review workflows.
-- Additive only: existing rows are not rewritten and no append-only ledger is touched.
ALTER TABLE time_entries ADD COLUMN clock_source TEXT CHECK (clock_source IN ('web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch'));
ALTER TABLE time_entries ADD COLUMN schedule_id TEXT;
ALTER TABLE time_entries ADD COLUMN scheduled_start TEXT;
ALTER TABLE time_entries ADD COLUMN scheduled_end TEXT;
ALTER TABLE time_entries ADD COLUMN late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0);
ALTER TABLE time_entries ADD COLUMN early_minutes INTEGER NOT NULL DEFAULT 0 CHECK (early_minutes >= 0);

CREATE TABLE IF NOT EXISTS workforce_schedules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT,
  employee_id TEXT,
  name TEXT NOT NULL,
  days_json TEXT NOT NULL DEFAULT '[]',
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  color TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  effective_date TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workforce_schedules_tenant_idx
  ON workforce_schedules (tenant_id, branch_id, active);
CREATE INDEX IF NOT EXISTS workforce_schedules_employee_idx
  ON workforce_schedules (tenant_id, employee_id, effective_date);
CREATE INDEX IF NOT EXISTS workforce_schedules_date_idx
  ON workforce_schedules (tenant_id, effective_date);

CREATE TABLE IF NOT EXISTS workforce_shift_swaps (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT,
  schedule_id TEXT NOT NULL,
  from_employee_id TEXT NOT NULL,
  to_employee_id TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workforce_shift_swaps_tenant_idx
  ON workforce_shift_swaps (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS workforce_shift_swaps_employee_idx
  ON workforce_shift_swaps (tenant_id, from_employee_id, effective_date);

CREATE TABLE IF NOT EXISTS workforce_time_reviews (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT,
  employee_id TEXT NOT NULL,
  entry_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('missed_clock_in', 'missed_clock_out', 'correction')),
  clock_in TEXT NOT NULL,
  clock_out TEXT NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workforce_time_reviews_queue_idx
  ON workforce_time_reviews (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS workforce_time_reviews_employee_idx
  ON workforce_time_reviews (tenant_id, employee_id, created_at DESC);
