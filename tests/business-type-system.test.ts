import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUSINESS_TYPE_REGISTRY,
  DEFAULT_BUSINESS_TYPE,
  getBusinessType,
  getPrimaryActionLabel,
  defaultViewForBusinessType,
  blockedViewFallbackForBusinessType,
  isBusinessTypeEnabled,
  isViewAllowedForBusinessType,
  isRetailSupplierDirectoryEnabled,
  isRetailPosTeamEnabled
} from '../src/businessTypes';
import { canAccessView } from '../src/services/permissions';
import { createSupermarketDemoProducts, getCatalogCategories, SUPERMARKET_CATEGORIES } from '../src/data/supermarketSeed';
import { DEFAULT_SUBSCRIPTION_PLANS, getDevelopmentStockFallback } from '../src/data/initialData';

test('business type registry includes coffee, restaurant and supermarket variants', () => {
  assert.equal(BUSINESS_TYPE_REGISTRY.coffee_shop.label, 'Coffee Shop');
  assert.equal(BUSINESS_TYPE_REGISTRY.restaurant.label, 'Restaurant');
  assert.equal(BUSINESS_TYPE_REGISTRY.supermarket.label, 'Supermarket');
});

test('legacy tenants without an explicit type default to the cafe experience', () => {
  assert.equal(getBusinessType(undefined), DEFAULT_BUSINESS_TYPE);
  assert.equal(getBusinessType(''), DEFAULT_BUSINESS_TYPE);
  assert.equal(getBusinessType('coffee_shop'), 'coffee_shop');
});

test('module flags vary by business type without breaking existing cafe flows', () => {
  assert.equal(isBusinessTypeEnabled('coffee_shop', 'take_to_bar'), true);
  assert.equal(isBusinessTypeEnabled('restaurant', 'take_to_bar'), true);
  assert.equal(isBusinessTypeEnabled('supermarket', 'take_to_bar'), false);
  assert.equal(isBusinessTypeEnabled('supermarket', 'pos'), true);
  assert.equal(isBusinessTypeEnabled('restaurant', 'pos'), false);
});

test('primary action labels follow the active business type', () => {
  assert.equal(getPrimaryActionLabel('coffee_shop'), 'Take items to Bar');
  assert.equal(getPrimaryActionLabel('restaurant'), 'Take items to Bar');
  assert.equal(getPrimaryActionLabel('supermarket'), 'Point of Sale');
});

test('supermarket view allow-list blocks cafe-only views and keeps retail views', () => {
  assert.equal(isViewAllowedForBusinessType('supermarket', 'take'), false);
  assert.equal(isViewAllowedForBusinessType('supermarket', 'recipes'), false);
  assert.equal(isViewAllowedForBusinessType('supermarket', 'menu'), false);
  assert.equal(isViewAllowedForBusinessType('supermarket', 'pos'), true);
  assert.equal(isViewAllowedForBusinessType('supermarket', 'stock'), true);
  assert.equal(canAccessView('staff', 'take', 'supermarket'), false);
  assert.equal(canAccessView('staff', 'stock', 'supermarket'), true);
});

test('retail supplier directory and POS team copy stay supermarket-only', () => {
  assert.equal(isRetailSupplierDirectoryEnabled('supermarket'), true);
  assert.equal(isRetailSupplierDirectoryEnabled('retail'), true);
  assert.equal(isRetailSupplierDirectoryEnabled('coffee_shop'), false);
  assert.equal(isRetailSupplierDirectoryEnabled('restaurant'), false);
  assert.equal(isRetailSupplierDirectoryEnabled(undefined), false);

  assert.equal(isRetailPosTeamEnabled('supermarket'), true);
  assert.equal(isRetailPosTeamEnabled('coffee_shop'), false);
  assert.equal(isRetailPosTeamEnabled('restaurant'), false);
  assert.equal(isRetailPosTeamEnabled(undefined), false);
});

test('cafe and legacy tenants retain cafe view access', () => {
  assert.equal(isViewAllowedForBusinessType('coffee_shop', 'take'), true);
  assert.equal(isViewAllowedForBusinessType('coffee_shop', 'recipes'), true);
  assert.equal(isViewAllowedForBusinessType(undefined, 'take'), true);
  assert.equal(canAccessView('staff', 'take', 'coffee_shop'), true);
  assert.equal(canAccessView('staff', 'take', undefined), true);
});

test('supermarket modules cannot expose cafe-only pages', () => {
  assert.equal(isBusinessTypeEnabled('supermarket', 'take_to_bar'), false);
  assert.equal(isBusinessTypeEnabled('supermarket', 'recipes'), false);
  assert.equal(isBusinessTypeEnabled('coffee_shop', 'take_to_bar'), true);
  assert.equal(isBusinessTypeEnabled(undefined, 'take_to_bar'), true);
});

test('supermarket cashiers land on POS while managers land on dashboard', () => {
  assert.equal(defaultViewForBusinessType('supermarket', 'staff'), 'pos');
  assert.equal(defaultViewForBusinessType('supermarket', 'manager'), 'overview');
  assert.equal(defaultViewForBusinessType('supermarket', 'admin'), 'overview');
});

test('blocked supermarket views redirect to POS', () => {
  assert.equal(blockedViewFallbackForBusinessType('supermarket'), 'pos');
  assert.equal(blockedViewFallbackForBusinessType('coffee_shop'), null);
});

test('supermarket demo catalog has all requested categories and bilingual barcoded products', () => {
  assert.deepEqual(SUPERMARKET_CATEGORIES, [
    'Dairy', 'Bakery', 'Beverages', 'Produce', 'Meat', 'Frozen', 'Snacks', 'Cleaning', 'Personal Care', 'Household'
  ]);
  const products = createSupermarketDemoProducts(new Date('2026-01-01T00:00:00.000Z'));
  assert.equal(products.length, 40);
  assert.equal(new Set(products.map(product => product.barcode)).size, 40);
  assert.ok(products.every(product => product.nameEn && product.nameAr && product.sellPriceMinor && product.barcode?.length === 13));
  assert.ok(products.every(product => SUPERMARKET_CATEGORIES.includes(product.category as typeof SUPERMARKET_CATEGORIES[number])));
  assert.deepEqual(getCatalogCategories('supermarket'), SUPERMARKET_CATEGORIES);
  assert.ok(getCatalogCategories('coffee_shop').includes('Coffee Beans'));
});

test('development inventory fallback stays cafe-only for legacy tenants', () => {
  assert.deepEqual(getDevelopmentStockFallback('supermarket'), []);
  assert.equal(getDevelopmentStockFallback('coffee_shop').length, 34);
  assert.equal(getDevelopmentStockFallback(undefined).length, 34);
});

test('default subscription plan records retain their existing cafe names', () => {
  assert.equal(DEFAULT_SUBSCRIPTION_PLANS.find(plan => plan.id === 'plan-starter')?.name, 'Espresso Solo / Starter');
  assert.equal(DEFAULT_SUBSCRIPTION_PLANS.find(plan => plan.id === 'plan-pro')?.name, 'Bistro & Roastery Pro');
});
