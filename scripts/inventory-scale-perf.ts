/**
 * Seeds a 50,000-product supermarket catalog and reports catalog search timings.
 *
 * Run with: npm run perf:inventory-scale
 */
import { performance } from 'node:perf_hooks';
import { createPosBackend, demoSessionCookie, POS_TENANT_ID } from './e2e-pos-backend';

const PRODUCT_COUNT = 50_000;
const TARGET_MS = 200;

async function main(): Promise<void> {
  const backend = await createPosBackend();
  try {
    const timestamp = new Date().toISOString();
    const insert = backend.sqlite.prepare(
      `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    const seedStarted = performance.now();
    backend.sqlite.exec('BEGIN');
    for (let index = 0; index < PRODUCT_COUNT; index += 1) {
      const id = `perf-product-${index}`;
      const name = index === PRODUCT_COUNT - 1 ? 'بطانة حليب طازج' : `Product ${index} Fresh Food`;
      insert.run(
        POS_TENANT_ID,
        id,
        name,
        100,
        JSON.stringify({
          name,
          nameAr: index === PRODUCT_COUNT - 1 ? 'حليب طازج كامل الدسم' : `منتج ${index} طعام طازج`,
          sku: `PERF-${String(index).padStart(6, '0')}`,
          barcode: `690${String(index).padStart(10, '0')}`,
          category: 'Dairy',
          unit: 'piece',
          sellPriceMinor: 250,
          costMinor: 100,
          currentStock: 100,
          minLevel: 10,
          maxLevel: 500,
          archived: false
        }),
        timestamp
      );
    }
    backend.sqlite.exec('COMMIT');
    const seedMs = performance.now() - seedStarted;

    const path = `/api/inventory/catalog/search?tenantId=${POS_TENANT_ID}&q=${encodeURIComponent('طازج كامل الدسم')}&pageSize=20`;
    const search = async (): Promise<{ queryMs: number; total: number; firstId: string | undefined }> => {
      const response = await backend.call(path, { headers: { cookie: demoSessionCookie('manager') } });
      if (!response.ok) throw new Error(`search failed with ${response.status}: ${await response.text()}`);
      const body = await response.json() as {
        queryMs: number;
        total: number;
        items: Array<{ id: string }>;
      };
      return { queryMs: body.queryMs, total: body.total, firstId: body.items[0]?.id };
    };

    const first = await search();
    const warm: number[] = [];
    for (let index = 0; index < 3; index += 1) warm.push((await search()).queryMs);
    const warmAverage = warm.reduce((sum, value) => sum + value, 0) / warm.length;

    console.log(`Seeded ${PRODUCT_COUNT} products in ${seedMs.toFixed(1)} ms`);
    console.log(`First catalog search: ${first.queryMs.toFixed(2)} ms (${first.total} matches, first=${first.firstId ?? 'none'})`);
    console.log(`Warm searches: ${warm.map(value => `${value.toFixed(2)} ms`).join(', ')}`);
    console.log(`Warm average: ${warmAverage.toFixed(2)} ms`);

    if (first.firstId !== 'perf-product-49999') {
      throw new Error(`Arabic-normalized search returned the wrong top result: ${first.firstId ?? 'none'}`);
    }
    if (first.queryMs >= TARGET_MS) {
      throw new Error(`catalog search took ${first.queryMs.toFixed(2)} ms; target is under ${TARGET_MS} ms`);
    }
  } finally {
    await backend.close();
  }
}

void main();
