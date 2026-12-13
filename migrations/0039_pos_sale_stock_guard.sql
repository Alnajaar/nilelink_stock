CREATE TRIGGER pos_sales_prevent_insufficient_stock
BEFORE INSERT ON pos_sales
WHEN COALESCE((
  SELECT allow_negative_stock
  FROM pos_settings
  WHERE tenant_id = NEW.tenant_id
), 0) != 1
AND EXISTS (
  SELECT 1
  FROM (
    SELECT
      json_extract(line.value, '$.itemId') AS item_id,
      SUM(CAST(json_extract(line.value, '$.quantityMilli') AS REAL)) AS quantity_milli
    FROM json_each(NEW.lines_json) AS line
    GROUP BY json_extract(line.value, '$.itemId')
  ) AS requested
  LEFT JOIN inventory_items AS inventory
    ON inventory.tenant_id = NEW.tenant_id
   AND inventory.id = requested.item_id
  WHERE inventory.id IS NULL
     OR (inventory.current_stock * 1000.0) + 0.00001 < requested.quantity_milli
)
BEGIN
  SELECT RAISE(ABORT, 'pos_insufficient_stock');
END;
