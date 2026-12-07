import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPosBackend,
  demoSessionCookie,
  POS_OTHER_TENANT_ID,
  POS_TENANT_ID
} from '../scripts/e2e-pos-backend.ts';

const MANAGER_COOKIE = demoSessionCookie('manager');
const CASHIER_COOKIE = demoSessionCookie('cashier');
const CAFE_COOKIE = demoSessionCookie('cafe');

function headers(cookie = MANAGER_COOKIE): HeadersInit {
  return { cookie };
}

test('supermarket inventory catalog search, scan lookup, bulk edit and reports are tenant-scoped', async () => {
  const backend = await createPosBackend();
  try {
    const timestamp = new Date().toISOString();
    const expiryDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const categoryCreate = await backend.call('/api/inventory/categories', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: POS_TENANT_ID,
        name: 'Fresh Produce',
        nameAr: 'خضروات طازجة',
        color: '#16A34A',
        imageUrl: 'https://example.test/produce.webp',
        sortOrder: 2
      })
    });
    assert.equal(categoryCreate.status, 200, await categoryCreate.clone().text());
    const createdCategory = (await categoryCreate.json() as { category: { id: string; color: string } }).category;
    assert.match(createdCategory.id, /^[a-zA-Z0-9_-]+$/);
    assert.equal(createdCategory.color, '#16A34A');

    const categoriesResponse = await backend.call(
      `/api/inventory/categories?tenantId=${POS_TENANT_ID}`,
      { headers: headers() }
    );
    assert.equal(categoriesResponse.status, 200);
    const categories = (await categoriesResponse.json() as { categories: Array<{ id: string }> }).categories;
    assert.equal(categories.some(category => category.id === createdCategory.id), true);

    const unsafeCategoryImage = await backend.call('/api/inventory/categories', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: POS_TENANT_ID, name: 'Unsafe', color: '#123456', imageUrl: 'javascript:alert(1)' })
    });
    assert.equal(unsafeCategoryImage.status, 400);

    const cashierCategoryWrite = await backend.call('/api/inventory/categories', {
      method: 'POST',
      headers: { ...headers(CASHIER_COOKIE), 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: POS_TENANT_ID, name: 'Cashier category', color: '#123456' })
    });
    assert.equal(cashierCategoryWrite.status, 403);

    const crossTenantCategories = await backend.call(
      `/api/inventory/categories?tenantId=${POS_TENANT_ID}`,
      { headers: headers(CAFE_COOKIE) }
    );
    assert.equal(crossTenantCategories.status, 403);

    backend.sqlite.prepare(
      `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      POS_TENANT_ID,
      'arabic-milk-01',
      'Arabic Milk',
      40,
      JSON.stringify({
        name: 'Arabic Milk',
        nameAr: 'حليب كامل الدسم',
        sku: 'AR-MILK-01',
        barcode: '6900000099999',
        category: 'Fresh Produce',
        unit: 'bottle',
        sellPriceMinor: 425,
        costMinor: 180,
        currentStock: 40,
        minLevel: 10,
        maxLevel: 100,
        archived: false
      }),
      timestamp
    );

    const categoryRename = await backend.call(
      `/api/inventory/categories/${createdCategory.id}?tenantId=${POS_TENANT_ID}`,
      {
        method: 'PUT',
        headers: { ...headers(), 'content-type': 'application/json' },
        body: JSON.stringify({
          tenantId: POS_TENANT_ID,
          id: createdCategory.id,
          previousName: 'Fresh Produce',
          name: 'Produce & Greens',
          color: '#16A34A',
          sortOrder: 2
        })
      }
    );
    assert.equal(categoryRename.status, 200, await categoryRename.clone().text());
    const renamedItem = backend.sqlite.prepare(
      'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).get(POS_TENANT_ID, 'arabic-milk-01') as { dataJson: string };
    assert.equal((JSON.parse(renamedItem.dataJson) as { category: string }).category, 'Produce & Greens');

    const categoryDelete = await backend.call(
      `/api/inventory/categories/${createdCategory.id}?tenantId=${POS_TENANT_ID}`,
      { method: 'DELETE', headers: headers() }
    );
    assert.equal(categoryDelete.status, 200);

    const searchResponse = await backend.call(
      `/api/inventory/catalog/search?tenantId=${POS_TENANT_ID}&q=${encodeURIComponent('حليب')}`,
      { headers: headers() }
    );
    assert.equal(searchResponse.status, 200);
    const search = await searchResponse.json() as {
      success: boolean;
      items: Array<Record<string, unknown>>;
      total: number;
      page: number;
      pageSize: number;
      queryMs: number;
    };
    assert.equal(search.success, true);
    assert.equal(search.total, 2);
    assert.equal(search.items.some(item => item.id === 'arabic-milk-01'), true);
    assert.equal(search.page, 1);
    assert.equal(search.pageSize, 100);
    assert.equal(typeof search.queryMs, 'number');

    const lookupResponse = await backend.call(
      `/api/inventory/catalog/lookup?tenantId=${POS_TENANT_ID}&q=6900000099999`,
      { headers: headers() }
    );
    assert.equal(lookupResponse.status, 200);
    const lookup = await lookupResponse.json() as { item: { id: string } | null };
    assert.equal(lookup.item?.id, 'arabic-milk-01');

    const bulkResponse = await backend.call('/api/inventory/catalog/bulk', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: POS_TENANT_ID,
        ids: ['arabic-milk-01'],
        patch: { minLevel: 15, supplierId: 'supplier-dairy' }
      })
    });
    assert.equal(bulkResponse.status, 200);
    const bulk = await bulkResponse.json() as { updated: number };
    assert.equal(bulk.updated, 1);
    const updated = backend.sqlite.prepare(
      'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).get(POS_TENANT_ID, 'arabic-milk-01') as { dataJson: string };
    const updatedItem = JSON.parse(updated.dataJson) as Record<string, unknown>;
    assert.equal(updatedItem.minLevel, 15);
    assert.equal(updatedItem.supplierId, 'supplier-dairy');

    const receivingResponse = await backend.call('/api/inventory/catalog/receiving', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: POS_TENANT_ID,
        branchId: POS_TENANT_ID,
        supplierId: 'supplier-dairy',
        invoiceNo: 'INV-001',
        lines: [{
          productId: 'arabic-milk-01',
          quantity: 12,
          batchNumber: 'BATCH-001',
          expiryDate,
          sellPriceMinor: 450,
          costMinor: 190
        }]
      })
    });
    assert.equal(receivingResponse.status, 200);
    const receiving = await receivingResponse.json() as { recorded: number };
    assert.equal(receiving.recorded, 1);

    const batchesResponse = await backend.call(
      `/api/inventory/catalog/batches?tenantId=${POS_TENANT_ID}&expiringDays=365`,
      { headers: headers() }
    );
    assert.equal(batchesResponse.status, 200);
    const batches = await batchesResponse.json() as { rows: Array<{ batchNumber: string; expiryDate: string }> };
    assert.equal(batches.rows[0]?.batchNumber, 'BATCH-001');
    assert.equal(batches.rows[0]?.expiryDate, expiryDate);

    const pricesResponse = await backend.call(
      `/api/inventory/catalog/price-history?tenantId=${POS_TENANT_ID}&supplierId=supplier-dairy`,
      { headers: headers() }
    );
    assert.equal(pricesResponse.status, 200);
    const prices = await pricesResponse.json() as { rows: Array<{ sellPriceMinor: number; costMinor: number }> };
    assert.equal(prices.rows[0]?.sellPriceMinor, 450);
    assert.equal(prices.rows[0]?.costMinor, 190);

    const varianceResponse = await backend.call('/api/inventory/catalog/variance', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({
        tenantId: POS_TENANT_ID,
        branchId: POS_TENANT_ID,
        productId: 'arabic-milk-01',
        systemQty: 40,
        countedQty: 38,
        countType: 'cycle',
        notes: 'Two damaged bottles'
      })
    });
    assert.equal(varianceResponse.status, 201);
    const variance = await varianceResponse.json() as { variance: number };
    assert.equal(variance.variance, -2);

    const varianceReportResponse = await backend.call(
      `/api/inventory/catalog/variance?tenantId=${POS_TENANT_ID}`,
      { headers: headers() }
    );
    assert.equal(varianceReportResponse.status, 200);
    const varianceReport = await varianceReportResponse.json() as { rows: Array<{ varianceQty: number }> };
    assert.equal(varianceReport.rows[0]?.varianceQty, -2);

    const crossTenantResponse = await backend.call(
      `/api/inventory/catalog/search?tenantId=${POS_TENANT_ID}`,
      { headers: headers(CAFE_COOKIE) }
    );
    assert.equal(crossTenantResponse.status, 403);

    const cafeResponse = await backend.call(
      `/api/inventory/catalog/search?tenantId=${POS_OTHER_TENANT_ID}`,
      { headers: headers(CAFE_COOKIE) }
    );
    assert.equal(cafeResponse.status, 404);
    const cafeBody = await cafeResponse.json() as { error?: string };
    assert.equal(cafeBody.error, 'inventory_scale_not_supported');

    const cashierBulkResponse = await backend.call('/api/inventory/catalog/bulk', {
      method: 'POST',
      headers: { ...headers(CASHIER_COOKIE), 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId: POS_TENANT_ID, ids: ['juice-01'], patch: { minLevel: 1 } })
    });
    assert.equal(cashierBulkResponse.status, 403);
  } finally {
    await backend.close();
  }
});
