ALTER TABLE time_entries ADD COLUMN overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0);
ALTER TABLE time_entries ADD COLUMN overtime_status TEXT NOT NULL DEFAULT 'none' CHECK (overtime_status IN ('none', 'requested', 'approved', 'rejected'));
ALTER TABLE time_entries ADD COLUMN overtime_requested_at TEXT;
ALTER TABLE time_entries ADD COLUMN overtime_reviewed_by TEXT;
ALTER TABLE time_entries ADD COLUMN overtime_reviewed_at TEXT;
