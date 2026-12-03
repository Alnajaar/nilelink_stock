/**
 * Seeds 100,000 real ledger sales and reports dashboard query timings.
 *
 * Run with: npx tsx scripts/pos-dashboard-perf.ts
 */
import { performance } from 'node:perf_hooks';
import { createPosBackend, demoSessionCookie, POS_BRANCH_ID, POS_TENANT_ID } from './e2e-pos-backend';

const SALE_COUNT = 100_000;

async function main(): Promise<void> {
  const backend = await createPosBackend();
  try {
    const { sqlite } = backend;
    const date = new Date().toISOString().slice(0, 10);
    const [year, month, day] = date.split('-').map(Number);
    const insertSale = sqlite.prepare(
      `INSERT INTO pos_sales
         (id, tenant_id, branch_id, register_session_id, cashier_id, device_id, device_sequence,
          client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
          total_minor, created_at)
       VALUES (?, ?, ?, 'register-session-front', 'user-cashier', 'perf-device', ?, ?, ?, 'USD',
               250, 13, 0, 263, ?)`
    );
    const insertItem = sqlite.prepare(
      `INSERT INTO pos_sale_items
         (id, tenant_id, sale_id, item_id, item_name, quantity_milli, unit_price_minor, tax_rate_bps,
          tax_inclusive, line_subtotal_minor, line_tax_minor, line_total_minor)
       VALUES (?, ?, ?, 'juice-01', 'Citrus Juice', 1000, 250, 500, 0, 250, 13, 263)`
    );

    const seedStart = performance.now();
    sqlite.exec('BEGIN');
    for (let index = 1; index <= SALE_COUNT; index += 1) {
      const createdAt = new Date(Date.UTC(year, month - 1, day, index % 24, index % 60, 0, 0)).toISOString();
      insertSale.run(`perf-sale-${index}`, POS_TENANT_ID, POS_BRANCH_ID, index,
        `perf-sale-${index}`, `perf-hash-${index}`, createdAt);
      insertItem.run(`perf-item-${index}`, POS_TENANT_ID, `perf-sale-${index}`);
    }
    sqlite.exec('COMMIT');
    // 0031 dashboards read the bounded summary tables. This harness seeds the
    // ledger directly for scale, so populate those tables with the same
    // one-time backfill shape the migration uses for pre-0031 sale rows.
    sqlite.exec('BEGIN');
    sqlite.prepare(
      `INSERT OR IGNORE INTO pos_sales_day_summary
         (tenant_id, branch_id, day, sale_count, revenue_minor, tax_minor)
       SELECT tenant_id, branch_id, substr(created_at, 1, 10), COUNT(*),
              COALESCE(SUM(total_minor), 0), COALESCE(SUM(tax_minor), 0)
         FROM pos_sales GROUP BY 1, 2, 3`
    ).run();
    sqlite.prepare(
      `INSERT OR IGNORE INTO pos_sales_hour_summary
         (tenant_id, branch_id, day, hour, sale_count, total_minor)
       SELECT tenant_id, branch_id, substr(created_at, 1, 10),
              CAST(strftime('%H', created_at) AS INTEGER), COUNT(*),
              COALESCE(SUM(total_minor), 0)
         FROM pos_sales GROUP BY 1, 2, 3, 4`
    ).run();
    sqlite.prepare(
      `INSERT OR IGNORE INTO pos_sales_item_summary
         (tenant_id, branch_id, day, item_id, item_name, quantity_milli, total_minor)
       SELECT s.tenant_id, s.branch_id, substr(s.created_at, 1, 10), si.item_id,
              COALESCE(MAX(si.item_name), ''), SUM(si.quantity_milli),
              COALESCE(SUM(si.line_total_minor), 0)
         FROM pos_sale_items si
         JOIN pos_sales s ON s.tenant_id = si.tenant_id AND s.id = si.sale_id
        GROUP BY 1, 2, 3, 4`
    ).run();
    sqlite.prepare(
      `INSERT OR IGNORE INTO pos_sales_cashier_summary
         (tenant_id, branch_id, day, cashier_id, shift_id, cashier_name, sale_count, total_minor)
       SELECT s.tenant_id, s.branch_id, substr(s.created_at, 1, 10), s.cashier_id,
              COALESCE(s.shift_id, ''), COALESCE(MAX(u.name), ''), COUNT(*),
              COALESCE(SUM(s.total_minor), 0)
         FROM pos_sales s
         LEFT JOIN users u ON u.id = s.cashier_id AND u.tenant_id = s.tenant_id
        GROUP BY 1, 2, 3, 4, 5`
    ).run();
    sqlite.exec('COMMIT');
    const seedMs = performance.now() - seedStart;

    const row = sqlite.prepare('SELECT COUNT(*) AS count FROM pos_sales WHERE tenant_id = ?')
      .get(POS_TENANT_ID) as { count: number };
    const url = `${backend.url}/api/pos/dashboard?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&date=${date}`;
    const headers = { cookie: demoSessionCookie('manager') };

    async function timeRequest(): Promise<number> {
      const start = performance.now();
      const response = await backend.handle(new Request(url, { headers }));
      const body = await response.arrayBuffer();
      if (response.status !== 200) {
        throw new Error(`dashboard returned ${response.status}: ${Buffer.from(body).toString('utf8')}`);
      }
      const parsed = JSON.parse(Buffer.from(body).toString('utf8')) as {
        dashboard: { kind: string; transactionCountToday: number };
      };
      if (parsed.dashboard.kind !== 'manager' || parsed.dashboard.transactionCountToday !== SALE_COUNT) {
        throw new Error('dashboard payload did not include the seeded sales');
      }
      return performance.now() - start;
    }

    const coldMs = await timeRequest();
    const warmRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) warmRuns.push(await timeRequest());
    const warmAverage = warmRuns.reduce((sum, value) => sum + value, 0) / warmRuns.length;

    console.log(`Seeded sales in database: ${row.count}`);
    console.log(`Seed time for ${SALE_COUNT} sales: ${seedMs.toFixed(1)} ms`);
    console.log(`Dashboard query (first run): ${coldMs.toFixed(1)} ms`);
    console.log(`Dashboard query (warm, 3 runs): ${warmRuns.map(value => value.toFixed(1)).join(', ')} ms`);
    console.log(`Dashboard query (warm average): ${warmAverage.toFixed(1)} ms`);
  } finally {
    await backend.close();
  }
}

void main();
