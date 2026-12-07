import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldAutoPrintReceipt } from '../src/services/posAutoPrint';

test('auto-print requires the preference, an online-created sale, and its matching receipt', () => {
  const request = {
    enabled: true,
    source: 'online-sale-created' as const,
    receiptId: 'sale-new',
    requestedSaleId: 'sale-new'
  };
  assert.equal(shouldAutoPrintReceipt(request), true);
  assert.equal(shouldAutoPrintReceipt({ ...request, enabled: false }), false);
  assert.equal(shouldAutoPrintReceipt({ ...request, source: 'offline-sale-queued' }), false);
  assert.equal(shouldAutoPrintReceipt({ ...request, source: 'historical-receipt' }), false);
  assert.equal(shouldAutoPrintReceipt({ ...request, receiptId: 'sale-old' }), false);
  assert.equal(shouldAutoPrintReceipt({ ...request, receiptId: '' }), false);
  assert.equal(shouldAutoPrintReceipt({ ...request, alreadyPrinted: true }), false);
});
