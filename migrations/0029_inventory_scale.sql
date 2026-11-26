-- 0029: Supermarket inventory scale read model.
-- Additive only. The shared inventory_items table and its stock counters are
-- untouched. This migration adds derived lookup tables and triggers so the new
-- supermarket-only catalog APIs can search, page, scan and report at scale.

CREATE TABLE IF NOT EXISTS inventory_catalog_search (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_en TEXT,
  name_ar TEXT,
  sku TEXT,
  category TEXT,
  brand TEXT,
  supplier_id TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  search_text TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, product_id)
);
CREATE INDEX IF NOT EXISTS inventory_catalog_search_text_idx
  ON inventory_catalog_search (tenant_id, search_text);
CREATE INDEX IF NOT EXISTS inventory_catalog_search_category_idx
  ON inventory_catalog_search (tenant_id, category, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS inventory_catalog_search_supplier_idx
  ON inventory_catalog_search (tenant_id, supplier_id);
CREATE INDEX IF NOT EXISTS inventory_catalog_search_updated_idx
  ON inventory_catalog_search (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS inventory_product_codes (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code_type TEXT NOT NULL CHECK (code_type IN ('sku', 'barcode')),
  code TEXT NOT NULL,
  product_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, code_type, code)
);
CREATE INDEX IF NOT EXISTS inventory_product_codes_product_idx
  ON inventory_product_codes (tenant_id, product_id);

CREATE TABLE IF NOT EXISTS inventory_price_history (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  supplier_id TEXT,
  sell_price_minor INTEGER,
  cost_minor INTEGER,
  invoice_no TEXT,
  effective_date TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_price_history_product_idx
  ON inventory_price_history (tenant_id, product_id, effective_date DESC);
CREATE INDEX IF NOT EXISTS inventory_price_history_supplier_idx
  ON inventory_price_history (tenant_id, supplier_id, effective_date DESC);

CREATE TABLE IF NOT EXISTS inventory_receiving_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  branch_id TEXT,
  batch_number TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  supplier_id TEXT,
  invoice_no TEXT,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_receiving_batches_product_idx
  ON inventory_receiving_batches (tenant_id, product_id, expiry_date);
CREATE INDEX IF NOT EXISTS inventory_receiving_batches_expiry_idx
  ON inventory_receiving_batches (tenant_id, expiry_date);

CREATE TABLE IF NOT EXISTS inventory_count_variance (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT,
  product_id TEXT NOT NULL,
  system_qty REAL NOT NULL,
  counted_qty REAL NOT NULL,
  variance_qty REAL NOT NULL,
  count_type TEXT NOT NULL CHECK (count_type IN ('night', 'week', 'cycle')),
  notes TEXT NOT NULL DEFAULT '',
  counted_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inventory_count_variance_tenant_idx
  ON inventory_count_variance (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_count_variance_product_idx
  ON inventory_count_variance (tenant_id, product_id, created_at DESC);

-- Backfill the derived rows. INSERT OR IGNORE keeps a migration replay from
-- changing row counts, and nothing writes back to inventory_items.
INSERT OR IGNORE INTO inventory_catalog_search (
  tenant_id, product_id, name, name_en, name_ar, sku, category, brand,
  supplier_id, archived, search_text, updated_at
)
SELECT
  i.tenant_id,
  i.id,
  COALESCE(json_extract(i.data_json, '$.name'), i.name),
  json_extract(i.data_json, '$.nameEn'),
  json_extract(i.data_json, '$.nameAr'),
  json_extract(i.data_json, '$.sku'),
  json_extract(i.data_json, '$.category'),
  json_extract(i.data_json, '$.brand'),
  json_extract(i.data_json, '$.supplierId'),
  COALESCE(json_extract(i.data_json, '$.archived'), 0),
  CAST(replace(replace(replace(replace(replace(replace(replace(replace(
    lower(
      COALESCE(json_extract(i.data_json, '$.name'), i.name) || ' ' ||
      COALESCE(json_extract(i.data_json, '$.nameEn'), '') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.nameAr'), '') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.sku'), '') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.barcode'), '') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.barcodes'), '[]') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.category'), '') || ' ' ||
      COALESCE(json_extract(i.data_json, '$.brand'), '')
    ),
    'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ى', 'ي'), 'ة', 'ه'), '[', ' '), ']', ' '), '"', ' ')
    AS TEXT),
  i.updated_at
FROM inventory_items i;

INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
SELECT i.tenant_id, 'sku', lower(trim(json_extract(i.data_json, '$.sku'))), i.id
FROM inventory_items i
WHERE json_extract(i.data_json, '$.sku') IS NOT NULL AND trim(json_extract(i.data_json, '$.sku')) <> '';

INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
SELECT i.tenant_id, 'barcode', lower(trim(json_extract(i.data_json, '$.barcode'))), i.id
FROM inventory_items i
WHERE json_extract(i.data_json, '$.barcode') IS NOT NULL AND trim(json_extract(i.data_json, '$.barcode')) <> '';

INSERT OR REPLACE INTO inventory_product_codes (tenant_id, code_type, code, product_id)
SELECT i.tenant_id, 'barcode', lower(trim(j.value)), i.id
FROM inventory_items i, json_each(json_extract(i.data_json, '$.barcodes')) j
WHERE j.value IS NOT NULL AND trim(j.value) <> '';

CREATE TRIGGER IF NOT EXISTS inventory_catalog_search_ai
AFTER INSERT ON inventory_items
BEGIN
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

CREATE TRIGGER IF NOT EXISTS inventory_catalog_search_au
AFTER UPDATE ON inventory_items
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

CREATE TRIGGER IF NOT EXISTS inventory_catalog_search_ad
AFTER DELETE ON inventory_items
BEGIN
  DELETE FROM inventory_catalog_search WHERE tenant_id = OLD.tenant_id AND product_id = OLD.id;
  DELETE FROM inventory_product_codes WHERE tenant_id = OLD.tenant_id AND product_id = OLD.id;
END;
