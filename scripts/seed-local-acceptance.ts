import { DatabaseSync } from 'node:sqlite';
import { resolve, sep } from 'node:path';
import { createSupermarketDemoProducts } from '../src/data/supermarketSeed';
import { POS_EMPLOYEE_PIN_PEPPER, seedDemoData } from './e2e-pos-backend';

const LOCAL_PERSIST = resolve('.wrangler', 'local-acceptance');
export const LOCAL_ACCEPTANCE_TENANT_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_ACCEPTANCE_BRANCH_ID = LOCAL_ACCEPTANCE_TENANT_ID;
const LOCAL_ACCEPTANCE_SECOND_BRANCH_ID = '00000000-0000-4000-8000-000000000003';
const LOCAL_ACCEPTANCE_OTHER_TENANT_ID = '00000000-0000-4000-8000-000000000004';

export async function seedLocalAcceptance(databasePath: string): Promise<void> {
  const resolvedDatabasePath = resolve(databasePath);
  if (!resolvedDatabasePath.startsWith(`${LOCAL_PERSIST}${sep}`)) {
    throw new Error('Local acceptance seed refused: D1 file is outside .wrangler/local-acceptance.');
  }

  const sqlite = new DatabaseSync(resolvedDatabasePath);
  try {
    const seededTenant = sqlite.prepare(
      'SELECT business_type AS businessType FROM tenants WHERE id = ?'
    ).get(LOCAL_ACCEPTANCE_TENANT_ID) as { businessType: string } | undefined;
    if (seededTenant) {
      if (seededTenant.businessType !== 'supermarket') {
        throw new Error('Local acceptance seed found an existing non-supermarket demo tenant. Use --reset to recreate local data.');
      }
      return;
    }

    const tenantCount = sqlite.prepare('SELECT COUNT(*) AS count FROM tenants').get() as { count: number };
    if (tenantCount.count !== 0) {
      throw new Error('Local acceptance seed refuses to add demo records to a non-empty local tenant database.');
    }

    await seedDemoData(sqlite, {
      registerOpen: true,
      tenantId: LOCAL_ACCEPTANCE_TENANT_ID,
      branchId: LOCAL_ACCEPTANCE_BRANCH_ID,
      secondBranchId: LOCAL_ACCEPTANCE_SECOND_BRANCH_ID,
      otherTenantId: LOCAL_ACCEPTANCE_OTHER_TENANT_ID,
      employeePinPepper: POS_EMPLOYEE_PIN_PEPPER
    });
    sqlite.prepare(
      `UPDATE tenants SET name = ?, admin_email = ?, business_type = ? WHERE id = ?`
    ).run('NileLink Demo Supermarket', 'owner@local.test', 'supermarket', LOCAL_ACCEPTANCE_TENANT_ID);
    sqlite.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run('user-owner');
    sqlite.prepare(
      `DELETE FROM inventory_items WHERE tenant_id = ? AND id IN ('juice-01', 'bread-01', 'milk-01')`
    ).run(LOCAL_ACCEPTANCE_TENANT_ID);

    const insertProduct = sqlite.prepare(
      `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const product of createSupermarketDemoProducts()) {
      insertProduct.run(
        LOCAL_ACCEPTANCE_TENANT_ID,
        product.id,
        product.name,
        product.currentStock,
        JSON.stringify({
          category: product.category,
          unit: product.unit,
          sku: product.sku,
          barcode: product.barcode,
          barcodes: product.barcodes,
          sellPriceMinor: product.sellPriceMinor,
          taxRateBps: product.taxRateBps,
          taxInclusive: product.taxInclusive,
          costMinor: Math.round((product.unitCost || 0) * 100),
          currentStock: product.currentStock,
          minLevel: product.minLevel,
          maxLevel: product.maxLevel,
          archived: false
        }),
        product.lastUpdated
      );
    }
  } finally {
    sqlite.close();
  }
}