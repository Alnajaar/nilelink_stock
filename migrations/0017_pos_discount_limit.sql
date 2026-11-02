-- 0017: per-tenant discount ceiling for the POS.
--
-- A cashier may take a cart discount up to this rate without approval. Anything
-- above it needs a manager PIN override (pos.discount), which is recorded in
-- pos_manager_overrides and pos_audit_log. Reversible by dropping the column.

ALTER TABLE pos_settings
  ADD COLUMN max_discount_bps INTEGER NOT NULL DEFAULT 1000
  CHECK (max_discount_bps >= 0 AND max_discount_bps <= 10000);
