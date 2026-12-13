-- Enforce non-negative stock at the database boundary unless the tenant explicitly allows negative stock.
-- This makes concurrent POS checkouts fail atomically instead of overselling.

CREATE TRIGGER inventory_items_prevent_negative_stock
BEFORE UPDATE OF current_stock ON inventory_items
WHEN NEW.current_stock < 0
AND COALESCE((
  SELECT allow_negative_stock
  FROM pos_settings
  WHERE tenant_id = NEW.tenant_id
), 0) != 1
BEGIN
  SELECT RAISE(ABORT, 'pos_insufficient_stock');
END;
