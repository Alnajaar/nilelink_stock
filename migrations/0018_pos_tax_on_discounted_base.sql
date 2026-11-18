-- 0018: tax base for cart discounts.
--
-- 1 (default): the cart discount reduces each line's net amount and tax is
--   recomputed on the reduced base.
-- 0: legacy behaviour for jurisdictions that tax the pre-discount value; the
--   discount comes off the gross total and tax is unchanged.
-- Reversible by dropping the column.

ALTER TABLE pos_settings
  ADD COLUMN tax_on_discounted_base INTEGER NOT NULL DEFAULT 1
  CHECK (tax_on_discounted_base IN (0, 1));
