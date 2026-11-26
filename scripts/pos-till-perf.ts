/**
 * TASK 5 till-speed harness.
 *
 * Measures the client-side hot path that a cashier hits on every scan:
 * 50,000-product index build, Arabic search, exact SKU/barcode resolution and
 * a 500-line cart recalculation. All money remains integer minor units.
 */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { ProductSearchIndex, type ProductSearchItem } from '../src/services/productSearch';
import { calculateCartTotals, calculateSaleLineTotals } from '../shared/posMath';

const PRODUCT_COUNT = 50_000;
const CODE_LOOKUPS = 2_000;
const CART_LINES = 500;
const SEARCH_TARGET_MS = 200;
const CODE_TARGET_MS = 200;
const CART_TARGET_MS = 200;

function products(): ProductSearchItem[] {
  return Array.from({ length: PRODUCT_COUNT }, (_, position) => ({
    id: `sku-${position}`,
    name: `Product ${position} Fruit Juice`,
    nameAr: `منتج ${position} عصير فاكهة`,
    category: position % 2 === 0 ? 'Drinks' : 'Bakery',
    brand: 'Nile Farms',
    sku: `SKU-${position}`,
    barcode: `69000000${String(position).padStart(5, '0')}`,
    barcodes: [`69000001${String(position).padStart(5, '0')}`]
  }));
}

const catalog = products();
const indexStarted = performance.now();
const index = new ProductSearchIndex(catalog);
const indexMs = performance.now() - indexStarted;

const firstSearchStarted = performance.now();
const firstResults = index.search('49999 عصير', 20);
const firstSearchMs = performance.now() - firstSearchStarted;
assert.equal(firstResults[0]?.item.id, 'sku-49999');
assert.ok(firstSearchMs < SEARCH_TARGET_MS, `first search took ${firstSearchMs.toFixed(2)} ms`);

const warmStarts: number[] = [];
for (let attempt = 0; attempt < 3; attempt += 1) {
  const started = performance.now();
  const results = index.search('عصير فاكهة', 20);
  warmStarts.push(performance.now() - started);
  assert.ok(results.length > 0);
}
const warmAverageMs = warmStarts.reduce((sum, value) => sum + value, 0) / warmStarts.length;

const lookupStarted = performance.now();
for (let attempt = 0; attempt < CODE_LOOKUPS; attempt += 1) {
  const position = (attempt * 97) % PRODUCT_COUNT;
  const code = attempt % 3 === 0
    ? `SKU-${position}`
    : attempt % 3 === 1
      ? `69000000${String(position).padStart(5, '0')}`
      : `sku-${position}`;
  assert.equal(index.lookupCode(code)?.id, `sku-${position}`);
}
const lookupMs = performance.now() - lookupStarted;
assert.ok(lookupMs < CODE_TARGET_MS, `${CODE_LOOKUPS} code lookups took ${lookupMs.toFixed(2)} ms`);

const byId = new Map(catalog.map(item => [item.id, item] as const));
const cart = Array.from({ length: CART_LINES }, (_, position) => ({
  lineId: `line-${position}`,
  itemId: `sku-${(position * 131) % PRODUCT_COUNT}`,
  quantityMilli: 1_000 + position % 5
}));

const cartStarted = performance.now();
const lineTotals = cart.map(line => {
  const item = byId.get(line.itemId);
  assert.ok(item, `missing cart item ${line.itemId}`);
  return calculateSaleLineTotals(25_000, line.quantityMilli, 500, false);
});
const cartTotals = calculateCartTotals(lineTotals, undefined, { taxOnDiscountedBase: true });
const cartMs = performance.now() - cartStarted;
assert.equal(cartTotals.lines.length, CART_LINES);
assert.ok(cartTotals.totalMinor > 0);
assert.ok(cartMs < CART_TARGET_MS, `${CART_LINES}-line cart took ${cartMs.toFixed(2)} ms`);

console.log(`Indexed ${PRODUCT_COUNT} products in ${indexMs.toFixed(1)} ms`);
console.log(`First Arabic search: ${firstSearchMs.toFixed(2)} ms (${firstResults.length} results)`);
console.log(`Warm searches: ${warmStarts.map(value => `${value.toFixed(2)} ms`).join(', ')}`);
console.log(`Warm average: ${warmAverageMs.toFixed(2)} ms`);
console.log(`${CODE_LOOKUPS} exact scan lookups: ${lookupMs.toFixed(2)} ms (${(lookupMs / CODE_LOOKUPS).toFixed(3)} ms each)`);
console.log(`${CART_LINES}-line cart recalculation: ${cartMs.toFixed(2)} ms`);
