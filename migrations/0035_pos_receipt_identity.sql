ALTER TABLE pos_settings
  ADD COLUMN receipt_company_name TEXT NOT NULL DEFAULT '';

ALTER TABLE pos_settings
  ADD COLUMN receipt_address TEXT NOT NULL DEFAULT '';

ALTER TABLE pos_settings
  ADD COLUMN receipt_phone TEXT NOT NULL DEFAULT '';

ALTER TABLE pos_settings
  ADD COLUMN receipt_email TEXT NOT NULL DEFAULT '';

ALTER TABLE pos_settings
  ADD COLUMN receipt_logo_url TEXT NOT NULL DEFAULT '';
