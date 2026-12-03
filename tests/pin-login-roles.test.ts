import assert from 'node:assert/strict';
import { test } from 'node:test';

import { can } from '../shared/permissions';
import {
  PIN_ROLE_LABEL_KEYS,
  POS_PIN_ROLES,
  TERMINAL_PIN_ROLES,
  isPosPinRole,
  isTerminalPinRole,
  pinRoleLabelKey
} from '../shared/pinRoles';
import {
  POS_BRANCH_ID,
  POS_CASHIER_B_PIN,
  POS_CASHIER_PIN,
  POS_MANAGER_PIN,
  POS_OWNER_PIN,
  POS_TEAMLEAD_PIN,
  POS_TENANT_ID,
  createPosBackend
} from '../scripts/e2e-pos-backend';

test('PIN roles include every tenant role but never the platform operator', () => {
  assert.deepEqual([...TERMINAL_PIN_ROLES], ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
  assert.deepEqual([...POS_PIN_ROLES], ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff']);
  assert.equal(isTerminalPinRole('platform_admin'), false);
  assert.equal(isPosPinRole('platform_admin'), false);
  assert.equal(isTerminalPinRole('superadmin'), false);
  assert.equal(isTerminalPinRole('staff'), true);
  assert.equal(pinRoleLabelKey('admin'), 'enums:role.owner');
  assert.equal(pinRoleLabelKey('superadmin'), PIN_ROLE_LABEL_KEYS.platform_admin);
});

test('cashier has till permissions but no manager or refund permissions', () => {
  for (const permission of ['pos.sale', 'history.view', 'stock.view', 'stock.take', 'stock.count', 'workforce.viewOwn'] as const) {
    assert.equal(can('cashier', permission), true, permission);
  }
  for (const permission of [
    'pos.refund', 'pos.register.manage', 'pos.cash.manage', 'pos.price.override',
    'pos.discount', 'pos.cost.view', 'stock.reports', 'settings.manage', 'team.view'
  ] as const) {
    assert.equal(can('cashier', permission), false, permission);
  }
});

test('production POS PIN endpoint accepts every seeded supermarket role', async () => {
  const backend = await createPosBackend();
  try {
    const roles = [
      { label: 'owner', pin: POS_OWNER_PIN, expectedRole: 'owner' },
      { label: 'manager', pin: POS_MANAGER_PIN, expectedRole: 'manager' },
      { label: 'teamlead', pin: POS_TEAMLEAD_PIN, expectedRole: 'teamlead' },
      { label: 'cashier', pin: POS_CASHIER_PIN, expectedRole: 'cashier' },
      { label: 'second cashier', pin: POS_CASHIER_B_PIN, expectedRole: 'cashier' }
    ] as const;

    for (const role of roles) {
      const response = await backend.call('/api/pos/pin-session', {
        method: 'POST',
        body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin: role.pin })
      });
      assert.equal(response.status, 201, role.label);
      const body = await response.json() as {
        success: boolean;
        token: string;
        user: { role: string; branchId: string };
      };
      assert.equal(body.success, true, role.label);
      assert.ok(body.token, role.label);
      assert.equal(body.user.role, role.expectedRole, role.label);
      assert.equal(body.user.branchId, POS_BRANCH_ID, role.label);
    }
  } finally {
    await backend.close();
  }
});

test('platform operator PIN cannot open a POS till session', async () => {
  const backend = await createPosBackend();
  try {
    const response = await backend.call('/api/pos/pin-session', {
      method: 'POST',
      body: JSON.stringify({
        tenantId: POS_TENANT_ID,
        branchId: POS_BRANCH_ID,
        pin: '426850'
      })
    });
    assert.equal(response.status, 401);
    const body = await response.json() as { error: string };
    assert.equal(body.error, 'pos_pin_invalid');
  } finally {
    await backend.close();
  }
});

test('POS honours per-employee PIN lockout without a write on valid login', async () => {
  const backend = await createPosBackend();
  try {
    const employee = backend.sqlite.prepare(
      'SELECT id FROM employees WHERE tenant_id = ? AND id = ?'
    ).get(POS_TENANT_ID, 'emp-cashier') as { id: string } | undefined;
    assert.ok(employee, 'the seeded cashier employee must exist');

    backend.sqlite.prepare(
      'UPDATE employees SET failed_pin_attempts = 5, pin_locked_until = ? WHERE id = ?'
    ).run(new Date(Date.now() + 15 * 60_000).toISOString(), employee.id);

    const locked = await backend.call('/api/pos/pin-session', {
      method: 'POST',
      body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin: POS_CASHIER_PIN })
    });
    assert.equal(locked.status, 429);
    assert.equal((await locked.json() as { error: string }).error, 'pin_locked');

    backend.sqlite.prepare('UPDATE employees SET pin_locked_until = NULL WHERE id = ?').run(employee.id);
    const unlocked = await backend.call('/api/pos/pin-session', {
      method: 'POST',
      body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin: POS_CASHIER_PIN })
    });
    assert.equal(unlocked.status, 201, await unlocked.clone().text());
    const state = backend.sqlite.prepare(
      'SELECT failed_pin_attempts AS attempts, pin_locked_until AS lockedUntil FROM employees WHERE id = ?'
    ).get(employee.id) as { attempts: number; lockedUntil: string | null };
    // Stateless POS sessions never write on success: the failure counter stays
    // untouched after the lock expires.
    assert.equal(state.attempts, 5);
    assert.equal(state.lockedUntil, null);
  } finally {
    await backend.close();
  }
});
