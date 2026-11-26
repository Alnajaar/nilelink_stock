-- 0026: Indices for retail dashboard performance
CREATE INDEX IF NOT EXISTS pos_sales_tenant_branch_created_at_idx ON pos_sales (tenant_id, branch_id, created_at);
CREATE INDEX IF NOT EXISTS pos_sale_items_tenant_sale_item_idx ON pos_sale_items (tenant_id, sale_id, item_id);
CREATE INDEX IF NOT EXISTS pos_sale_items_tenant_item_idx ON pos_sale_items (tenant_id, item_id);
CREATE INDEX IF NOT EXISTS pos_refunds_tenant_branch_created_at_idx ON pos_refunds (tenant_id, branch_id, created_at);
CREATE INDEX IF NOT EXISTS pos_cash_movements_tenant_branch_created_at_idx ON pos_cash_movements (tenant_id, branch_id, created_at);
