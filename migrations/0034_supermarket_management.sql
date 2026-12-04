CREATE TABLE IF NOT EXISTS supermarket_suppliers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  contact_name TEXT,
  phone TEXT,
  email TEXT,
  payment_terms TEXT,
  delivery_days TEXT,
  minimum_order TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS supermarket_suppliers_tenant_name_idx
  ON supermarket_suppliers (tenant_id, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS supermarket_customers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  loyalty_number TEXT,
  points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  credit_balance_minor INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS supermarket_customers_loyalty_idx
  ON supermarket_customers (tenant_id, loyalty_number) WHERE loyalty_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS supermarket_customers_search_idx
  ON supermarket_customers (tenant_id, name COLLATE NOCASE, phone, email);

CREATE TABLE IF NOT EXISTS supermarket_promotions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  coupon_code TEXT,
  type TEXT NOT NULL CHECK (type IN ('percentage', 'fixed')),
  value_minor INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0),
  starts_at TEXT,
  ends_at TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  usage_limit INTEGER,
  usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS supermarket_promotions_coupon_idx
  ON supermarket_promotions (tenant_id, coupon_code) WHERE coupon_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS supermarket_promotions_dates_idx
  ON supermarket_promotions (tenant_id, active, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS supermarket_expenses (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  expense_date TEXT NOT NULL,
  payment_method TEXT,
  supplier_id TEXT,
  branch_id TEXT,
  recorded_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS supermarket_expenses_date_idx
  ON supermarket_expenses (tenant_id, expense_date DESC, category);

CREATE TABLE IF NOT EXISTS supermarket_purchase_orders (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  po_number TEXT NOT NULL,
  supplier_id TEXT,
  branch_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'confirmed', 'partially_received', 'received', 'cancelled')),
  notes TEXT,
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  ordered_at TEXT,
  expected_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, po_number)
);

CREATE TABLE IF NOT EXISTS supermarket_purchase_order_lines (
  tenant_id TEXT NOT NULL,
  purchase_order_id TEXT NOT NULL,
  id TEXT NOT NULL,
  product_id TEXT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_minor INTEGER NOT NULL CHECK (unit_cost_minor >= 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  PRIMARY KEY (tenant_id, purchase_order_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id)
    REFERENCES supermarket_purchase_orders(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS supermarket_purchase_orders_status_idx
  ON supermarket_purchase_orders (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS supermarket_receipts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  purchase_order_id TEXT NOT NULL,
  receipt_number TEXT NOT NULL,
  branch_id TEXT,
  received_at TEXT NOT NULL,
  received_by TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, receipt_number),
  FOREIGN KEY (tenant_id, purchase_order_id)
    REFERENCES supermarket_purchase_orders(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS supermarket_payments (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  purchase_order_id TEXT,
  supplier_id TEXT,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  payment_date TEXT NOT NULL,
  payment_method TEXT,
  reference TEXT,
  recorded_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS supermarket_payments_supplier_idx
  ON supermarket_payments (tenant_id, supplier_id, payment_date DESC);

CREATE TABLE IF NOT EXISTS supermarket_branches (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  code TEXT,
  address TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS supermarket_branch_inventory (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, branch_id, product_id),
  FOREIGN KEY (tenant_id, branch_id)
    REFERENCES supermarket_branches(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS supermarket_branch_transfers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  transfer_number TEXT NOT NULL,
  from_branch_id TEXT NOT NULL,
  to_branch_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_transit', 'completed', 'cancelled')),
  notes TEXT,
  initiated_by TEXT,
  received_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, transfer_number)
);

CREATE TABLE IF NOT EXISTS supermarket_branch_transfer_lines (
  tenant_id TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (tenant_id, transfer_id, id),
  FOREIGN KEY (tenant_id, transfer_id)
    REFERENCES supermarket_branch_transfers(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS supermarket_report_snapshots (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  snapshot_type TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  payload_json TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS supermarket_report_snapshots_tenant_idx
  ON supermarket_report_snapshots (tenant_id, snapshot_type, created_at DESC);