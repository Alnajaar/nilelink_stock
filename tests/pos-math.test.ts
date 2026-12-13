import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCartTotals,
  calculateCashChange,
  calculateDiscount,
  calculateRefundBreakdownMinor,
  calculateRefundDeltaMinor,
  calculateSaleLineTotals,
  convertQuantityToBaseMilli,
  discountExceedsLimit,
  formatMinorAmount,
  parseMinorAmount,
  parsePercentToBps,
  validateSplitPayments
} from '../shared/posMath';
import {
  SUPPORTED_CURRENCIES,
  getCurrencyConfig,
  isSupportedCurrencyCode,
  minorToMajor,
  normalizeCurrencyCode
} from '../shared/currency';

test('supported currencies use ISO codes and distinct LBP/SDG symbols', () => {
  assert.deepEqual(SUPPORTED_CURRENCIES.map(currency => currency.code), [
    'USD', 'EUR', 'GBP', 'AED', 'SAR', 'CAD', 'AUD', 'LBP', 'SDG'
  ]);
  assert.equal(normalizeCurrencyCode('$'), 'USD');
  assert.equal(normalizeCurrencyCode('lbp'), 'LBP');
  assert.equal(normalizeCurrencyCode('sdg'), 'SDG');
  assert.equal(getCurrencyConfig('LBP').symbol, 'ل.ل');
  assert.equal(getCurrencyConfig('SDG').symbol, 'ج.س');
  assert.equal(normalizeCurrencyCode('JPY'), 'JPY');
  assert.equal(isSupportedCurrencyCode('JPY'), false);
  assert.equal(isSupportedCurrencyCode('LBP'), true);
  assert.equal(minorToMajor(1_234, 'USD'), 12.34);
  assert.equal(minorToMajor(1_234, 'SDG'), 12.34);
  assert.throws(() => minorToMajor(1.5, 'USD'), /currency_minor_invalid/);
});

test('tax uses integer minor-unit rounding for exclusive and inclusive prices', () => {
  assert.deepEqual(calculateSaleLineTotals(100, 1_000, 500, false), {
    subtotalMinor: 100,
    taxMinor: 5,
    totalMinor: 105
  });
  assert.deepEqual(calculateSaleLineTotals(105, 1_000, 500, true), {
    subtotalMinor: 100,
    taxMinor: 5,
    totalMinor: 105
  });
});

test('fixed and percentage discounts round to minor units and never exceed total', () => {
  assert.deepEqual(calculateDiscount(1_001, { rateBps: 1_000 }), {
    discountMinor: 100,
    totalMinor: 901
  });
  assert.deepEqual(calculateDiscount(100, { amountMinor: 150 }), {
    discountMinor: 100,
    totalMinor: 0
  });
});

test('split payments require exact total and cash change stays integral', () => {
  validateSplitPayments([
    { method: 'cash', amountMinor: 65 },
    { method: 'card', amountMinor: 66 }
  ], 131);
  assert.throws(() => validateSplitPayments([{ method: 'cash', amountMinor: 100 }], 101), /payment_total_mismatch/);
  assert.equal(calculateCashChange(500, 131), 369);
  assert.throws(() => calculateCashChange(100, 131), /cash_tender_short/);
});

test('pack conversion returns integer base-unit milli-quantities', () => {
  assert.equal(convertQuantityToBaseMilli(1_000, 12_000), 12_000);
  assert.equal(convertQuantityToBaseMilli(500, 12_000), 6_000);
});

test('successive partial refunds sum exactly to the original minor-unit total', () => {
  const first = calculateRefundDeltaMinor(131, 1_000, 0, 333);
  const second = calculateRefundDeltaMinor(131, 1_000, 333, 667);
  assert.equal(first + second, 131);
});

test('line discount applies to a single line and rounds once', () => {
  const line = calculateSaleLineTotals(250, 1_000, 500, false);
  assert.equal(line.totalMinor, 263);
  const discounted = calculateDiscount(line.totalMinor, { rateBps: 1_500 });
  assert.deepEqual(discounted, { discountMinor: 39, totalMinor: 224 });
});

test('cart discount supports percent and amount without exceeding the cart', () => {
  const lines = [
    calculateSaleLineTotals(250, 1_000, 500, false),
    calculateSaleLineTotals(100, 1_000, 0, false)
  ];
  const none = calculateCartTotals(lines);
  assert.equal(none.subtotalMinor, 350);
  assert.equal(none.taxMinor, 13);
  assert.equal(none.discountMinor, 0);
  assert.equal(none.totalMinor, 363);

  const percent = calculateCartTotals(lines, { rateBps: 1_000 });
  assert.equal(percent.discountMinor, 35);
  // No rate metadata here, so tax is scaled: 13 * 225/250 rounds to 12.
  assert.deepEqual([percent.subtotalMinor, percent.taxMinor, percent.totalMinor], [315, 12, 327]);

  const capped = calculateCartTotals(lines, { amountMinor: 500 });
  assert.equal(capped.discountMinor, 350);
  assert.equal(capped.totalMinor, 0);
  assert.deepEqual(capped.lines.map(line => line.totalMinor), [0, 0]);
});

test('tax is computed on the discounted base for the 6.78 cart', () => {
  // Citrus Juice 2.50 + 5%, Sourdough 1.00 no tax, Whole Milk 3.00 + 5%.
  const lines = [
    { ...calculateSaleLineTotals(250, 1_000, 500, false), taxRateBps: 500 },
    { ...calculateSaleLineTotals(100, 1_000, 0, false), taxRateBps: 0 },
    { ...calculateSaleLineTotals(300, 1_000, 500, false), taxRateBps: 500 }
  ];
  const before = calculateCartTotals(lines);
  assert.deepEqual(
    [before.subtotalMinor, before.taxMinor, before.discountMinor, before.totalMinor],
    [650, 28, 0, 678]
  );

  const after = calculateCartTotals(lines, { rateBps: 1_000 });
  // 10% of the 6.50 net is 0.65; tax falls from 0.28 to 0.25 because the base
  // of each taxed line shrinks; the customer still pays 6.10.
  assert.deepEqual(
    [after.subtotalMinor, after.taxMinor, after.discountMinor, after.totalMinor],
    [585, 25, 65, 610]
  );
  assert.deepEqual(after.lines.map(line => [line.subtotalMinor, line.taxMinor, line.totalMinor]), [
    [225, 11, 236],
    [90, 0, 90],
    [270, 14, 284]
  ]);
  assert.equal(after.lines.reduce((sum, line) => sum + line.totalMinor, 0), after.totalMinor);
  assert.equal(after.lines.reduce((sum, line) => sum + line.discountMinor, 0), after.discountMinor);
});

test('tax on the discounted base can be switched off per tenant', () => {
  const lines = [
    { ...calculateSaleLineTotals(250, 1_000, 500, false), taxRateBps: 500 },
    { ...calculateSaleLineTotals(100, 1_000, 0, false), taxRateBps: 0 },
    { ...calculateSaleLineTotals(300, 1_000, 500, false), taxRateBps: 500 }
  ];
  const legacy = calculateCartTotals(lines, { rateBps: 1_000 }, { taxOnDiscountedBase: false });
  // Discount taken off the gross total: tax stays at 0.28 and the discount
  // reads 0.68, while the customer pays the same 6.10.
  assert.deepEqual(
    [legacy.subtotalMinor, legacy.taxMinor, legacy.discountMinor, legacy.totalMinor],
    [650, 28, 68, 610]
  );
  assert.equal(legacy.taxOnDiscountedBase, false);
  assert.deepEqual(legacy.lines.map(line => line.taxMinor), [13, 0, 15]);
});

test('multiple tax rates allocate an amount discount with the remainder to the largest line', () => {
  const lines = [
    { ...calculateSaleLineTotals(101, 1_000, 0, false), taxRateBps: 0 },
    { ...calculateSaleLineTotals(99, 1_000, 500, false), taxRateBps: 500 },
    { ...calculateSaleLineTotals(201, 1_000, 1_500, false), taxRateBps: 1_500 }
  ];
  const before = calculateCartTotals(lines);
  const after = calculateCartTotals(lines, { amountMinor: 100 });
  assert.equal(after.discountMinor, 100);
  assert.equal(
    after.lines.reduce((sum, line) => sum + line.discountMinor, 0),
    100
  );
  // Largest net line (201) absorbs the rounding remainder.
  assert.equal(after.lines[2].discountMinor, 51);
  assert.equal(after.subtotalMinor, before.subtotalMinor - 100);
  assert.ok(after.lines.every(line => line.totalMinor >= 0));
});

test('inclusive prices are taxed on the discounted base too', () => {
  const line = { ...calculateSaleLineTotals(105, 1_000, 500, true), taxRateBps: 500 };
  const before = calculateCartTotals([line]);
  assert.deepEqual([before.subtotalMinor, before.taxMinor, before.totalMinor], [100, 5, 105]);
  const after = calculateCartTotals([line], { rateBps: 1_000 });
  // 10% off the 1.00 net leaves 0.90 net; 5% tax on 0.90 is 0.045 -> 0.05.
  assert.deepEqual(
    [after.subtotalMinor, after.taxMinor, after.totalMinor],
    [90, 5, 95]
  );
});

test('refund of a discounted sale returns the exact tax and amount paid', () => {
  const lines = [
    { ...calculateSaleLineTotals(250, 1_000, 500, false), taxRateBps: 500 },
    { ...calculateSaleLineTotals(300, 1_000, 500, false), taxRateBps: 500 }
  ];
  const discounted = calculateCartTotals(lines, { rateBps: 1_000 });
  assert.deepEqual(
    [discounted.subtotalMinor, discounted.taxMinor, discounted.discountMinor, discounted.totalMinor],
    [495, 25, 55, 520]
  );
  const juice = discounted.lines[0];
  const first = calculateRefundBreakdownMinor(juice.totalMinor, juice.taxMinor, 1_000, 0, 400);
  const second = calculateRefundBreakdownMinor(juice.totalMinor, juice.taxMinor, 1_000, 400, 600);
  assert.equal(first.amountMinor + second.amountMinor, juice.totalMinor);
  assert.equal(first.taxMinor + second.taxMinor, juice.taxMinor);
});

test('odd totals round half-up exactly once, never through floats', () => {
  // 3 x 3.33 at 7.5% tax exclusive: tax is 74.925 minor units -> 75.
  const odd = calculateSaleLineTotals(333, 3_000, 750, false);
  assert.deepEqual(odd, { subtotalMinor: 999, taxMinor: 75, totalMinor: 1_074 });
  // 33.33% of 10.00 is 333.3 minor units -> 333.
  assert.deepEqual(calculateDiscount(1_000, { rateBps: 3_333 }), {
    discountMinor: 333,
    totalMinor: 667
  });
});

test('split payment must sum to the total and cash overpayment returns change', () => {
  const total = 678;
  validateSplitPayments([
    { method: 'cash', amountMinor: 300 },
    { method: 'card', amountMinor: 378 }
  ], total);
  assert.equal(calculateCashChange(1_000, total), 322);
  assert.equal(calculateCashChange(total, total), 0);
  assert.throws(() => validateSplitPayments([
    { method: 'cash', amountMinor: 300 },
    { method: 'card', amountMinor: 379 }
  ], total), /payment_total_mismatch/);
});

test('refund of an odd line total never loses or invents a minor unit', () => {
  const first = calculateRefundDeltaMinor(100, 3_000, 0, 1_000);
  const second = calculateRefundDeltaMinor(100, 3_000, 1_000, 1_000);
  const third = calculateRefundDeltaMinor(100, 3_000, 2_000, 1_000);
  assert.equal(first, 33);
  assert.equal(second, 34);
  assert.equal(third, 33);
  assert.equal(first + second + third, 100);
});

test('discount limit comparison is integer-safe above and below the cap', () => {
  assert.equal(discountExceedsLimit(30, 300, 1_000), false);
  assert.equal(discountExceedsLimit(31, 300, 1_000), true);
  // 10% of 6.78 rounds to 6.8, which must stay inside the 10% ceiling.
  assert.equal(discountExceedsLimit(68, 678, 1_000), false);
  assert.equal(discountExceedsLimit(69, 678, 1_000), true);
  assert.equal(discountExceedsLimit(1, 3, 1_000), false);
  assert.equal(discountExceedsLimit(2, 3, 1_000), true);
  assert.equal(discountExceedsLimit(999, 1_000, 10_000), false);
});

test('money text round-trips through integer minor units', () => {
  assert.equal(parseMinorAmount('10'), 1_000);
  assert.equal(parseMinorAmount('10.5'), 1_050);
  assert.equal(parseMinorAmount('10,05'), 1_005);
  assert.equal(parseMinorAmount('10.555'), null);
  assert.equal(parseMinorAmount('-4'), null);
  assert.equal(formatMinorAmount(1_005), '10.05');
  assert.equal(formatMinorAmount(0), '0.00');
  assert.equal(parsePercentToBps('7.5'), 750);
  assert.equal(parsePercentToBps('100'), 10_000);
  assert.equal(parsePercentToBps('100.01'), null);
});
