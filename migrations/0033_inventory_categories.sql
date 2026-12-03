CREATE TABLE IF NOT EXISTS inventory_categories (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_ar TEXT,
  color TEXT NOT NULL DEFAULT '#334155',
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name COLLATE NOCASE)
);

CREATE INDEX IF NOT EXISTS inventory_categories_order_idx
  ON inventory_categories (tenant_id, sort_order, name COLLATE NOCASE);