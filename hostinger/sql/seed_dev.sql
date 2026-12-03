-- Local-only development seed. No production data and no plaintext credentials.
-- Placeholders are replaced in memory by bin/seed.php using values supplied
-- through local environment variables; generated hashes are never printed.

INSERT INTO tenants (
  id, name, admin_email, admin_phone, city, plan_id, status, currency, timezone,
  created_at, paid_until, organization_id, is_multi_branch, welcome_json,
  default_language, geofence_radius_meters, require_location_for_shift, business_type
) VALUES
  ('dev-cafe', 'Hostinger Dev Cafe', 'owner@dev-cafe.test', '+1 202-555-0101', 'Harbor',
   'plan-pro', 'ACTIVE', 'USD', 'UTC', '2026-01-01T00:00:00.000Z', '2027-12-31',
   'org-hostinger-dev', 0, '{}', 'en', 100, 0, 'coffee_shop'),
  ('dev-restaurant', 'Hostinger Dev Restaurant', 'owner@dev-restaurant.test', '+1 202-555-0102', 'Marina',
   'plan-pro', 'ACTIVE', 'USD', 'UTC', '2026-01-01T00:00:00.000Z', '2027-12-31',
   'org-hostinger-dev', 0, '{}', 'en', 100, 0, 'restaurant'),
  ('dev-market', 'Hostinger Dev Market', 'owner@dev-market.test', '+1 202-555-0103', 'Downtown',
   'plan-enterprise', 'ACTIVE', 'USD', 'UTC', '2026-01-01T00:00:00.000Z', '2027-12-31',
   'org-hostinger-dev', 1, '{}', 'en', 150, 1, 'supermarket')
ON DUPLICATE KEY UPDATE
  name = VALUES(name), plan_id = VALUES(plan_id), status = VALUES(status),
  business_type = VALUES(business_type), paid_until = VALUES(paid_until);

INSERT INTO pos_branches (id, tenant_id, name, created_at) VALUES
  ('dev-cafe', 'dev-cafe', 'Main Counter', '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant', 'dev-restaurant', 'Main Floor', '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'dev-market', 'Main Store', '2026-01-01T00:00:00.000Z'),
  ('dev-market-west', 'dev-market', 'West Store', '2026-01-01T00:00:00.000Z')
ON DUPLICATE KEY UPDATE name = VALUES(name), active = 1;

INSERT INTO users (
  id, email, name, password_hash, password_salt, role, tenant_id, active,
  employee_id, created_at, email_verified, language, numerals, calendar
) VALUES
  ('dev-cafe-owner', 'owner@dev-cafe.test', 'Dev Cafe Owner',
   '__PASSWORD_HASH__', '__PASSWORD_SALT__', 'owner', 'dev-cafe', 1,
   'dev-cafe-owner-emp', '2026-01-01T00:00:00.000Z', 1, 'en', 'latn', 'gregory'),
  ('dev-restaurant-owner', 'owner@dev-restaurant.test', 'Dev Restaurant Owner',
   '__PASSWORD_HASH__', '__PASSWORD_SALT__', 'owner', 'dev-restaurant', 1,
   'dev-restaurant-owner-emp', '2026-01-01T00:00:00.000Z', 1, 'en', 'latn', 'gregory'),
  ('dev-market-owner', 'owner@dev-market.test', 'Dev Market Owner',
   '__PASSWORD_HASH__', '__PASSWORD_SALT__', 'owner', 'dev-market', 1,
   'dev-market-owner-emp', '2026-01-01T00:00:00.000Z', 1, 'en', 'latn', 'gregory'),
  ('dev-market-cashier', 'cashier@dev-market.test', 'Dev Cashier',
   '__PASSWORD_HASH__', '__PASSWORD_SALT__', 'cashier', 'dev-market', 1,
   'dev-market-cashier-emp', '2026-01-01T00:00:00.000Z', 1, 'en', 'latn', 'gregory'),
  ('dev-platform', 'platform@dev-hostinger.test', 'Dev Platform Admin',
   '__PASSWORD_HASH__', '__PASSWORD_SALT__', 'platform_admin', NULL, 1,
   NULL, '2026-01-01T00:00:00.000Z', 1, 'en', 'latn', 'gregory')
ON DUPLICATE KEY UPDATE
  name = VALUES(name), password_hash = VALUES(password_hash), password_salt = VALUES(password_salt),
  active = 1, email_verified = 1;

INSERT INTO employees (
  id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash,
  role, pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at
) VALUES
  ('dev-cafe-owner-emp', 'dev-cafe', 'dev-cafe', 'dev-cafe-owner', 'Dev Cafe Owner',
   '__PIN_HASH__', '__PIN_SALT__', '__PIN_LOOKUP_CAFE__', 'admin', 'hourly', 1500,
   'monthly', 'USD', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant-owner-emp', 'dev-restaurant', 'dev-restaurant', 'dev-restaurant-owner', 'Dev Restaurant Owner',
   '__PIN_HASH__', '__PIN_SALT__', '__PIN_LOOKUP_RESTAURANT__', 'admin', 'hourly', 1500,
   'monthly', 'USD', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('dev-market-owner-emp', 'dev-market', 'dev-market', 'dev-market-owner', 'Dev Market Owner',
   '__PIN_HASH__', '__PIN_SALT__', '__PIN_LOOKUP_MARKET__', 'admin', 'hourly', 1500,
   'monthly', 'USD', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('dev-market-cashier-emp', 'dev-market', 'dev-market', 'dev-market-cashier', 'Dev Cashier',
   '__CASHIER_PIN_HASH__', '__CASHIER_PIN_SALT__', '__PIN_LOOKUP_MARKET_CASHIER__', 'cashier', 'hourly', 1200,
   'monthly', 'USD', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
ON DUPLICATE KEY UPDATE
  name = VALUES(name), pin_hash = VALUES(pin_hash), pin_salt = VALUES(pin_salt),
  pin_lookup_hash = VALUES(pin_lookup_hash), role = VALUES(role), active = 1;

INSERT INTO pos_settings (
  tenant_id, require_active_shift, allow_negative_stock, refund_manager_limit_minor,
  max_discount_bps, tax_rounding, tax_on_discounted_base, receipt_paper,
  receipt_footer, tax_number
) VALUES
  ('dev-cafe', 0, 0, 500, 1000, 'half_up', 1, '80mm', 'Thank you', 'DEV-CAFE'),
  ('dev-restaurant', 0, 0, 500, 1000, 'half_up', 1, '80mm', 'Thank you', 'DEV-RESTAURANT'),
  ('dev-market', 0, 0, 500, 1000, 'half_up', 1, '80mm', 'Thank you', 'DEV-MARKET')
ON DUPLICATE KEY UPDATE
  refund_manager_limit_minor = VALUES(refund_manager_limit_minor),
  max_discount_bps = VALUES(max_discount_bps), tax_on_discounted_base = VALUES(tax_on_discounted_base);

INSERT INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at) VALUES
  ('dev-cafe-register', 'dev-cafe', 'dev-cafe', 'Cafe Counter', 1, 'dev-cafe-owner', '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant-register', 'dev-restaurant', 'dev-restaurant', 'Floor Register', 1, 'dev-restaurant-owner', '2026-01-01T00:00:00.000Z'),
  ('dev-market-register', 'dev-market', 'dev-market', 'Front Register', 1, 'dev-market-owner', '2026-01-01T00:00:00.000Z')
ON DUPLICATE KEY UPDATE name = VALUES(name), active = 1;

INSERT INTO pos_register_sessions (
  id, tenant_id, branch_id, register_id, opened_by, opened_at, opening_float_minor, blind_count
) VALUES
  ('dev-cafe-session', 'dev-cafe', 'dev-cafe', 'dev-cafe-register', 'dev-cafe-owner', '2026-01-01T00:00:00.000Z', 10000, 0),
  ('dev-restaurant-session', 'dev-restaurant', 'dev-restaurant', 'dev-restaurant-register', 'dev-restaurant-owner', '2026-01-01T00:00:00.000Z', 10000, 0),
  ('dev-market-session', 'dev-market', 'dev-market', 'dev-market-register', 'dev-market-owner', '2026-01-01T00:00:00.000Z', 10000, 0)
ON DUPLICATE KEY UPDATE opening_float_minor = VALUES(opening_float_minor);

INSERT INTO inventory_items (tenant_id, id, name, current_stock_milli, data_json, updated_at) VALUES
  ('dev-cafe', 'cafe-milk', 'Whole Milk', 50000,
   '{"nameEn":"Whole Milk","nameAr":"حليب كامل الدسم","category":"Dairy","unit":"liter","sku":"CAFE-MILK-01","barcode":"200000000001","sellPriceMinor":250,"costMinor":165,"taxRateBps":500,"taxInclusive":true,"currentStockMilli":50000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-cafe', 'cafe-beans', 'House Espresso Beans', 18000,
   '{"nameEn":"House Espresso Beans","nameAr":"قهوة","category":"Coffee Beans","unit":"kg","sku":"CAFE-BEANS-01","barcode":"200000000002","sellPriceMinor":1800,"costMinor":2450,"taxRateBps":500,"taxInclusive":true,"currentStockMilli":18000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant', 'restaurant-rice', 'Basmati Rice', 75000,
   '{"nameEn":"Basmati Rice","nameAr":"أرز بسمتي","category":"Grains","unit":"kg","sku":"REST-RICE-01","barcode":"200000000003","sellPriceMinor":1200,"costMinor":700,"taxRateBps":0,"taxInclusive":true,"currentStockMilli":75000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant', 'restaurant-oil', 'Olive Oil', 24000,
   '{"nameEn":"Olive Oil","nameAr":"زيت زيتون","category":"Pantry","unit":"liter","sku":"REST-OIL-01","barcode":"200000000004","sellPriceMinor":1900,"costMinor":1100,"taxRateBps":0,"taxInclusive":true,"currentStockMilli":24000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-milk', 'Whole Milk 1 L', 48000,
   '{"nameEn":"Whole Milk 1 L","nameAr":"حليب كامل الدسم 1 لتر","category":"Dairy","unit":"carton","sku":"SM-001","barcode":"200000000005","sellPriceMinor":349,"costMinor":220,"taxRateBps":0,"taxInclusive":true,"currentStockMilli":48000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-bread', 'Whole Wheat Bread', 36000,
   '{"nameEn":"Whole Wheat Bread","nameAr":"خبز القمح الكامل","category":"Bakery","unit":"loaf","sku":"SM-002","barcode":"200000000006","sellPriceMinor":299,"costMinor":180,"taxRateBps":0,"taxInclusive":true,"currentStockMilli":36000}',
   '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-juice', 'Citrus Juice', 30000,
   '{"nameEn":"Citrus Juice","nameAr":"عصير الحمضيات","category":"Beverages","unit":"bottle","sku":"SM-003","barcode":"200000000007","sellPriceMinor":250,"costMinor":140,"taxRateBps":500,"taxInclusive":true,"currentStockMilli":30000}',
   '2026-01-01T00:00:00.000Z')
ON DUPLICATE KEY UPDATE
  name = VALUES(name), current_stock_milli = VALUES(current_stock_milli),
  data_json = VALUES(data_json), updated_at = VALUES(updated_at);

INSERT INTO inventory_catalog_search (
  tenant_id, product_id, name, name_en, name_ar, sku, category, brand, supplier_id,
  archived, search_text, updated_at
) VALUES
  ('dev-cafe', 'cafe-milk', 'Whole Milk', 'Whole Milk', 'حليب كامل الدسم', 'CAFE-MILK-01', 'Dairy', NULL, NULL, 0, 'whole milk حليب كامل الدسم cafe-milk-01 200000000001 dairy', '2026-01-01T00:00:00.000Z'),
  ('dev-cafe', 'cafe-beans', 'House Espresso Beans', 'House Espresso Beans', 'قهوة', 'CAFE-BEANS-01', 'Coffee Beans', NULL, NULL, 0, 'house espresso beans قهوة cafe-beans-01 200000000002 coffee beans', '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant', 'restaurant-rice', 'Basmati Rice', 'Basmati Rice', 'أرز بسمتي', 'REST-RICE-01', 'Grains', NULL, NULL, 0, 'basmati rice أرز بسمتي rest-rice-01 200000000003 grains', '2026-01-01T00:00:00.000Z'),
  ('dev-restaurant', 'restaurant-oil', 'Olive Oil', 'Olive Oil', 'زيت زيتون', 'REST-OIL-01', 'Pantry', NULL, NULL, 0, 'olive oil زيت زيتون rest-oil-01 200000000004 pantry', '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-milk', 'Whole Milk 1 L', 'Whole Milk 1 L', 'حليب كامل الدسم 1 لتر', 'SM-001', 'Dairy', NULL, NULL, 0, 'whole milk 1 l حليب كامل الدسم 1 لتر sm-001 200000000005 dairy', '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-bread', 'Whole Wheat Bread', 'Whole Wheat Bread', 'خبز القمح الكامل', 'SM-002', 'Bakery', NULL, NULL, 0, 'whole wheat bread خبز القمح الكامل sm-002 200000000006 bakery', '2026-01-01T00:00:00.000Z'),
  ('dev-market', 'market-juice', 'Citrus Juice', 'Citrus Juice', 'عصير الحمضيات', 'SM-003', 'Beverages', NULL, NULL, 0, 'citrus juice عصير الحمضيات sm-003 200000000007 beverages', '2026-01-01T00:00:00.000Z')
ON DUPLICATE KEY UPDATE
  name = VALUES(name), search_text = VALUES(search_text), updated_at = VALUES(updated_at);

INSERT INTO inventory_product_codes (tenant_id, code_type, code, product_id) VALUES
  ('dev-cafe', 'sku', 'cafe-milk-01', 'cafe-milk'),
  ('dev-cafe', 'barcode', '200000000001', 'cafe-milk'),
  ('dev-cafe', 'sku', 'cafe-beans-01', 'cafe-beans'),
  ('dev-cafe', 'barcode', '200000000002', 'cafe-beans'),
  ('dev-restaurant', 'sku', 'rest-rice-01', 'restaurant-rice'),
  ('dev-restaurant', 'barcode', '200000000003', 'restaurant-rice'),
  ('dev-restaurant', 'sku', 'rest-oil-01', 'restaurant-oil'),
  ('dev-restaurant', 'barcode', '200000000004', 'restaurant-oil'),
  ('dev-market', 'sku', 'sm-001', 'market-milk'),
  ('dev-market', 'barcode', '200000000005', 'market-milk'),
  ('dev-market', 'sku', 'sm-002', 'market-bread'),
  ('dev-market', 'barcode', '200000000006', 'market-bread'),
  ('dev-market', 'sku', 'sm-003', 'market-juice'),
  ('dev-market', 'barcode', '200000000007', 'market-juice')
ON DUPLICATE KEY UPDATE product_id = VALUES(product_id);
