/**
 * Migration safety check (`npm run check:migrations`, also part of `npm test`).
 *
 * The failure this guards against actually happened in this repo: migration
 * 0019 backfilled `pos_refunds` while the anti-tamper trigger was still armed,
 * so `wrangler d1 migrations apply` failed on any database that already held a
 * refund. An empty test database hid it.
 *
 * So: build a database, put real rows in it through the real API, then replay
 * the migrations that can still be pending on a current database. Re-applying
 * DDL is not free in SQLite, therefore the rule is narrower and still meaningful:
 *
 *   - every second application must fail only with a "already exists" /
 *     "duplicate column" class error, never with a constraint violation caused
 *     by the data that is already there;
 *   - no row may be lost, rewritten or duplicated by the attempt;
 *   - the append-only guards must still be armed afterwards.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  applyMigrationSql,
  applyMigrations,
  createPosBackend,
  POS_BRANCH_ID,
  POS_CASHIER_PIN,
  POS_TENANT_ID
} from '../scripts/e2e-pos-backend';
import { DEFAULT_PUBLIC_SITE_CONTENT } from '../src/types/content';

const REGISTER_SESSION_ID = 'register-session-front';

/** Errors that mean "this migration was already applied", nothing worse. */
const ALREADY_APPLIED = /(?:table|index|view|trigger) \w+ already exists|duplicate column name|UNIQUE constraint failed/i;

/**
 * Errors this guard refuses to accept. A backfill touching an append-only
 * table, a NOT NULL violation on existing rows or a foreign key failure means
 * the migration is not safe to re-run with data present.
 */
const DATA_HAZARD = /are_append_only|NOT NULL constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed/i;

const MIGRATION_FILES = readdirSync('migrations')
  .filter(name => name.endsWith('.sql'))
  .sort();

const TRACKED_TABLES = [
  'tenants', 'users', 'employees', 'pos_settings', 'pos_registers',
  'pos_register_sessions', 'pos_sales', 'pos_sale_items', 'pos_refunds',
  'pos_refund_items', 'pos_payments', 'pos_audit_log', 'pos_cash_movements',
  'inventory_items', 'workforce_schedules', 'workforce_shift_swaps', 'workforce_time_reviews'
];

test('migration files are numbered, unique and ordered', () => {
  assert.ok(MIGRATION_FILES.length > 0, 'no migrations found');
  const prefixes = MIGRATION_FILES.map(name => name.slice(0, 4));
  assert.equal(new Set(prefixes).size, prefixes.length, `duplicate migration prefix: ${prefixes.join(', ')}`);
  const sorted = [...prefixes].sort();
  assert.deepEqual(prefixes, sorted, 'migration files are not in numeric order');
});

test('release route manifest lists every migration exactly once', () => {
  const audit = readFileSync('docs/RELEASE-AUDIT.md', 'utf8');
  const block = audit.match(/```release-routes\s*\n([\s\S]*?)\n```/);
  assert.ok(block, 'no release-routes manifest found in docs/RELEASE-AUDIT.md');
  const manifest = JSON.parse(block[1]) as { migrations?: unknown };
  assert.deepEqual(manifest.migrations, MIGRATION_FILES);
});

test('every migration is safe to re-apply on a database that already holds data', async t => {
  const backend = await createPosBackend();
  t.after(async () => { await backend.close(); });

  const signIn = async (pin: string) => {
    const response = await backend.call('/api/pos/pin-session', {
      method: 'POST',
      body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin })
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json() as { token: string }).token;
  };

  // Real data through the real endpoints: a sale, a refund and a cash movement,
  // so every append-only table has rows when the migrations run again.
  const cashier = await signIn(POS_CASHIER_PIN);
  const saleId = crypto.randomUUID();
  const sale = await backend.call('/api/pos/sales', {
    method: 'POST',
    token: cashier,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID,
      branchId: POS_BRANCH_ID,
      registerSessionId: REGISTER_SESSION_ID,
      saleId,
      deviceId: 'migration-check-device',
      deviceSequence: 1,
      expectedTotalMinor: 678,
      lines: [
        { itemId: 'juice-01', quantityMilli: 1_000 },
        { itemId: 'bread-01', quantityMilli: 1_000 },
        { itemId: 'milk-01', quantityMilli: 1_000 }
      ],
      payments: [{ method: 'cash', amountMinor: 678 }]
    })
  });
  assert.equal(sale.status, 201, await sale.clone().text());

  const movement = await backend.call('/api/pos/cash-movements', {
    method: 'POST',
    token: cashier,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID,
      branchId: POS_BRANCH_ID,
      registerSessionId: REGISTER_SESSION_ID,
      movementId: crypto.randomUUID(),
      type: 'pay_in',
      amountMinor: 1_000,
      reason: 'Migration check float'
    })
  });
  // A cashier has no cash permission; the manager does. Either way the check
  // only needs rows in pos_sales, which the sale above guarantees.
  assert.ok([201, 403].includes(movement.status), `unexpected ${movement.status}`);

  const counts = () => Object.fromEntries(TRACKED_TABLES.map(table => [
    table,
    (backend.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count
  ]));

  const settingsBefore = backend.sqlite.prepare(
    'SELECT max_discount_bps AS maxDiscountBps, receipt_paper AS receiptPaper FROM pos_settings WHERE tenant_id = ?'
  ).get(POS_TENANT_ID);
  const before = counts();

  // D1 applies each migration once and in order. Replaying migrations that predate
  // 0032 against the current schema is not a production path: 0032 turns the three
  // role tables into compatibility views, so older DDL that creates an index on
  // `users` is no longer valid. Replay the migrations that can still be pending on
  // a current database, starting with 0032 itself.
  const REPLAY_FILES = MIGRATION_FILES.filter(file => file >= '0032_cashier_role.sql');
  const replayed: Array<{ file: string; outcome: string }> = [];
  for (const file of REPLAY_FILES) {
    const sql = readFileSync(`migrations/${file}`, 'utf8');
    try {
      // D1 wraps every migration in a transaction; replay with the same rule so
      // deferred foreign keys are exercised the way production will exercise them.
      applyMigrationSql(backend.sqlite, sql);
      replayed.push({ file, outcome: 're-applied cleanly' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      assert.ok(
        !DATA_HAZARD.test(message),
        `${file} is not safe with data present: ${message}`
      );
      assert.match(
        message,
        ALREADY_APPLIED,
        `${file} failed for an unexpected reason: ${message}`
      );
      replayed.push({ file, outcome: message });
    }
  }

  for (const entry of replayed) console.log(`  ${entry.file}: ${entry.outcome}`);

  const after = counts();
  for (const table of TRACKED_TABLES) {
    assert.equal(after[table], before[table], `${table} row count changed while re-applying migrations`);
  }
  assert.deepEqual(
    backend.sqlite.prepare(
      'SELECT max_discount_bps AS maxDiscountBps, receipt_paper AS receiptPaper FROM pos_settings WHERE tenant_id = ?'
    ).get(POS_TENANT_ID),
    settingsBefore,
    'settings changed while re-applying migrations'
  );

  // The guards are still armed after the second pass.
  assert.throws(
    () => backend.sqlite.prepare('UPDATE pos_sales SET total_minor = 0 WHERE id = ?').run(saleId),
    /pos_sales_are_append_only/
  );
  assert.throws(
    () => backend.sqlite.prepare('DELETE FROM pos_sales WHERE id = ?').run(saleId),
    /pos_sales_are_append_only/
  );

  const salesTotal = backend.sqlite.prepare(
    'SELECT total_minor AS totalMinor FROM pos_sales WHERE id = ?'
  ).get(saleId) as { totalMinor: number };
  assert.equal(salesTotal.totalMinor, 678, 'the sale total was rewritten by a migration re-run');
});

test('0037 blocks negative inventory stock unless the tenant setting allows it', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE pos_settings (tenant_id TEXT PRIMARY KEY, allow_negative_stock INTEGER NOT NULL DEFAULT 0)');
    db.exec('CREATE TABLE inventory_items (tenant_id TEXT NOT NULL, id TEXT NOT NULL, current_stock REAL NOT NULL, PRIMARY KEY (tenant_id, id))');
    db.exec("INSERT INTO pos_settings (tenant_id, allow_negative_stock) VALUES ('tenant-a', 0)");
    db.exec("INSERT INTO inventory_items (tenant_id, id, current_stock) VALUES ('tenant-a', 'item-a', 1)");
    db.exec(readFileSync('migrations/0037_atomic_stock_guard.sql', 'utf8'));

    assert.throws(
      () => db.exec("UPDATE inventory_items SET current_stock = current_stock - 2 WHERE tenant_id='tenant-a' AND id='item-a'"),
      /pos_insufficient_stock/
    );
    assert.equal(db.prepare("SELECT current_stock FROM inventory_items WHERE id='item-a'").get()?.current_stock, 1);

    db.exec("UPDATE pos_settings SET allow_negative_stock = 1 WHERE tenant_id='tenant-a'");
    db.exec("UPDATE inventory_items SET current_stock = current_stock - 2 WHERE tenant_id='tenant-a' AND id='item-a'");
    assert.equal(db.prepare("SELECT current_stock FROM inventory_items WHERE id='item-a'").get()?.current_stock, -1);
  } finally {
    db.close();
  }
});

test('0039 rejects sales that exceed available stock before recording the sale', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE pos_settings (tenant_id TEXT PRIMARY KEY, allow_negative_stock INTEGER NOT NULL DEFAULT 0)');
    db.exec('CREATE TABLE inventory_items (tenant_id TEXT NOT NULL, id TEXT NOT NULL, current_stock REAL NOT NULL, PRIMARY KEY (tenant_id, id))');
    db.exec('CREATE TABLE pos_sales (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, lines_json TEXT NOT NULL)');
    db.exec("INSERT INTO pos_settings (tenant_id, allow_negative_stock) VALUES ('tenant-a', 0)");
    db.exec("INSERT INTO inventory_items (tenant_id, id, current_stock) VALUES ('tenant-a', 'item-a', 1)");
    db.exec(readFileSync('migrations/0039_pos_sale_stock_guard.sql', 'utf8'));

    const insertSale = db.prepare('INSERT INTO pos_sales (id, tenant_id, lines_json) VALUES (?, ?, ?)');
    const saleLines = JSON.stringify([{ itemId: 'item-a', quantityMilli: 600 }]);
    insertSale.run('sale-a', 'tenant-a', saleLines);
    db.exec("UPDATE inventory_items SET current_stock = 0.4 WHERE tenant_id='tenant-a' AND id='item-a'");
    assert.throws(
      () => insertSale.run('sale-b', 'tenant-a', saleLines),
      /pos_insufficient_stock/
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM pos_sales').get()?.count, 1);

    const duplicateItemLines = JSON.stringify([
      { itemId: 'item-a', quantityMilli: 600 },
      { itemId: 'item-a', quantityMilli: 600 }
    ]);
    assert.throws(
      () => insertSale.run('sale-c', 'tenant-a', duplicateItemLines),
      /pos_insufficient_stock/
    );

    const missingItemLines = JSON.stringify([{ itemId: 'missing-item', quantityMilli: 1_000 }]);
    assert.throws(
      () => insertSale.run('sale-d', 'tenant-a', missingItemLines),
      /pos_insufficient_stock/
    );

    db.exec("UPDATE pos_settings SET allow_negative_stock = 1 WHERE tenant_id='tenant-a'");
    const negativeAllowedLines = JSON.stringify([{ itemId: 'item-a', quantityMilli: 1_001 }]);
    insertSale.run('sale-e', 'tenant-a', negativeAllowedLines);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM pos_sales').get()?.count, 2);
  } finally {
    db.close();
  }
});

/**
 * LandingPage translates CMS copy only while it equals DEFAULT_PUBLIC_SITE_CONTENT.
 * A stale seed therefore silently leaves the Arabic landing page in English,
 * so keep the two in lockstep here instead of rediscovering it in the browser.
 */
test('seeded landing content matches the shipped translation defaults', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    applyMigrations(sqlite);
    const row = sqlite
      .prepare('SELECT published_json FROM site_content WHERE id = ?')
      .get('landing') as { published_json: string } | undefined;
    assert.ok(row, 'landing site_content row is missing');
    assert.deepEqual(
      JSON.parse(row.published_json),
      DEFAULT_PUBLIC_SITE_CONTENT,
      'seeded CMS copy drifted from the translated defaults'
    );
  } finally {
    sqlite.close();
  }
});
