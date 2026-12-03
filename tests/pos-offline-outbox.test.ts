import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LocalizedError } from '../src/i18n/errors';
import type { PosCashierSession } from '../src/services/apiService';
import {
  classifyPosSyncError,
  isSessionUsableForOutbox,
  outboxContainsToken,
  sortPosOutboxEntries
} from '../src/services/posOutbox';
import {
  heldCartContainsOverrideToken,
  sanitizeHeldCarts,
  sanitizeLocalReceipts
} from '../src/services/posLocalState';
import type { PosOutboxEntry } from '../src/types/pos';

function queuedSale(overrides: Partial<PosOutboxEntry> = {}): PosOutboxEntry {
  return {
    schemaVersion: 1,
    id: 'outbox-1',
    clientSaleId: 'sale-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    registerId: 'register-1',
    registerSessionId: 'register-session-1',
    deviceId: 'device-1',
    deviceSequence: 2,
    input: {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      registerSessionId: 'register-session-1',
      saleId: 'sale-1',
      deviceId: 'device-1',
      deviceSequence: 2,
      expectedTotalMinor: 678,
      lines: [{ itemId: 'item-1', quantityMilli: 1000 }],
      payments: [{ method: 'cash', amountMinor: 678 }]
    },
    createdAt: '2026-11-25T10:00:00.000Z',
    status: 'pending',
    retryCount: 0,
    auth: {
      cashierId: 'cashier-1',
      cashierName: 'Cashier One',
      role: 'staff',
      tokenExpiresAt: '2026-11-25T10:30:00.000Z'
    },
    pricing: [],
    ...overrides
  };
}

const session: PosCashierSession = {
  token: 'not-persisted',
  expiresAt: '2026-11-25T10:30:00.000Z',
  user: {
    id: 'cashier-1',
    name: 'Cashier One',
    role: 'staff',
    branchId: 'branch-1'
  }
};

test('offline sale conflicts are classified before retrying', () => {
  assert.deepEqual(classifyPosSyncError(new LocalizedError('pos_total_mismatch')), {
    code: 'pos_total_mismatch',
    status: 'needs_review',
    retryable: false
  });
  assert.deepEqual(classifyPosSyncError(new LocalizedError('pos_session_expired')), {
    code: 'pos_session_expired',
    status: 'needs_reauth',
    retryable: false
  });
  assert.deepEqual(classifyPosSyncError(new LocalizedError('request_failed_status', { status: 503 })), {
    code: 'request_failed_status',
    status: 'failed',
    retryable: true
  });
  assert.equal(classifyPosSyncError(new TypeError('Failed to fetch')).code, 'pos_network_error');
});

test('queued sales only drain with the original cashier, register and live session', () => {
  const entry = queuedSale();
  const now = Date.parse('2026-11-25T10:05:00.000Z');

  assert.equal(isSessionUsableForOutbox(session, 'register-session-1', entry, now), true);
  assert.equal(isSessionUsableForOutbox(null, 'register-session-1', entry, now), false);
  assert.equal(isSessionUsableForOutbox(session, 'other-register', entry, now), false);
  assert.equal(isSessionUsableForOutbox(
    { ...session, user: { ...session.user, id: 'cashier-2' } },
    'register-session-1',
    entry,
    now
  ), false);
  assert.equal(isSessionUsableForOutbox(
    { ...session, expiresAt: '2026-11-25T10:01:00.000Z' },
    'register-session-1',
    entry,
    now
  ), false);
});

test('outbox order follows the device sequence, never wall-clock insertion order', () => {
  const sorted = sortPosOutboxEntries([
    queuedSale({ id: 'late', deviceSequence: 5, createdAt: '2026-11-25T09:00:00.000Z' }),
    queuedSale({ id: 'early', deviceSequence: 4, createdAt: '2026-11-25T11:00:00.000Z' })
  ]);
  assert.deepEqual(sorted.map(entry => entry.id), ['early', 'late']);
});

test('outbox entries never carry a bearer token', () => {
  assert.equal(outboxContainsToken(queuedSale()), false);
  assert.equal(outboxContainsToken({ ...queuedSale(), token: 'secret' } as never), true);
});

test('held carts drop short-lived manager override tokens before persistence', () => {
  const carts = sanitizeHeldCarts([{
    schemaVersion: 1,
    id: 'held-1',
    createdAt: '2026-11-27T10:00:00.000Z',
    itemCount: 1,
    totalMinor: 500,
    lines: [],
    payments: [],
    discount: {
      kind: 'percent',
      rateBps: 2_000,
      amountMinor: null,
      reason: 'Manager approved',
      overrideToken: 'short-lived-approval',
      approvedByName: 'Store Manager'
    }
  }]);

  assert.equal(carts.length, 1);
  assert.ok(carts[0].discount);
  assert.equal(carts[0].discount.approvedByName, 'Store Manager');
  assert.equal('overrideToken' in carts[0].discount, false);
  assert.equal(heldCartContainsOverrideToken(carts[0]), false);
});

test('local receipts keep the newest snapshot first', () => {
  const snapshot = {
    saleId: 'sale-1',
    createdAt: '2026-11-27T10:00:00.000Z',
    currency: 'USD',
    lines: [],
    subtotalMinor: 0,
    taxMinor: 0,
    discountMinor: 0,
    totalMinor: 500,
    discount: null,
    payments: [],
    changeMinor: 0,
    voidedLines: []
  };
  const receipts = sanitizeLocalReceipts([
    {
      schemaVersion: 1,
      id: 'older',
      scope: 'tenant|branch|device',
      status: 'synced',
      createdAt: '2026-11-27T09:00:00.000Z',
      receipt: { ...snapshot, createdAt: '2026-11-27T09:00:00.000Z' }
    },
    {
      schemaVersion: 1,
      id: 'newer',
      scope: 'tenant|branch|device',
      status: 'pending',
      createdAt: '2026-11-27T11:00:00.000Z',
      receipt: { ...snapshot, createdAt: '2026-11-27T11:00:00.000Z' }
    }
  ], 'tenant|branch|device');

  assert.deepEqual(receipts.map(receipt => receipt.id), ['newer', 'older']);
  assert.equal(receipts[0].status, 'pending');
});
