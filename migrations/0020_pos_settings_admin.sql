-- 0020: receipt presentation and tax identity on the POS settings row.
-- Additive; dropping the three columns restores the previous shape.

ALTER TABLE pos_settings
  ADD COLUMN receipt_paper TEXT NOT NULL DEFAULT '80mm'
  CHECK (receipt_paper IN ('58mm', '80mm', 'a4'));

ALTER TABLE pos_settings
  ADD COLUMN receipt_footer TEXT NOT NULL DEFAULT '';

ALTER TABLE pos_settings
  ADD COLUMN tax_number TEXT NOT NULL DEFAULT '';
