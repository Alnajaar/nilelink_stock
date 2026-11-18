export interface SaleLineTotals {
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export interface DiscountResult {
  discountMinor: number;
  totalMinor: number;
}

export interface PaymentAmount {
  method: 'cash' | 'card' | 'other' | 'store_credit';
  amountMinor: number;
}

export interface CartDiscount {
  /** Percent discounts are carried in basis points so 12.5% is 1_250. */
  rateBps?: number;
  /** Fixed discounts are carried in integer minor units. */
  amountMinor?: number;
}

function assertSafeNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label}_invalid`);
}

/**
 * Parses what a cashier typed ("12", "12.5", "12,50") into integer minor units
 * without going through floating point. Returns null when the text is not a
 * non-negative amount with at most two decimals.
 */
export function parseMinorAmount(raw: string): number | null {
  const match = /^(\d{1,13})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const fractional = (match[2] ?? '').padEnd(2, '0');
  const minor = Number(match[1]) * 100 + Number(fractional || 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Renders integer minor units as "1234.05" using integer division only. */
export function formatMinorAmount(minor: number): string {
  assertSafeNonNegativeInteger(minor, 'amount');
  return `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

/**
 * Parses a discount percentage ("10", "7.5") into basis points. Returns null
 * when the text is out of the 0–100 range or has more than two decimals.
 */
export function parsePercentToBps(raw: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(bps) || bps > 10_000) return null;
  return bps;
}

export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    assertSafeNonNegativeInteger(value, 'amount');
    total += value;
    if (!Number.isSafeInteger(total)) throw new RangeError('amount_out_of_range');
  }
  return total;
}

/**
 * True when `discountMinor` is a larger share of `grossMinor` than
 * `maxRateBps` allows. Integer comparison only.
 *
 * The ceiling is rounded up by one minor unit so that a discount which merely
 * rounds (10% of 6.78 is 6.8) is not treated as an over-limit request. Percent
 * discounts are compared by their requested rate instead of this helper, so a
 * cashier cannot shave a tenth of a percent off the edge.
 */
export function discountExceedsLimit(
  discountMinor: number,
  grossMinor: number,
  maxRateBps: number
): boolean {
  assertSafeNonNegativeInteger(discountMinor, 'discount');
  assertSafeNonNegativeInteger(grossMinor, 'gross');
  assertSafeNonNegativeInteger(maxRateBps, 'limit');
  if (maxRateBps >= 10_000 || grossMinor === 0) return false;
  const allowedMinor = Number(
    (BigInt(grossMinor) * BigInt(maxRateBps) + 9_999n) / 10_000n
  );
  return discountMinor > allowedMinor;
}

export interface CartLineResult extends SaleLineTotals {
  /** Share of the cart discount allocated to this line, on its net amount. */
  discountMinor: number;
}

/**
 * A line total with the tax metadata needed to recompute tax on a discounted
 * base. When the rate is absent, tax is scaled proportionally instead.
 */
export interface CartLineInput extends SaleLineTotals {
  taxRateBps?: number;
  taxInclusive?: boolean;
}

export interface CartTotals {
  /** Net (tax-exclusive) amount actually charged, after discount. */
  subtotalMinor: number;
  /** Tax computed on the discounted base when taxOnDiscountedBase is on. */
  taxMinor: number;
  /** Cart discount as allocated to the net amount (gross when the setting is off). */
  discountMinor: number;
  totalMinor: number;
  lines: CartLineResult[];
  taxOnDiscountedBase: boolean;
}

/**
 * Splits `total` across `weights` proportionally in integer minor units. The
 * rounding remainder is given to the largest line, so the parts always add up
 * to `total` exactly.
 */
export function allocateProportionally(
  total: number,
  weights: readonly number[]
): number[] {
  assertSafeNonNegativeInteger(total, 'allocation');
  for (const weight of weights) assertSafeNonNegativeInteger(weight, 'weight');
  const totalWeight = sumMinor(weights);
  if (weights.length === 0) return [];
  if (totalWeight === 0) {
    const parts = weights.map(() => 0);
    parts[0] = total;
    return parts;
  }
  const parts = weights.map(weight => Number(
    (BigInt(weight) * BigInt(total)) / BigInt(totalWeight)
  ));
  const allocated = sumMinor(parts);
  let remainder = total - allocated;
  if (remainder > 0) {
    let largest = 0;
    for (let index = 1; index < weights.length; index += 1) {
      if (weights[index] > weights[largest]) largest = index;
    }
    parts[largest] += remainder;
  }
  return parts;
}

/**
 * The full cart money pipeline. Every intermediate value stays an integer
 * minor unit.
 *
 * With `taxOnDiscountedBase` (the default) the cart discount is allocated
 * across the lines by net value, each line's tax base is reduced, and tax is
 * recomputed on the reduced base. With the setting off, the discount is taken
 * off the gross total and tax is left untouched.
 */
export function calculateCartTotals(
  lineTotals: readonly CartLineInput[],
  discount?: CartDiscount,
  options?: { taxOnDiscountedBase?: boolean }
): CartTotals {
  const taxOnDiscountedBase = options?.taxOnDiscountedBase !== false;
  const subtotalBefore = sumMinor(lineTotals.map(line => line.subtotalMinor));
  const taxBefore = sumMinor(lineTotals.map(line => line.taxMinor));
  const grossBefore = sumMinor(lineTotals.map(line => line.totalMinor));

  if (!discount) {
    return {
      subtotalMinor: subtotalBefore,
      taxMinor: taxBefore,
      discountMinor: 0,
      totalMinor: grossBefore,
      lines: lineTotals.map(line => ({ ...line, discountMinor: 0 })),
      taxOnDiscountedBase
    };
  }

  if (!taxOnDiscountedBase) {
    const applied = calculateDiscount(grossBefore, discount);
    return {
      subtotalMinor: subtotalBefore,
      taxMinor: taxBefore,
      discountMinor: applied.discountMinor,
      totalMinor: applied.totalMinor,
      lines: lineTotals.map(line => ({ ...line, discountMinor: 0 })),
      taxOnDiscountedBase
    };
  }

  const nets = lineTotals.map(line => line.subtotalMinor);
  const target = discount.amountMinor !== undefined
    ? Math.min(subtotalBefore, discount.amountMinor)
    : calculateDiscount(subtotalBefore, { rateBps: discount.rateBps as number }).discountMinor;
  const allocations = allocateProportionally(target, nets);

  const lines: CartLineResult[] = lineTotals.map((line, index) => {
    const netBefore = line.subtotalMinor;
    const taxBeforeLine = line.taxMinor;
    const netAfter = netBefore - allocations[index];
    let taxAfter: number;
    if (netBefore === 0) {
      taxAfter = 0;
    } else if (line.taxRateBps !== undefined) {
      // `subtotalMinor` is always the net (tax-exclusive) amount, so tax on the
      // discounted base is net * rate for inclusive and exclusive prices alike.
      // Recomputing from the rate avoids rescaling an already-rounded tax.
      const rate = BigInt(line.taxRateBps);
      taxAfter = Number((BigInt(netAfter) * rate + 5_000n) / 10_000n);
    } else {
      taxAfter = Number(
        (BigInt(taxBeforeLine) * BigInt(netAfter) + BigInt(netBefore) / 2n) / BigInt(netBefore)
      );
    }
    return {
      subtotalMinor: netAfter,
      taxMinor: taxAfter,
      totalMinor: netAfter + taxAfter,
      discountMinor: allocations[index]
    };
  });

  const subtotalMinor = sumMinor(lines.map(line => line.subtotalMinor));
  const taxMinor = sumMinor(lines.map(line => line.taxMinor));
  return {
    subtotalMinor,
    taxMinor,
    discountMinor: target,
    totalMinor: subtotalMinor + taxMinor,
    lines,
    taxOnDiscountedBase
  };
}

function roundedRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError('denominator_invalid');
  return (numerator + denominator / 2n) / denominator;
}

function toSafeInteger(value: bigint, label: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`${label}_out_of_range`);
  return Number(value);
}

export function calculateSaleLineTotals(
  unitPriceMinor: number,
  quantityMilli: number,
  taxRateBps: number,
  taxInclusive: boolean
): SaleLineTotals {
  assertSafeNonNegativeInteger(unitPriceMinor, 'unit_price');
  assertSafeNonNegativeInteger(quantityMilli, 'quantity');
  assertSafeNonNegativeInteger(taxRateBps, 'tax_rate');
  if (taxRateBps > 10_000) throw new RangeError('tax_rate_out_of_range');
  const amount = roundedRatio(BigInt(unitPriceMinor) * BigInt(quantityMilli), 1_000n);
  const tax = taxInclusive
    ? roundedRatio(amount * BigInt(taxRateBps), 10_000n + BigInt(taxRateBps))
    : roundedRatio(amount * BigInt(taxRateBps), 10_000n);
  const subtotal = taxInclusive ? amount - tax : amount;
  const total = taxInclusive ? amount : amount + tax;
  return {
    subtotalMinor: toSafeInteger(subtotal, 'subtotal'),
    taxMinor: toSafeInteger(tax, 'tax'),
    totalMinor: toSafeInteger(total, 'total')
  };
}

export function calculateDiscount(
  totalMinor: number,
  options: { amountMinor?: number; rateBps?: number }
): DiscountResult {
  assertSafeNonNegativeInteger(totalMinor, 'total');
  if ((options.amountMinor === undefined) === (options.rateBps === undefined)) {
    throw new RangeError('discount_mode_invalid');
  }
  let discountMinor: number;
  if (options.amountMinor !== undefined) {
    assertSafeNonNegativeInteger(options.amountMinor, 'discount_amount');
    discountMinor = Math.min(totalMinor, options.amountMinor);
  } else {
    const rateBps = options.rateBps!;
    assertSafeNonNegativeInteger(rateBps, 'discount_rate');
    if (rateBps > 10_000) throw new RangeError('discount_rate_out_of_range');
    discountMinor = toSafeInteger(
      roundedRatio(BigInt(totalMinor) * BigInt(rateBps), 10_000n),
      'discount'
    );
  }
  return { discountMinor, totalMinor: totalMinor - discountMinor };
}

export function validateSplitPayments(payments: readonly PaymentAmount[], totalMinor: number): void {
  assertSafeNonNegativeInteger(totalMinor, 'total');
  if (payments.length < 1 || payments.length > 8) throw new RangeError('payment_count_invalid');
  let total = 0;
  for (const payment of payments) {
    if (!['cash', 'card', 'other', 'store_credit'].includes(payment.method)) {
      throw new RangeError('payment_method_invalid');
    }
    assertSafeNonNegativeInteger(payment.amountMinor, 'payment_amount');
    if (payment.amountMinor === 0) throw new RangeError('payment_amount_invalid');
    total += payment.amountMinor;
    if (!Number.isSafeInteger(total)) throw new RangeError('payment_total_out_of_range');
  }
  if (total !== totalMinor) throw new RangeError('payment_total_mismatch');
}

export function calculateCashChange(tenderedMinor: number, dueMinor: number): number {
  assertSafeNonNegativeInteger(tenderedMinor, 'tendered');
  assertSafeNonNegativeInteger(dueMinor, 'due');
  if (tenderedMinor < dueMinor) throw new RangeError('cash_tender_short');
  return tenderedMinor - dueMinor;
}

export function convertQuantityToBaseMilli(quantityMilli: number, conversionBaseQuantityMilli: number): number {
  assertSafeNonNegativeInteger(quantityMilli, 'quantity');
  if (!Number.isSafeInteger(conversionBaseQuantityMilli) || conversionBaseQuantityMilli < 1) {
    throw new RangeError('unit_conversion_invalid');
  }
  return toSafeInteger(
    roundedRatio(BigInt(quantityMilli) * BigInt(conversionBaseQuantityMilli), 1_000n),
    'converted_quantity'
  );
}

export interface RefundBreakdown {
  amountMinor: number;
  taxMinor: number;
}

/**
 * Refunds a quantity slice of a line, returning both the money paid and the
 * tax contained in it. Rounding is done on the cumulative refunded quantity so
 * that a sequence of partial refunds adds up to exactly the line total and the
 * line tax — this holds for discounted lines too.
 */
export function calculateRefundBreakdownMinor(
  lineTotalMinor: number,
  lineTaxMinor: number,
  originalQuantityMilli: number,
  previouslyRefundedMilli: number,
  nextRefundQuantityMilli: number
): RefundBreakdown {
  assertSafeNonNegativeInteger(lineTotalMinor, 'line_total');
  assertSafeNonNegativeInteger(lineTaxMinor, 'line_tax');
  if (lineTaxMinor > lineTotalMinor) throw new RangeError('line_tax_invalid');
  if (!Number.isSafeInteger(originalQuantityMilli) || originalQuantityMilli < 1 ||
      !Number.isSafeInteger(previouslyRefundedMilli) || previouslyRefundedMilli < 0 ||
      !Number.isSafeInteger(nextRefundQuantityMilli) || nextRefundQuantityMilli < 1 ||
      previouslyRefundedMilli + nextRefundQuantityMilli > originalQuantityMilli) {
    throw new RangeError('refund_quantity_invalid');
  }
  const denominator = BigInt(originalQuantityMilli);
  const totalBefore = roundedRatio(
    BigInt(lineTotalMinor) * BigInt(previouslyRefundedMilli), denominator
  );
  const totalAfter = roundedRatio(
    BigInt(lineTotalMinor) * BigInt(previouslyRefundedMilli + nextRefundQuantityMilli), denominator
  );
  const taxBefore = roundedRatio(
    BigInt(lineTaxMinor) * BigInt(previouslyRefundedMilli), denominator
  );
  const taxAfter = roundedRatio(
    BigInt(lineTaxMinor) * BigInt(previouslyRefundedMilli + nextRefundQuantityMilli), denominator
  );
  return {
    amountMinor: toSafeInteger(totalAfter - totalBefore, 'refund'),
    taxMinor: toSafeInteger(taxAfter - taxBefore, 'refund_tax')
  };
}

export function calculateRefundDeltaMinor(
  lineTotalMinor: number,
  originalQuantityMilli: number,
  previouslyRefundedMilli: number,
  nextRefundQuantityMilli: number
): number {
  return calculateRefundBreakdownMinor(
    lineTotalMinor, 0, originalQuantityMilli, previouslyRefundedMilli, nextRefundQuantityMilli
  ).amountMinor;
}
