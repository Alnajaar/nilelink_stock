-- 0031: Workers Free write-budget reduction.
-- Forward-only. New sales keep their line items, payments, stock movements and
-- void records on the sale row as integer-minor-unit JSON, so one checkout is
-- one sale INSERT plus one stock UPDATE per distinct item. Legacy rows remain
-- readable from the append-only tables.

ALTER TABLE pos_sales ADD COLUMN lines_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pos_sales ADD COLUMN payments_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pos_sales ADD COLUMN stock_movements_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pos_sales ADD COLUMN voids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pos_sales ADD COLUMN audit_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE pos_sales ADD COLUMN reprint_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pos_settings ADD COLUMN last_change_json TEXT;

-- Preserve append-only financial data while allowing the one functional
-- counter that can change after a sale: receipt reprints.
DROP TRIGGER IF EXISTS pos_sales_no_update;
CREATE TRIGGER pos_sales_no_update BEFORE UPDATE ON pos_sales
WHEN NOT (
  NEW.id IS OLD.id AND NEW.tenant_id IS OLD.tenant_id AND NEW.branch_id IS OLD.branch_id AND
  NEW.register_session_id IS OLD.register_session_id AND NEW.cashier_id IS OLD.cashier_id AND
  NEW.shift_id IS OLD.shift_id AND NEW.device_id IS OLD.device_id AND
  NEW.device_sequence IS OLD.device_sequence AND NEW.client_sale_id IS OLD.client_sale_id AND
  NEW.client_payload_hash IS OLD.client_payload_hash AND NEW.currency IS OLD.currency AND
  NEW.subtotal_minor IS OLD.subtotal_minor AND NEW.tax_minor IS OLD.tax_minor AND
  NEW.discount_minor IS OLD.discount_minor AND NEW.total_minor IS OLD.total_minor AND
  NEW.customer IS OLD.customer AND NEW.created_at IS OLD.created_at AND
  NEW.lines_json IS OLD.lines_json AND NEW.payments_json IS OLD.payments_json AND
  NEW.stock_movements_json IS OLD.stock_movements_json AND NEW.voids_json IS OLD.voids_json AND
  NEW.audit_json IS OLD.audit_json AND NEW.reprint_count = OLD.reprint_count + 1
)
BEGIN SELECT RAISE(ABORT, 'pos_sales_are_append_only'); END;

-- Redundant read indexes on the write-heavy sale table. Receipt lookup is
-- already covered by UNIQUE (tenant_id, client_sale_id); history and register
-- filters are covered by (tenant_id, branch_id, created_at) and the register
-- index. Keeping them cost four index writes on every sale.
DROP INDEX IF EXISTS pos_sales_history_customer_idx;
DROP INDEX IF EXISTS pos_sales_history_cashier_idx;
DROP INDEX IF EXISTS pos_sales_history_register_idx;
DROP INDEX IF EXISTS pos_sales_history_receipt_idx;

-- inventory_items already has a UNIQUE (tenant_id, name COLLATE NOCASE)
-- autoindex. The second named index duplicated it and cost one write per
-- distinct item on every sale.
DROP INDEX IF EXISTS inventory_items_tenant_name_idx;

-- Read views expose new JSON sale documents together with pre-0031 legacy
-- rows, so receipts, history, refunds and dashboards keep one query shape.
CREATE VIEW IF NOT EXISTS pos_sale_items_read AS
SELECT s.tenant_id AS tenant_id, s.id AS sale_id,
       CAST(json_extract(j.value, '$.id') AS TEXT) AS id,
       CAST(json_extract(j.value, '$.itemId') AS TEXT) AS item_id,
       CAST(json_extract(j.value, '$.itemName') AS TEXT) AS item_name,
       CAST(json_extract(j.value, '$.sku') AS TEXT) AS sku,
       CAST(json_extract(j.value, '$.barcode') AS TEXT) AS barcode,
       CAST(json_extract(j.value, '$.quantityMilli') AS INTEGER) AS quantity_milli,
       CAST(json_extract(j.value, '$.unitPriceMinor') AS INTEGER) AS unit_price_minor,
       CAST(json_extract(j.value, '$.taxRateBps') AS INTEGER) AS tax_rate_bps,
       CASE WHEN json_extract(j.value, '$.taxInclusive') = 1 THEN 1 ELSE 0 END AS tax_inclusive,
       CAST(json_extract(j.value, '$.subtotalMinor') AS INTEGER) AS line_subtotal_minor,
       CAST(json_extract(j.value, '$.taxMinor') AS INTEGER) AS line_tax_minor,
       CAST(json_extract(j.value, '$.totalMinor') AS INTEGER) AS line_total_minor,
       j.key AS sort_key
  FROM pos_sales s, json_each(s.lines_json) j
 WHERE NOT EXISTS (
   SELECT 1 FROM pos_sale_items p
    WHERE p.tenant_id = s.tenant_id AND p.sale_id = s.id
      AND p.id = CAST(json_extract(j.value, '$.id') AS TEXT)
 )
UNION ALL
SELECT tenant_id, sale_id, id, item_id, item_name, sku, barcode, quantity_milli,
       unit_price_minor, tax_rate_bps, tax_inclusive, line_subtotal_minor,
       line_tax_minor, line_total_minor, id AS sort_key
  FROM pos_sale_items;

CREATE VIEW IF NOT EXISTS pos_payments_read AS
SELECT s.tenant_id AS tenant_id, s.id AS sale_id,
       CAST(json_extract(j.value, '$.id') AS TEXT) AS id,
       CAST(json_extract(j.value, '$.method') AS TEXT) AS method,
       CAST(json_extract(j.value, '$.amountMinor') AS INTEGER) AS amount_minor,
       CAST(json_extract(j.value, '$.changeMinor') AS INTEGER) AS change_minor,
       CAST(json_extract(j.value, '$.reference') AS TEXT) AS reference,
       s.created_at AS created_at,
       j.key AS sort_key
  FROM pos_sales s, json_each(s.payments_json) j
UNION ALL
SELECT tenant_id, sale_id, id, method, amount_minor, change_minor, reference,
       created_at, id AS sort_key
  FROM pos_payments;

CREATE VIEW IF NOT EXISTS pos_audit_log_read AS
SELECT s.tenant_id AS tenant_id,
       s.branch_id AS branch_id,
       s.id || ':' || j.key AS id,
       CAST(json_extract(j.value, '$.actorId') AS TEXT) AS actor_id,
       CAST(json_extract(j.value, '$.approverId') AS TEXT) AS approver_id,
       CAST(json_extract(j.value, '$.action') AS TEXT) AS action,
       'sale' AS entity_type,
       s.id AS entity_id,
       CAST(json_extract(j.value, '$.reason') AS TEXT) AS reason,
       json_extract(j.value, '$.before') AS before_json,
       json_extract(j.value, '$.after') AS after_json,
       CAST(json_extract(j.value, '$.at') AS TEXT) AS created_at,
       s.id || ':' || j.key AS sort_key
  FROM pos_sales s, json_each(s.audit_json) j
UNION ALL
SELECT tenant_id, branch_id, id, actor_id, approver_id, action, entity_type, entity_id, reason,
       before_json, after_json, created_at, id AS sort_key
  FROM pos_audit_log;

CREATE VIEW IF NOT EXISTS pos_stock_movements_read AS
SELECT s.tenant_id AS tenant_id, s.branch_id AS branch_id, s.id AS sale_id,
       CAST(json_extract(j.value, '$.saleItemId') AS TEXT) AS sale_item_id,
       CAST(json_extract(j.value, '$.itemId') AS TEXT) AS item_id,
       CAST(json_extract(j.value, '$.quantityMilli') AS INTEGER) AS quantity_milli,
       CAST(json_extract(j.value, '$.movementType') AS TEXT) AS movement_type,
       s.created_at AS created_at,
       s.id || ':' || j.key AS sort_key
  FROM pos_sales s, json_each(s.stock_movements_json) j
UNION ALL
SELECT tenant_id, branch_id, sale_id, sale_item_id, item_id, quantity_milli,
       movement_type, created_at, id AS sort_key
  FROM pos_stock_movements;

-- The 0029 UPDATE trigger deletes and reinserts the catalog search row and
-- every product-code row on each stock decrement. Keep INSERT/DELETE
-- maintenance for real catalog edits, but never fire on a stock-only change:
-- checkout updates current_stock and data_json together, so a plain AFTER
-- UPDATE trigger would write derived rows on every sale.
DROP TRIGGER IF EXISTS inventory_catalog_search_au;

CREATE TRIGGER inventory_catalog_search_au
AFTER UPDATE ON inventory_items
WHEN json_extract(NEW.data_json, '$.currentStock') IS json_extract(OLD.data_json, '$.currentStock')
BEGIN
  DELETE FROM inventory_catalog_search WHERE tenant_id = NEW.tenant_id AND product_id = NEW.id;
  INSERT OR REPLACE INTO inventory_catalog_search (
    tenant_id, product_id, name, name_en, name_ar, sku, category, brand,
    supplier_id, archived, search_text, updated_at
  )
  VALUES (
    NEW.tenant_id,
    NEW.id,
    COALESCE(json_extract(NEW.data_json, '$.name'), NEW.name),
    json_extract(NEW.data_json, '$.nameEn'),
    json_extract(NEW.data_json, '$.nameAr'),
    json_extract(NEW.data_json, '$.sku'),
    json_extract(NEW.data_json, '$.category'),
    json_extract(NEW.data_json, '$.brand'),
    json_extract(NEW.data_json, '$.supplierId'),
    COALESCE(json_extract(NEW.data_json, '$.archived'), 0),
    CAST(replace(replace(replace(replace(replace(replace(replace(replace(
      lower(
        COALESCE(json_extract(NEW.data_json, '$.name'), NEW.name) || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.nameEn'), '') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.nameAr'), '') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.sku'), '') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.barcode'), '') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.barcodes'), '[]') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.category'), '') || ' ' ||
        COALESCE(json_extract(NEW.data_json, '$.brand'), '')
      ),
      'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ى', 'ي'), 'ة', 'ه'), '[', ' '), ']', ' '), '"', ' ')
      AS TEXT),
    NEW.updated_at
  );

  DELETE FROM inventory_product_codes WHERE tenant_id = NEW.tenant_id AND product_id = NEW.id;
  INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
  SELECT NEW.tenant_id, 'sku', lower(trim(json_extract(NEW.data_json, '$.sku'))), NEW.id
  WHERE json_extract(NEW.data_json, '$.sku') IS NOT NULL AND trim(json_extract(NEW.data_json, '$.sku')) <> '';
  INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
  SELECT NEW.tenant_id, 'barcode', lower(trim(json_extract(NEW.data_json, '$.barcode'))), NEW.id
  WHERE json_extract(NEW.data_json, '$.barcode') IS NOT NULL AND trim(json_extract(NEW.data_json, '$.barcode')) <> '';
  INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
  SELECT NEW.tenant_id, 'barcode', lower(trim(j.value)), NEW.id
  FROM json_each(json_extract(NEW.data_json, '$.barcodes')) j
  WHERE j.value IS NOT NULL AND trim(j.value) <> '';
END;

-- Bounded dashboard read model. These rows are maintained in the same batch as
-- the sale INSERT, so the manager/cashier dashboards never scan the sales
-- ledger. One row per day/hour/item/cashier replaces O(sales) reads per poll.
CREATE TABLE IF NOT EXISTS pos_sales_day_summary (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  day TEXT NOT NULL,
  sale_count INTEGER NOT NULL DEFAULT 0,
  revenue_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  void_count INTEGER NOT NULL DEFAULT 0,
  void_total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, day)
);

CREATE TABLE IF NOT EXISTS pos_sales_hour_summary (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  sale_count INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, day, hour)
);

CREATE TABLE IF NOT EXISTS pos_sales_item_summary (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  day TEXT NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, day, item_id)
);

CREATE TABLE IF NOT EXISTS pos_sales_cashier_summary (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  day TEXT NOT NULL,
  cashier_id TEXT NOT NULL,
  shift_id TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
  sale_count INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, day, cashier_id, shift_id)
);

-- One-time backfill. INSERT OR IGNORE keeps re-application harmless: a second
-- run neither rewrites nor duplicates rows. Days are UTC here; the write path
-- stores the tenant-local day from the moment of sale.
INSERT OR IGNORE INTO pos_sales_day_summary
  (tenant_id, branch_id, day, sale_count, revenue_minor, tax_minor)
SELECT tenant_id, branch_id, substr(created_at, 1, 10), COUNT(*),
       COALESCE(SUM(total_minor), 0), COALESCE(SUM(tax_minor), 0)
  FROM pos_sales GROUP BY 1, 2, 3;

UPDATE pos_sales_day_summary AS d
   SET void_count = COALESCE((
         SELECT COUNT(*) FROM pos_sales s, json_each(s.audit_json) a
          WHERE s.tenant_id = d.tenant_id AND s.branch_id = d.branch_id
            AND substr(s.created_at, 1, 10) = d.day
            AND json_extract(a.value, '$.action') = 'sale.line_voided'
       ), 0),
       void_total_minor = COALESCE((
         SELECT ROUND(SUM(
                  CAST(json_extract(a.value, '$.before.unitPriceMinor') AS INTEGER) *
                  CAST(json_extract(a.value, '$.before.quantityMilli') AS INTEGER) / 1000.0
                ))
           FROM pos_sales s, json_each(s.audit_json) a
          WHERE s.tenant_id = d.tenant_id AND s.branch_id = d.branch_id
            AND substr(s.created_at, 1, 10) = d.day
            AND json_extract(a.value, '$.action') = 'sale.line_voided'
       ), 0)
 WHERE d.void_count = 0 AND d.void_total_minor = 0
   AND EXISTS (
     SELECT 1 FROM pos_sales s, json_each(s.audit_json) a
      WHERE s.tenant_id = d.tenant_id AND s.branch_id = d.branch_id
        AND substr(s.created_at, 1, 10) = d.day
        AND json_extract(a.value, '$.action') = 'sale.line_voided'
   );

INSERT OR IGNORE INTO pos_sales_hour_summary
  (tenant_id, branch_id, day, hour, sale_count, total_minor)
SELECT tenant_id, branch_id, substr(created_at, 1, 10),
       CAST(strftime('%H', created_at) AS INTEGER), COUNT(*), COALESCE(SUM(total_minor), 0)
  FROM pos_sales GROUP BY 1, 2, 3, 4;

INSERT OR IGNORE INTO pos_sales_item_summary
  (tenant_id, branch_id, day, item_id, item_name, quantity_milli, total_minor)
SELECT s.tenant_id, s.branch_id, substr(s.created_at, 1, 10), si.item_id,
       COALESCE(MAX(si.item_name), ''), SUM(si.quantity_milli),
       COALESCE(SUM(si.line_total_minor), 0)
  FROM pos_sale_items_read si
  JOIN pos_sales s ON s.tenant_id = si.tenant_id AND s.id = si.sale_id
 GROUP BY 1, 2, 3, 4;

INSERT OR IGNORE INTO pos_sales_cashier_summary
  (tenant_id, branch_id, day, cashier_id, shift_id, cashier_name, sale_count, total_minor)
SELECT s.tenant_id, s.branch_id, substr(s.created_at, 1, 10), s.cashier_id,
       COALESCE(s.shift_id, ''), COALESCE(MAX(u.name), ''), COUNT(*), COALESCE(SUM(s.total_minor), 0)
  FROM pos_sales s
  LEFT JOIN users u ON u.id = s.cashier_id AND u.tenant_id = s.tenant_id
 GROUP BY 1, 2, 3, 4, 5;

-- Manual rollback: restore the pre-migration backup. If a partial forward
-- run must be reversed, drop the four read views, add the four indexes above,
-- drop the six added columns, and recreate the unguarded 0029 UPDATE trigger.
