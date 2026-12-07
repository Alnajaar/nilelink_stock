ALTER TABLE pos_settings
  ADD COLUMN auto_print_receipt INTEGER NOT NULL DEFAULT 1
  CHECK (auto_print_receipt IN (0, 1));
