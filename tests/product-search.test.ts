import assert from 'node:assert/strict';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { normalizeProductSearchText, ProductSearchIndex } from '../src/services/productSearch';
import type { StockItem } from '../src/types/stock';

function item(id: string, values: Partial<StockItem> = {}): StockItem {
  return {
    id,
    name: values.name || `Product ${id}`,
    nameEn: values.nameEn,
    nameAr: values.nameAr,
    category: values.category || 'General',
    brand: values.brand,
    unit: values.unit || 'piece',
    unitConversions: values.unitConversions,
    openingStock: 1,
    currentStock: 1,
    minLevel: 0,
    maxLevel: 10,
    totalIn: 0,
    totalOut: 0,
    totalWaste: 0,
    barcode: values.barcode,
    barcodes: values.barcodes,
    sku: values.sku,
    archived: values.archived,
    lastUpdated: new Date(0).toISOString()
  };
}

test('Arabic search normalization removes diacritics and folds common letter variants', () => {
  assert.equal(normalizeProductSearchText('مُـحَمَّدٌ آيس كِريم'), 'محمد ايس كريم');
  assert.equal(normalizeProductSearchText('فاكهة'), normalizeProductSearchText('فاكهه'));
  assert.equal(normalizeProductSearchText('على'), normalizeProductSearchText('علي'));
});

test('search matches bilingual names, category, brand, SKU and multiple barcodes', () => {
  const product = item('juice', {
    name: 'Orange Juice',
    nameAr: 'عصير برتقال',
    category: 'Drinks',
    brand: 'Nile Farms',
    sku: 'JUICE-01',
    barcodes: ['0123456789012', '0123456789029']
  });
  const index = new ProductSearchIndex([product]);

  for (const query of ['عصير', 'برتقال', 'drinks', 'nile farms', 'juice-01', '0123456789029']) {
    assert.equal(index.search(query)[0]?.item.id, 'juice', `query: ${query}`);
  }
});

test('lookupCode resolves SKUs, barcodes and ids in constant time', () => {
  const product = item('juice', { sku: 'JUICE-01', barcode: '6900000000001', barcodes: ['6900000000002'] });
  const index = new ProductSearchIndex([product]);

  assert.equal(index.lookupCode('JUICE-01')?.id, 'juice');
  assert.equal(index.lookupCode('juice-01')?.id, 'juice');
  assert.equal(index.lookupCode('6900000000002')?.id, 'juice');
  assert.equal(index.lookupCode('juice')?.id, 'juice');
  assert.equal(index.lookupCode('unknown'), null);
});

test('category filtering applies before the result limit', () => {
  const products = [
    ...Array.from({ length: 60 }, (_, position) => item(`bakery-${position}`, { category: 'Bakery' })),
    ...Array.from({ length: 5 }, (_, position) => item(`drinks-${position}`, { category: 'Drinks' }))
  ];
  const index = new ProductSearchIndex(products);
  const drinks = index.search('', 60, product => product.category === 'Drinks');

  assert.equal(drinks.length, 5);
  assert.deepEqual(drinks.every(result => result.item.category === 'Drinks'), true);
});

test('archived products are omitted and add/remove updates the index', () => {
  const index = new ProductSearchIndex([item('active', { name: 'Green Tea' }), item('archived', {
    name: 'Old Tea', archived: true
  })]);
  assert.equal(index.search('tea').length, 1);
  index.add(item('new', { name: 'Mint Tea' }));
  assert.equal(index.search('tea').length, 2);
  index.remove('active');
  assert.deepEqual(index.search('green'), []);
});

test('50,000-product indexed search completes under 200 ms', () => {
  const products = Array.from({ length: 50_000 }, (_, position) => item(`sku-${position}`, {
    name: `Product ${position} Fruit Juice`,
    nameAr: `منتج ${position} عصير فاكهة`,
    barcode: `69000000${String(position).padStart(5, '0')}`,
    sku: `SKU-${position}`
  }));
  const index = new ProductSearchIndex(products);
  const started = performance.now();
  const results = index.search('49999 عصير', 20);
  const elapsedMs = performance.now() - started;

  assert.equal(results[0]?.item.id, 'sku-49999');
  assert.ok(elapsedMs < 200, `search took ${elapsedMs.toFixed(1)} ms`);
});
