-- Normalize known legacy display-symbol values to canonical ISO codes.
-- Monetary values are not changed; transaction history retains its recorded currency.
UPDATE tenants SET currency = 'USD' WHERE currency = '$';
UPDATE tenants SET currency = 'EUR' WHERE currency = char(8364);
UPDATE tenants SET currency = 'GBP' WHERE currency = char(163);
UPDATE tenants SET currency = 'CAD' WHERE currency = 'CAD $';
UPDATE tenants SET currency = 'AUD' WHERE currency = 'AUD $';
