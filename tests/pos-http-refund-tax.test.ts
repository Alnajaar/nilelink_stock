/**
 * 0019 migration on a database that already holds posted refunds.
 *
 * The in-memory harness usually applies migrations to an empty database, which
 * hid a real D1 failure: the backfill UPDATEs append-only tables, so the guard
 * trigger has to be lifted and restored around it. This test seeds a refund and
 * its audit row before 0019 runs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

function applyUpTo(sqlite: DatabaseSync, lastFile: string): void {
  const files = readdirSync('migrations').filter(name => name.endsWith('.sql')).sort();
  for (const file of files) {
    if (file > lastFile) break;
    sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  }
}

test('0019 backfills refund tax, keeps the ledger append-only, and is reversible', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  applyUpTo(sqlite, '0018_pos_tax_on_discounted_base.sql');

  const now = '2026-01-01T00:00:00.000Z';
  sqlite.prepare(
    `INSERT INTO tenants (id, name, admin_email, plan_id, status, currency, timezone,
       created_at, paid_until, organization_id, is_multi_branch)
     VALUES ('t1', 'Tenant', 'a@b.c', 'plan-starter', 'ACTIVE', 'USD', 'UTC', ?, '2030-01-01', 'org', 0)`
  ).run(now);
  sqlite.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
     VALUES ('u1', 'a@b.c', 'Owner', 'x', 'x', 'owner', 't1', 1, ?)`
  ).run(now);
  sqlite.prepare(
    `INSERT INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at)
     VALUES ('r1', 't1', 't1', 'Register', 1, 'u1', ?)`
  ).run(now);
  sqlite.prepare(
    `INSERT INTO pos_register_sessions
       (id, tenant_id, branch_id, register_id, opened_by, opened_at, opening_float_minor, blind_count)
     VALUES ('s1', 't1', 't1', 'r1', 'u1', ?, 0, 0)`
  ).run(now);
  sqlite.prepare(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, total_minor, created_at)
     VALUES ('sale1', 't1', 't1', 's1', 'u1', 'dev', 1, 'sale1', 'h', 'USD', 100, 5, 105, ?)`
  ).run(now);
  sqlite.prepare(
    `INSERT INTO pos_sale_items
       (id, tenant_id, sale_id, item_id, item_name, quantity_milli, unit_price_minor,
        tax_rate_bps, tax_inclusive, line_subtotal_minor, line_tax_minor, line_total_minor)
     VALUES ('li1', 't1', 'sale1', 'item1', 'Item', 1000, 100, 500, 0, 100, 5, 105)`
  ).run();
  // Two pre-existing refunds with audit rows but no tax columns yet.
  for (const [refundId, amount] of [['ref1', 50], ['ref2', 55]] as const) {
    sqlite.prepare(
      `INSERT INTO pos_refunds
         (id, tenant_id, branch_id, sale_id, register_session_id, requested_by, approved_by, reason,
          payment_method, amount_minor, status, created_at)
       VALUES (?, 't1', 't1', 'sale1', 's1', 'u1', NULL, 'return', 'cash', ?, 'posted', ?)`
    ).run(refundId, amount, now);
    sqlite.prepare(
      `INSERT INTO pos_refund_items (id, tenant_id, refund_id, sale_item_id, quantity_milli, restock)
       VALUES (?, 't1', ?, 'li1', 500, 1)`
    ).run(`ri-${refundId}`, refundId);
    sqlite.prepare(
      `INSERT INTO pos_audit_log
         (id, tenant_id, branch_id, actor_id, action, entity_type, entity_id, before_json, after_json, created_at)
       VALUES (?, 't1', 't1', 'u1', 'sale.refunded', 'refund', ?, '{}', ?, ?)`
    ).run(`audit-${refundId}`, refundId, JSON.stringify({ saleId: 'sale1', amountMinor: amount, taxMinor: 3 }), now);
  }

  sqlite.exec(readFileSync('migrations/0019_pos_refund_tax.sql', 'utf8'));

  const refunds = sqlite.prepare(
    'SELECT id, tax_minor AS taxMinor FROM pos_refunds ORDER BY id'
  ).all() as Array<{ id: string; taxMinor: number }>;
  assert.deepEqual(refunds.map(row => [row.id, row.taxMinor]), [['ref1', 3], ['ref2', 3]]);

  const items = sqlite.prepare(
    'SELECT refund_id AS refundId, tax_minor AS taxMinor FROM pos_refund_items ORDER BY refund_id'
  ).all() as Array<{ refundId: string; taxMinor: number }>;
  assert.deepEqual(items.map(row => [row.refundId, row.taxMinor]), [['ref1', 3], ['ref2', 3]]);

  // The guard is back: posted refunds stay append-only after the backfill.
  assert.throws(
    () => sqlite.prepare("UPDATE pos_refunds SET reason = 'x' WHERE id = 'ref1'").run(),
    /pos_refunds_are_append_only/
  );
  assert.throws(
    () => sqlite.prepare('DELETE FROM pos_refund_items WHERE refund_id = ?').run('ref1'),
    /pos_refund_items_are_append_only/
  );

  // Reversible: the columns can be dropped again without touching the guard.
  sqlite.exec('ALTER TABLE pos_refunds DROP COLUMN tax_minor;');
  const reopened = sqlite.prepare(
    "SELECT COUNT(*) AS count FROM pos_refunds WHERE id = 'ref1'"
  ).get() as { count: number };
  assert.equal(reopened.count, 1);
});
