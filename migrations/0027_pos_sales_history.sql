-- 0027: Searchable supermarket POS sales history.
-- Additive only: no ledger row is rewritten, so the append-only guards stay armed.
ALTER TABLE pos_sales ADD COLUMN customer TEXT;
ALTER TABLE pos_sale_items ADD COLUMN barcode TEXT;

CREATE INDEX IF NOT EXISTS pos_sales_history_customer_idx
  ON pos_sales (tenant_id, branch_id, customer);
CREATE INDEX IF NOT EXISTS pos_sales_history_cashier_idx
  ON pos_sales (tenant_id, branch_id, cashier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pos_sales_history_register_idx
  ON pos_sales (tenant_id, branch_id, register_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pos_sales_history_receipt_idx
  ON pos_sales (tenant_id, branch_id, client_sale_id);
CREATE INDEX IF NOT EXISTS pos_sale_items_history_barcode_idx
  ON pos_sale_items (tenant_id, barcode);
CREATE INDEX IF NOT EXISTS pos_payments_history_method_idx
  ON pos_payments (tenant_id, sale_id, method);
CREATE INDEX IF NOT EXISTS pos_audit_log_history_entity_idx
  ON pos_audit_log (tenant_id, entity_type, entity_id, action);
