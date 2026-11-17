ALTER TABLE tenants
  ADD COLUMN business_type TEXT NOT NULL DEFAULT 'coffee_shop'
  CHECK (business_type IN ('coffee_shop', 'restaurant', 'supermarket'));