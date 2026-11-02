/**
 * Writes a SQL seed for a throw-away local D1 so the deployment smoke test can
 * log in with a PIN. Never run against production.
 *
 *   node --import tsx scripts/seed-local-pos.mjs
 *   npx wrangler d1 execute <db> --local --file scripts/.d1-pos-smoke-seed.sql
 */
import { writeFileSync } from 'node:fs';
import { hashPassword, hmacSha256 } from '../functions/api/_lib/security.ts';

const TENANT = process.env.SMOKE_TENANT_ID || 'd1-check';
const BRANCH = process.env.SMOKE_BRANCH_ID || 'd1-check';
const PIN = process.env.SMOKE_PIN || '123456';
const PEPPER = process.env.EMPLOYEE_PIN_PEPPER || 'e2e-pos-pin-pepper-at-least-32-characters';
const NOW = new Date().toISOString();

const hashed = await hashPassword(PIN);
const lookup = await hmacSha256(PEPPER, `${TENANT}:${PIN}`);

const sql = `
INSERT OR REPLACE INTO pos_branches (id, tenant_id, name, active, created_at)
VALUES ('${BRANCH}', '${TENANT}', 'Smoke Branch', 1, '${NOW}');

INSERT OR REPLACE INTO employees
  (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash, role,
   pay_type, pay_rate_minor, pay_period, currency, active, created_at, updated_at)
VALUES ('smoke-employee', '${TENANT}', '${BRANCH}', 'd1-user', 'Smoke Manager',
        '${hashed.hash}', '${hashed.salt}', '${lookup}', 'manager',
        'hourly', 0, 'monthly', 'USD', 1, '${NOW}', '${NOW}');

INSERT OR REPLACE INTO pos_settings
  (tenant_id, require_active_shift, allow_negative_stock, refund_manager_limit_minor,
   max_discount_bps, tax_on_discounted_base)
VALUES ('${TENANT}', 0, 0, 0, 1000, 1);

INSERT OR REPLACE INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at)
VALUES ('smoke-register', '${TENANT}', '${BRANCH}', 'Smoke Register', 1, 'd1-user', '${NOW}');

INSERT OR REPLACE INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
VALUES ('${TENANT}', 'smoke-item', 'Smoke Item', 100,
  '{"category":"Test","unit":"unit","sku":"SMOKE-1","barcode":"999000111","barcodes":["999000111"],"sellPriceMinor":250,"taxRateBps":500,"taxInclusive":false,"currentStock":100,"archived":false}',
  '${NOW}');
`;

writeFileSync('scripts/.d1-pos-smoke-seed.sql', sql);
console.log(`Wrote scripts/.d1-pos-smoke-seed.sql for tenant ${TENANT} / branch ${BRANCH} / PIN ${PIN}`);
