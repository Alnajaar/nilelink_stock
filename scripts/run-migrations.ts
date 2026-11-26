// scripts/run-migrations.ts
/**
 * Migration helper that adds new columns only if they do not already exist.
 * This works around SQLite versions (e.g., Cloudflare Workers D1) that do not
 * support the `IF NOT EXISTS` clause on `ALTER TABLE … ADD COLUMN`.
 *
 * The actual guard logic for the test suite lives inline in e2e-pos-backend.ts.
 * This file is kept for reference and for future D1-based usage.
 */

type Guard = {
  table: string;
  column: string;
  sql: string;
};

// List of column-adding migrations that need guarding.
export const guards: Guard[] = [
  // 0005_time_entry_compensation_snapshot.sql
  { table: 'time_entries', column: 'pay_type', sql: "ALTER TABLE time_entries ADD COLUMN pay_type TEXT CHECK (pay_type IN ('hourly','salary'));" },
  { table: 'time_entries', column: 'pay_rate_minor', sql: "ALTER TABLE time_entries ADD COLUMN pay_rate_minor INTEGER CHECK (pay_rate_minor IS NULL OR pay_rate_minor >= 0);" },
  { table: 'time_entries', column: 'pay_period', sql: "ALTER TABLE time_entries ADD COLUMN pay_period TEXT;" },
  { table: 'time_entries', column: 'currency', sql: "ALTER TABLE time_entries ADD COLUMN currency TEXT;" },
  // 0006_email_verification.sql
  { table: 'users', column: 'email_verified', sql: "ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1));" },
  { table: 'users', column: 'verification_token_hash', sql: "ALTER TABLE users ADD COLUMN verification_token_hash TEXT;" },
  { table: 'users', column: 'verification_expires_at', sql: "ALTER TABLE users ADD COLUMN verification_expires_at TEXT;" },
  { table: 'users', column: 'verification_sent_at', sql: "ALTER TABLE users ADD COLUMN verification_sent_at TEXT;" },
  // 0008_plan_presentation_fields.sql
  { table: 'plans', column: 'popular', sql: "ALTER TABLE plans ADD COLUMN popular INTEGER NOT NULL DEFAULT 0;" },
  { table: 'plans', column: 'badge', sql: "ALTER TABLE plans ADD COLUMN badge TEXT;" },
  { table: 'plans', column: 'ideal_for', sql: "ALTER TABLE plans ADD COLUMN ideal_for TEXT;" },
  // 0010_shift_overtime.sql
  { table: 'time_entries', column: 'overtime_minutes', sql: "ALTER TABLE time_entries ADD COLUMN overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0);" },
  { table: 'time_entries', column: 'overtime_status', sql: "ALTER TABLE time_entries ADD COLUMN overtime_status TEXT NOT NULL DEFAULT 'none' CHECK (overtime_status IN ('none','requested','approved','rejected'));" },
  { table: 'time_entries', column: 'overtime_requested_at', sql: "ALTER TABLE time_entries ADD COLUMN overtime_requested_at TEXT;" },
  { table: 'time_entries', column: 'overtime_reviewed_by', sql: "ALTER TABLE time_entries ADD COLUMN overtime_reviewed_by TEXT;" },
  { table: 'time_entries', column: 'overtime_reviewed_at', sql: "ALTER TABLE time_entries ADD COLUMN overtime_reviewed_at TEXT;" },
  // 0028: supermarket working-hours metadata
  { table: 'time_entries', column: 'clock_source', sql: "ALTER TABLE time_entries ADD COLUMN clock_source TEXT CHECK (clock_source IN ('web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch'));" },
  { table: 'time_entries', column: 'schedule_id', sql: "ALTER TABLE time_entries ADD COLUMN schedule_id TEXT;" },
  { table: 'time_entries', column: 'scheduled_start', sql: "ALTER TABLE time_entries ADD COLUMN scheduled_start TEXT;" },
  { table: 'time_entries', column: 'scheduled_end', sql: "ALTER TABLE time_entries ADD COLUMN scheduled_end TEXT;" },
  { table: 'time_entries', column: 'late_minutes', sql: "ALTER TABLE time_entries ADD COLUMN late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0);" },
  { table: 'time_entries', column: 'early_minutes', sql: "ALTER TABLE time_entries ADD COLUMN early_minutes INTEGER NOT NULL DEFAULT 0 CHECK (early_minutes >= 0);" },
];
