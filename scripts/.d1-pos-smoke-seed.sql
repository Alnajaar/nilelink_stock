
INSERT OR REPLACE INTO pos_branches (id, tenant_id, name, active, created_at)
VALUES ('d1-check', 'd1-check', 'Smoke Branch', 1, '2026-10-31T16:21:13.925Z');

INSERT OR REPLACE INTO employees
  (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role,
   pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at)
VALUES ('smoke-employee', 'd1-check', 'd1-check', 'd1-user', 'Smoke Manager',
        '3f4842e291a57290b3537b879fad13069c88db9c618d3bb5b169ab68e7c5435a', 'tDBXlYYj14QcehvvqcVyNg', '68c85316695dc0119c2d7badd8f5f2968911c3a62f572db003f22af3319a550f', 'manager',
        'hourly', 0, 'monthly', 'USD', 1, '2026-10-31T16:21:13.925Z', '2026-10-31T16:21:13.925Z');

INSERT OR REPLACE INTO pos_settings
  (tenant_id, require_active_shift, allow_negative_stock, refund_manager_limit_minor,
   max_discount_bps, tax_on_discounted_base)
VALUES ('d1-check', 0, 0, 0, 1000, 1);

INSERT OR REPLACE INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at)
VALUES ('smoke-register', 'd1-check', 'd1-check', 'Smoke Register', 1, 'd1-user', '2026-10-31T16:21:13.925Z');

INSERT OR REPLACE INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
VALUES ('d1-check', 'smoke-item', 'Smoke Item', 100,
  '{"category":"Test","unit":"unit","sku":"SMOKE-1","barcode":"999000111","barcodes":["999000111"],"sellPriceMinor":250,"taxRateBps":500,"taxInclusive":false,"currentStock":100,"archived":false}',
  '2026-10-31T16:21:13.925Z');
