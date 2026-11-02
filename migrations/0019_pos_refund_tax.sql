-- 0019: store refund tax in real columns instead of only in the audit JSON.
--
-- Additive and reversible: dropping the two columns restores the previous
-- shape; the only data rewritten is the backfill below.
--
-- The backfill has to UPDATE pos_refunds / pos_refund_items, which are guarded
-- by append-only triggers. The guard is dropped for the duration of the
-- backfill and immediately recreated with the exact original definition, so an
-- existing database with refund rows migrates without weakening the ledger.
--
-- Backfill:
--   * refund-level tax comes from the `sale.refunded` audit row written by
--     earlier releases (`after_json.taxMinor`);
--   * per-line tax is the refund-level tax prorated by refunded quantity
--     within that refund, because the audit row never carried line detail.

ALTER TABLE pos_refunds
  ADD COLUMN tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0);

ALTER TABLE pos_refund_items
  ADD COLUMN tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0);

DROP TRIGGER IF EXISTS pos_refunds_no_update;
UPDATE pos_refunds
SET tax_minor = COALESCE((
  SELECT CAST(json_extract(a.after_json, '$.taxMinor') AS INTEGER)
  FROM pos_audit_log a
  WHERE a.tenant_id = pos_refunds.tenant_id
    AND a.action = 'sale.refunded'
    AND a.entity_id = pos_refunds.id
  LIMIT 1
), 0);
CREATE TRIGGER pos_refunds_no_update BEFORE UPDATE ON pos_refunds
BEGIN SELECT RAISE(ABORT, 'pos_refunds_are_append_only'); END;

DROP TRIGGER IF EXISTS pos_refund_items_no_update;
UPDATE pos_refund_items
SET tax_minor = COALESCE((
  SELECT (r.tax_minor * pos_refund_items.quantity_milli + totals.quantity / 2) / totals.quantity
  FROM pos_refunds r
  JOIN (
    SELECT refund_id, SUM(quantity_milli) AS quantity
    FROM pos_refund_items
    GROUP BY refund_id
  ) totals ON totals.refund_id = r.id
  WHERE r.id = pos_refund_items.refund_id AND totals.quantity > 0
), 0);
CREATE TRIGGER pos_refund_items_no_update BEFORE UPDATE ON pos_refund_items
BEGIN SELECT RAISE(ABORT, 'pos_refund_items_are_append_only'); END;
