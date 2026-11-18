-- 0016: record tendered cash change separately from the amount applied to a sale.
-- Reversible with DROP COLUMN after no code reads change_minor.

ALTER TABLE pos_payments
  ADD COLUMN change_minor INTEGER NOT NULL DEFAULT 0 CHECK (change_minor >= 0);

-- Manual rollback:
--   ALTER TABLE pos_payments DROP COLUMN change_minor;