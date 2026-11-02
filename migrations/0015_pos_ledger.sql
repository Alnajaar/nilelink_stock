-- 0015: append-only POS ledger, register sessions, branch scope and PIN sessions.
-- Reversible by dropping the POS tables/triggers and branch table after the code
-- no longer reads them. Existing tenant and inventory records are not rewritten.

CREATE TABLE pos_branches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

INSERT INTO pos_branches (id, tenant_id, name, created_at)
SELECT id, id, name, created_at FROM tenants;

CREATE TRIGGER tenants_create_pos_branch
AFTER INSERT ON tenants
BEGIN
  INSERT INTO pos_branches (id, tenant_id, name, created_at)
  VALUES (NEW.id, NEW.id, NEW.name, NEW.created_at);
END;

CREATE TABLE pos_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  require_active_shift INTEGER NOT NULL DEFAULT 0 CHECK (require_active_shift IN (0, 1)),
  allow_negative_stock INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0, 1)),
  refund_manager_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (refund_manager_limit_minor >= 0),
  tax_rounding TEXT NOT NULL DEFAULT 'half_up' CHECK (tax_rounding = 'half_up')
);

CREATE TABLE pos_registers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id)
);

CREATE TABLE pos_register_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  opened_by TEXT NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  opening_float_minor INTEGER NOT NULL CHECK (opening_float_minor >= 0),
  closed_by TEXT REFERENCES users(id),
  closed_at TEXT,
  counted_cash_minor INTEGER CHECK (counted_cash_minor IS NULL OR counted_cash_minor >= 0),
  blind_count INTEGER NOT NULL DEFAULT 0 CHECK (blind_count IN (0, 1)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  FOREIGN KEY (tenant_id, register_id) REFERENCES pos_registers(tenant_id, id),
  CHECK ((closed_at IS NULL AND closed_by IS NULL) OR (closed_at IS NOT NULL AND closed_by IS NOT NULL))
);

CREATE UNIQUE INDEX pos_one_open_session_per_register
  ON pos_register_sessions (tenant_id, register_id) WHERE closed_at IS NULL;
CREATE INDEX pos_sessions_branch_idx
  ON pos_register_sessions (tenant_id, branch_id, opened_at DESC);

CREATE TABLE pos_pin_sessions (
  token_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id)
);
CREATE INDEX pos_pin_sessions_expiry_idx ON pos_pin_sessions (expires_at);

CREATE TABLE pos_manager_overrides (
  nonce TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  approver_id TEXT NOT NULL REFERENCES users(id),
  permission TEXT NOT NULL,
  reason TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id)
);

CREATE TABLE pos_sales (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  branch_id TEXT NOT NULL,
  register_session_id TEXT NOT NULL,
  cashier_id TEXT NOT NULL REFERENCES users(id),
  shift_id TEXT,
  device_id TEXT NOT NULL,
  device_sequence INTEGER NOT NULL CHECK (device_sequence > 0),
  client_sale_id TEXT NOT NULL,
  client_payload_hash TEXT NOT NULL,
  currency TEXT NOT NULL,
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL CHECK (tax_minor >= 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, client_sale_id),
  UNIQUE (tenant_id, branch_id, device_id, device_sequence),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  FOREIGN KEY (tenant_id, register_session_id) REFERENCES pos_register_sessions(tenant_id, id)
);
CREATE INDEX pos_sales_register_idx ON pos_sales (tenant_id, register_session_id, created_at);
  CREATE TRIGGER pos_sales_device_sequence_monotonic
  BEFORE INSERT ON pos_sales
  WHEN NEW.device_sequence <= COALESCE((
    SELECT MAX(device_sequence) FROM pos_sales
    WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND device_id = NEW.device_id
  ), 0)
  BEGIN SELECT RAISE(ABORT, 'pos_device_sequence_replayed'); END;

CREATE TABLE pos_sale_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  sku TEXT,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  tax_rate_bps INTEGER NOT NULL CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  tax_inclusive INTEGER NOT NULL CHECK (tax_inclusive IN (0, 1)),
  line_subtotal_minor INTEGER NOT NULL CHECK (line_subtotal_minor >= 0),
  line_tax_minor INTEGER NOT NULL CHECK (line_tax_minor >= 0),
  line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id)
);
CREATE INDEX pos_sale_items_sale_idx ON pos_sale_items (tenant_id, sale_id);

CREATE TABLE pos_payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'other', 'store_credit')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  reference TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id)
);

CREATE TABLE pos_refunds (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  register_session_id TEXT NOT NULL,
  requested_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  reason TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'card', 'other', 'store_credit')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  status TEXT NOT NULL CHECK (status IN ('posted', 'review')),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  FOREIGN KEY (tenant_id, register_session_id) REFERENCES pos_register_sessions(tenant_id, id)
);

CREATE TABLE pos_refund_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  refund_id TEXT NOT NULL,
  sale_item_id TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
  restock INTEGER NOT NULL CHECK (restock IN (0, 1)),
  FOREIGN KEY (tenant_id, refund_id) REFERENCES pos_refunds(tenant_id, id),
  FOREIGN KEY (tenant_id, sale_item_id) REFERENCES pos_sale_items(tenant_id, id)
);

  CREATE TRIGGER pos_refund_quantity_limit
  BEFORE INSERT ON pos_refund_items
  WHEN COALESCE((
    SELECT SUM(ri.quantity_milli) FROM pos_refund_items ri
    JOIN pos_refunds r ON r.id = ri.refund_id AND r.tenant_id = ri.tenant_id
    WHERE ri.tenant_id = NEW.tenant_id AND ri.sale_item_id = NEW.sale_item_id AND r.status = 'posted'
  ), 0) + NEW.quantity_milli > (
    SELECT si.quantity_milli FROM pos_sale_items si
    WHERE si.tenant_id = NEW.tenant_id AND si.id = NEW.sale_item_id
  )
  BEGIN SELECT RAISE(ABORT, 'pos_refund_quantity_exceeded'); END;

CREATE TABLE pos_cash_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  register_session_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('pay_in', 'pay_out')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  reason TEXT NOT NULL,
  client_movement_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, client_movement_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  FOREIGN KEY (tenant_id, register_session_id) REFERENCES pos_register_sessions(tenant_id, id)
);

CREATE TABLE pos_stock_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  sale_item_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  quantity_milli INTEGER NOT NULL CHECK (quantity_milli != 0),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('sale', 'refund_restock', 'refund_damaged')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  FOREIGN KEY (tenant_id, sale_item_id) REFERENCES pos_sale_items(tenant_id, id)
);

CREATE TABLE pos_audit_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  branch_id TEXT,
  actor_id TEXT NOT NULL REFERENCES users(id),
  approver_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id)
);
CREATE INDEX pos_audit_log_tenant_idx ON pos_audit_log (tenant_id, created_at DESC);

CREATE TRIGGER pos_sales_no_update BEFORE UPDATE ON pos_sales
BEGIN SELECT RAISE(ABORT, 'pos_sales_are_append_only'); END;
CREATE TRIGGER pos_sales_no_delete BEFORE DELETE ON pos_sales
BEGIN SELECT RAISE(ABORT, 'pos_sales_are_append_only'); END;
CREATE TRIGGER pos_sale_items_no_update BEFORE UPDATE ON pos_sale_items
BEGIN SELECT RAISE(ABORT, 'pos_sale_items_are_append_only'); END;
CREATE TRIGGER pos_sale_items_no_delete BEFORE DELETE ON pos_sale_items
BEGIN SELECT RAISE(ABORT, 'pos_sale_items_are_append_only'); END;
CREATE TRIGGER pos_payments_no_update BEFORE UPDATE ON pos_payments
BEGIN SELECT RAISE(ABORT, 'pos_payments_are_append_only'); END;
CREATE TRIGGER pos_payments_no_delete BEFORE DELETE ON pos_payments
BEGIN SELECT RAISE(ABORT, 'pos_payments_are_append_only'); END;
CREATE TRIGGER pos_refunds_no_update BEFORE UPDATE ON pos_refunds
BEGIN SELECT RAISE(ABORT, 'pos_refunds_are_append_only'); END;
CREATE TRIGGER pos_refunds_no_delete BEFORE DELETE ON pos_refunds
BEGIN SELECT RAISE(ABORT, 'pos_refunds_are_append_only'); END;
CREATE TRIGGER pos_refund_items_no_update BEFORE UPDATE ON pos_refund_items
BEGIN SELECT RAISE(ABORT, 'pos_refund_items_are_append_only'); END;
CREATE TRIGGER pos_refund_items_no_delete BEFORE DELETE ON pos_refund_items
BEGIN SELECT RAISE(ABORT, 'pos_refund_items_are_append_only'); END;
CREATE TRIGGER pos_cash_movements_no_update BEFORE UPDATE ON pos_cash_movements
BEGIN SELECT RAISE(ABORT, 'pos_cash_movements_are_append_only'); END;
CREATE TRIGGER pos_cash_movements_no_delete BEFORE DELETE ON pos_cash_movements
BEGIN SELECT RAISE(ABORT, 'pos_cash_movements_are_append_only'); END;
CREATE TRIGGER pos_stock_movements_no_update BEFORE UPDATE ON pos_stock_movements
BEGIN SELECT RAISE(ABORT, 'pos_stock_movements_are_append_only'); END;
CREATE TRIGGER pos_stock_movements_no_delete BEFORE DELETE ON pos_stock_movements
BEGIN SELECT RAISE(ABORT, 'pos_stock_movements_are_append_only'); END;
CREATE TRIGGER pos_audit_log_no_update BEFORE UPDATE ON pos_audit_log
BEGIN SELECT RAISE(ABORT, 'pos_audit_log_is_append_only'); END;
CREATE TRIGGER pos_audit_log_no_delete BEFORE DELETE ON pos_audit_log
BEGIN SELECT RAISE(ABORT, 'pos_audit_log_is_append_only'); END;

-- Manual rollback (only after the application no longer uses POS data):
--   DROP TRIGGER IF EXISTS pos_sales_no_update;
--   DROP TRIGGER IF EXISTS pos_sales_no_delete;
--   DROP TRIGGER IF EXISTS pos_sale_items_no_update;
--   DROP TRIGGER IF EXISTS pos_sale_items_no_delete;
--   DROP TRIGGER IF EXISTS pos_payments_no_update;
--   DROP TRIGGER IF EXISTS pos_payments_no_delete;
--   DROP TRIGGER IF EXISTS pos_refunds_no_update;
--   DROP TRIGGER IF EXISTS pos_refunds_no_delete;
--   DROP TRIGGER IF EXISTS pos_refund_items_no_update;
--   DROP TRIGGER IF EXISTS pos_refund_items_no_delete;
--   DROP TRIGGER IF EXISTS pos_cash_movements_no_update;
--   DROP TRIGGER IF EXISTS pos_cash_movements_no_delete;
--   DROP TRIGGER IF EXISTS pos_stock_movements_no_update;
--   DROP TRIGGER IF EXISTS pos_stock_movements_no_delete;
--   DROP TRIGGER IF EXISTS pos_audit_log_no_update;
--   DROP TRIGGER IF EXISTS pos_audit_log_no_delete;
--   DROP TABLE IF EXISTS pos_audit_log;
--   DROP TABLE IF EXISTS pos_stock_movements;
--   DROP TABLE IF EXISTS pos_cash_movements;
--   DROP TABLE IF EXISTS pos_refund_items;
--   DROP TABLE IF EXISTS pos_refunds;
--   DROP TABLE IF EXISTS pos_payments;
--   DROP TABLE IF EXISTS pos_sale_items;
--   DROP TABLE IF EXISTS pos_sales;
--   DROP TABLE IF EXISTS pos_manager_overrides;
--   DROP TABLE IF EXISTS pos_pin_sessions;
--   DROP TABLE IF EXISTS pos_register_sessions;
--   DROP TABLE IF EXISTS pos_registers;
--   DROP TABLE IF EXISTS pos_settings;
--   DROP TRIGGER IF EXISTS tenants_create_pos_branch;
--   DROP TABLE IF EXISTS pos_branches;