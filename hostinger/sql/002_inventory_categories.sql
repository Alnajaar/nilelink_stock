CREATE TABLE inventory_categories (
  tenant_id VARCHAR(191) NOT NULL,
  id VARCHAR(191) NOT NULL,
  name VARCHAR(191) NOT NULL,
  name_ar VARCHAR(191) NULL,
  color VARCHAR(16) NOT NULL DEFAULT '#334155',
  image_url LONGTEXT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT inventory_categories_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, id),
  UNIQUE KEY inventory_categories_name_uq (tenant_id, name),
  KEY inventory_categories_order_idx (tenant_id, sort_order, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
