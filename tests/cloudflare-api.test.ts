import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import { D1Database, D1Statement } from '../functions/api/_lib/security.ts';
import { DEFAULT_PUBLIC_SITE_CONTENT } from '../src/types/content.ts';

class SqliteStatement implements D1Statement {
  private parameters: unknown[] = [];

  constructor(private readonly database: DatabaseSync, private readonly sql: string) {}

  bind(...values: unknown[]): D1Statement {
    this.parameters = values;
    return this;
  }

  async first<T>(): Promise<T | null> {
    return (this.database.prepare(this.sql).get(...this.sqlValues()) as T | undefined) || null;
  }

  async all<T>(): Promise<{ results: T[]; success: boolean }> {
    return { results: this.database.prepare(this.sql).all(...this.sqlValues()) as T[], success: true };
  }

  async run(): Promise<unknown> {
    const result = this.database.prepare(this.sql).run(...this.sqlValues());
    return { success: true, meta: { changes: result.changes } };
  }

  execute(): unknown {
    const result = this.database.prepare(this.sql).run(...this.sqlValues());
    return { success: true, meta: { changes: result.changes } };
  }

  private sqlValues(): SQLInputValue[] {
    return this.parameters.map(value => {
      if (value === null || typeof value === 'string' || typeof value === 'number' ||
          typeof value === 'bigint' || value instanceof Uint8Array) return value;
      throw new TypeError('Unsupported SQLite test binding.');
    });
  }
}

class SqliteD1 implements D1Database {
  constructor(private readonly database: DatabaseSync) {}

  prepare(sql: string): D1Statement {
    return new SqliteStatement(this.database, sql);
  }

  async batch(statements: D1Statement[]): Promise<unknown[]> {
    this.database.exec('BEGIN');
    try {
      const results = statements.map(statement => (statement as SqliteStatement).execute());
      this.database.exec('COMMIT');
      return results;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}

test('Cloudflare API registration, PIN timekeeping, approval, and CSV export work on SQLite', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const migration = await import('node:fs').then(fs => fs.readFileSync('migrations/0001_core.sql', 'utf8'));
  sqlite.exec(migration);
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0002_public_site_controls.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0003_editable_landing_details.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0004_editable_public_page_labels.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0005_time_entry_compensation_snapshot.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0006_email_verification.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0007_rebrand_nilelink_stock.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0008_plan_presentation_fields.sql', 'utf8')));
    sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0009_tenant_welcome.sql', 'utf8')));
    sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0010_shift_overtime.sql', 'utf8')));
  sqlite.exec(await import('node:fs').then(fs => fs.readFileSync('migrations/0011_entitlements_trial_invites.sql', 'utf8')));
  const migratedContentRow = sqlite.prepare(
    'SELECT published_json FROM site_content WHERE id = ?'
  ).get('landing') as { published_json: string };
  const migratedContent = JSON.parse(migratedContentRow.published_json) as typeof DEFAULT_PUBLIC_SITE_CONTENT;
  assert.equal(migratedContent.marketingMetrics[0].value, 'Inventory');
  assert.equal(migratedContent.features[1], 'Team time tracking');
  assert.equal(migratedContent.multiBranchHeadline, 'Inventory and workforce tools for hospitality teams.');
  assert.equal(migratedContent.pageLabels.ownerSignIn, 'Owner Sign In');

  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
    BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site'
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    hostname: 'app.example',
    action: 'register'
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    const request = new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return onRequest({ request, env, params: {} });
  };

  try {
    const registration = await call('/api/auth/register', 'POST', {
      name: 'Test Cafe',
      ownerName: '=SUM(1,1)',
      email: 'owner@example.com',
      password: 'a sufficiently long password',
      pin: '123456',
      turnstileToken: 'test-turnstile-token',
      planId: 'plan-starter',
      adminPhone: '+1 555 0100',
      city: 'Test City',
      currency: 'USD'
    });
    assert.equal(registration.status, 200, await registration.clone().text());
    const registrationData = await registration.json() as {
      user: { tenantId: string };
      tenant: { id: string; adminPhone: string; city: string; paidUntil: string };
    };
    assert.equal(registrationData.tenant.adminPhone, '+1 555 0100');
    assert.equal(registrationData.tenant.city, 'Test City');
    const cookie = registration.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);

    const session = await call('/api/auth/me', 'GET', undefined, cookie);
    assert.equal(session.status, 200);

    const otherRegistration = await call('/api/auth/register', 'POST', {
      name: 'Other Cafe',
      ownerName: 'Other Owner',
      email: 'other-owner@example.com',
      password: 'another sufficiently long password',
      pin: '654321',
      turnstileToken: 'test-turnstile-token',
      planId: 'plan-starter',
      currency: 'USD'
    });
    assert.equal(otherRegistration.status, 200);
    const otherTenant = await otherRegistration.json() as { tenant: { id: string } };
    const otherCookie = otherRegistration.headers.get('set-cookie')?.split(';')[0];
    assert.ok(otherCookie);

    const initialInventory = [{
      id: 'milk-item-1',
      name: 'Whole Milk',
      category: 'Dairy',
      unit: 'litre',
      openingStock: 10,
      currentStock: 10,
      minLevel: 2,
      maxLevel: 20,
      totalIn: 0,
      totalOut: 0,
      totalWaste: 0,
      lastUpdated: new Date().toISOString()
    }];
    const inventorySave = await call('/api/inventory', 'PUT', {
      tenantId: registrationData.tenant.id,
      items: initialInventory,
      operationIds: ['operation-included-in-snapshot']
    }, cookie);
    assert.equal(inventorySave.status, 200, await inventorySave.clone().text());
    const inventoryLoad = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(inventoryLoad.status, 200);
    assert.equal(((await inventoryLoad.json()) as { items: unknown[] }).items.length, 1);
    const crossTenantInventory = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      otherCookie
    );
    assert.equal(crossTenantInventory.status, 403);

    const includedOperationReplay = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-included-in-snapshot',
        actionType: 'STOCK_OUT',
        payload: { cartItems: [{ itemId: 'milk-item-1', name: 'Whole Milk', qty: 3 }] }
      }]
    }, cookie);
    assert.equal(includedOperationReplay.status, 200);
    const inventoryAfterReplay = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(
      ((await inventoryAfterReplay.json()) as { items: Array<{ currentStock: number }> }).items[0].currentStock,
      10
    );

    const stockOutAction = {
      id: 'operation-stock-out-1',
      cafeId: registrationData.tenant.id,
      actionType: 'STOCK_OUT',
      payload: { cartItems: [{ itemId: 'milk-item-1', name: 'Whole Milk', qty: 3 }] },
      timestamp: new Date().toISOString()
    };
    const stockOut = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [stockOutAction]
    }, cookie);
    assert.equal(stockOut.status, 200, await stockOut.clone().text());
    const repeatedStockOut = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [stockOutAction]
    }, cookie);
    assert.equal(repeatedStockOut.status, 200);
    const inventoryAfterSync = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const afterStockOut = (await inventoryAfterSync.json()) as { items: Array<{ currentStock: number; totalOut: number }> };
    assert.equal(afterStockOut.items[0].currentStock, 7);
    assert.equal(afterStockOut.items[0].totalOut, 3);

    const stockIn = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-stock-in-1',
        actionType: 'STOCK_IN',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', qty: 2 }
      }]
    }, cookie);
    assert.equal(stockIn.status, 200, await stockIn.clone().text());
    const waste = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-waste-1',
        actionType: 'WASTE',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', qty: 1 }
      }]
    }, cookie);
    assert.equal(waste.status, 200, await waste.clone().text());
    const inventoryAfterMovements = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const movementTotals = (await inventoryAfterMovements.json()) as {
      items: Array<{ currentStock: number; totalIn: number; totalOut: number; totalWaste: number }>;
    };
    assert.deepEqual(
      [
        movementTotals.items[0].currentStock,
        movementTotals.items[0].totalIn,
        movementTotals.items[0].totalOut,
        movementTotals.items[0].totalWaste
      ],
      [8, 2, 3, 1]
    );

    const overStockOut = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-over-stock-out-1',
        actionType: 'STOCK_OUT',
        payload: { cartItems: [{ itemId: 'milk-item-1', name: 'Whole Milk', qty: 999 }] }
      }]
    }, cookie);
    assert.equal(overStockOut.status, 409, await overStockOut.clone().text());
    const overWaste = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-over-waste-1',
        actionType: 'WASTE',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', qty: 999 }
      }]
    }, cookie);
    assert.equal(overWaste.status, 409, await overWaste.clone().text());
    const inventoryAfterRejected = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const rejectedTotals = (await inventoryAfterRejected.json()) as {
      items: Array<{ currentStock: number; totalOut: number; totalWaste: number }>;
    };
    assert.deepEqual(
      [
        rejectedTotals.items[0].currentStock,
        rejectedTotals.items[0].totalOut,
        rejectedTotals.items[0].totalWaste
      ],
      [8, 3, 1]
    );

    const countDownAction = {
      id: 'operation-count-down-1',
      actionType: 'STOCK_COUNT',
      payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', physicalQty: 5 }
    };
    const countDown = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [countDownAction]
    }, cookie);
    assert.equal(countDown.status, 200, await countDown.clone().text());
    const inventoryAfterCountDown = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const countDownTotals = (await inventoryAfterCountDown.json()) as {
      items: Array<{ currentStock: number; totalIn: number; totalOut: number; totalWaste: number }>;
    };
    assert.deepEqual(
      [
        countDownTotals.items[0].currentStock,
        countDownTotals.items[0].totalIn,
        countDownTotals.items[0].totalOut,
        countDownTotals.items[0].totalWaste
      ],
      [5, 2, 3, 4]
    );

    const repeatedCount = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [countDownAction]
    }, cookie);
    assert.equal(repeatedCount.status, 200);
    const inventoryAfterRepeatedCount = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(
      ((await inventoryAfterRepeatedCount.json()) as { items: Array<{ currentStock: number }> }).items[0].currentStock,
      5
    );

    const countUp = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-count-up-1',
        actionType: 'STOCK_COUNT',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', physicalQty: 9 }
      }]
    }, cookie);
    assert.equal(countUp.status, 200, await countUp.clone().text());
    const countEqual = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-count-equal-1',
        actionType: 'STOCK_COUNT',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', physicalQty: 9 }
      }]
    }, cookie);
    assert.equal(countEqual.status, 200, await countEqual.clone().text());
    const inventoryAfterCounts = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const countedTotals = (await inventoryAfterCounts.json()) as {
      items: Array<{ currentStock: number; totalIn: number; totalOut: number; totalWaste: number }>;
    };
    assert.deepEqual(
      [
        countedTotals.items[0].currentStock,
        countedTotals.items[0].totalIn,
        countedTotals.items[0].totalOut,
        countedTotals.items[0].totalWaste
      ],
      [9, 6, 3, 4]
    );

    const negativeCount = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-count-negative-1',
        actionType: 'STOCK_COUNT',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', physicalQty: -4 }
      }]
    }, cookie);
    assert.equal(negativeCount.status, 400, await negativeCount.clone().text());

    // Restore the shelf quantity so downstream assertions keep their baseline.
    const countRestore = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-count-restore-1',
        actionType: 'STOCK_COUNT',
        payload: { itemId: 'milk-item-1', itemName: 'Whole Milk', physicalQty: 8 }
      }]
    }, cookie);
    assert.equal(countRestore.status, 200, await countRestore.clone().text());

    const unsupportedBranchTransfer = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-branch-transfer-1',
        actionType: 'BRANCH_TRANSFER',
        payload: { newTransfer: { id: 'transfer-1' } }
      }]
    }, cookie);
    assert.equal(unsupportedBranchTransfer.status, 400);

    const metadataUpdate = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-item-metadata-1',
        actionType: 'UPDATE_ITEM',
        payload: { item: { ...initialInventory[0], category: 'Chilled Dairy' } }
      }]
    }, cookie);
    assert.equal(metadataUpdate.status, 200, await metadataUpdate.clone().text());
    const inventoryAfterMetadata = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const preservedStock = (await inventoryAfterMetadata.json()) as {
      items: Array<{ currentStock: number; totalOut: number; category: string }>;
    };
    assert.deepEqual(
      [preservedStock.items[0].currentStock, preservedStock.items[0].totalOut, preservedStock.items[0].category],
      [8, 3, 'Chilled Dairy']
    );

    const crossTenantEntries = await call(
      `/api/workforce/time-entries?tenantId=${otherTenant.tenant.id}&from=${new Date().toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(crossTenantEntries.status, 403);

    const employeeCreate = await call('/api/workforce/employees', 'POST', {
      tenantId: registrationData.tenant.id,
      name: 'Manager User',
      role: 'manager',
      pin: '789012',
      payType: 'salary',
      payRateMinor: 420000,
      payPeriod: 'monthly',
      currency: 'USD'
    }, cookie);
    assert.equal(employeeCreate.status, 201);
    const createdEmployee = await employeeCreate.json() as { employee: { id: string } };
    const managerLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '789012'
    });
    assert.equal(managerLogin.status, 200, await managerLogin.clone().text());
    const managerCookie = managerLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(managerCookie);
    const managerRoster = await call(
      `/api/workforce/employees?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      managerCookie
    );
    const roster = await managerRoster.json() as { employees: Array<Record<string, unknown>> };
    assert.equal(managerRoster.status, 200);
    assert.equal(roster.employees.length, 2);
    assert.equal('payRateMinor' in roster.employees.find(employee => employee.name === 'Manager User')!, false);

    const compensationUpdate = await call(`/api/workforce/employees/${createdEmployee.employee.id}`, 'PATCH', {
      tenantId: registrationData.tenant.id,
      payRateMinor: 500000,
      payPeriod: 'semimonthly'
    }, cookie);
    assert.equal(compensationUpdate.status, 200);
    const updatedEmployees = await call(
      `/api/workforce/employees?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    const updatedRoster = await updatedEmployees.json() as { employees: Array<Record<string, unknown>> };
    const updatedEmployee = updatedRoster.employees.find(employee => employee.id === createdEmployee.employee.id)!;
    assert.equal(updatedEmployee.payRateMinor, 500000);
    assert.equal(updatedEmployee.payPeriod, 'semimonthly');
    const managerCompensationUpdate = await call(`/api/workforce/employees/${createdEmployee.employee.id}`, 'PATCH', {
      tenantId: registrationData.tenant.id,
      payRateMinor: 1
    }, managerCookie);
    assert.equal(managerCompensationUpdate.status, 403);

    const staffCreate = await call('/api/workforce/employees', 'POST', {
      tenantId: registrationData.tenant.id,
      name: 'Staff User',
      role: 'staff',
      pin: '987654',
      payType: 'hourly',
      payRateMinor: 1500,
      payPeriod: 'monthly',
      currency: 'USD'
    }, cookie);
    assert.equal(staffCreate.status, 201);
    const staffLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '987654'
    });
    assert.equal(staffLogin.status, 200);
    const staffCookie = staffLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(staffCookie);
    for (const actionType of ['UPDATE_ITEM', 'ADD_ITEM']) {
      const catalogMutation = await call('/api/sync', 'POST', {
        cafeId: registrationData.tenant.id,
        actions: [{
          id: `staff-catalog-${actionType.toLowerCase()}`,
          actionType,
          payload: { item: {} }
        }]
      }, staffCookie);
      assert.equal(catalogMutation.status, 403);
    }

    const pinLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '123456'
    });
    assert.equal(pinLogin.status, 200);
    const pinCookie = pinLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(pinCookie);
    sqlite.prepare(
      `UPDATE employees SET pay_type = 'hourly', pay_rate_minor = 1250, pay_period = 'monthly', currency = 'USD'
       WHERE tenant_id = ? AND user_id = (SELECT id FROM users WHERE email = 'owner@example.com')`
    ).run(registrationData.tenant.id);

    const clockIn = await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'clock_in'
    }, pinCookie);
    assert.equal(clockIn.status, 201);
    const duplicateClockIn = await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'clock_in'
    }, pinCookie);
    assert.equal(duplicateClockIn.status, 409);

    const overtimeRequest = await call('/api/workforce/overtime/request', 'POST', {
      tenantId: registrationData.tenant.id,
      minutes: 60
    }, pinCookie);
    assert.equal(overtimeRequest.status, 200, await overtimeRequest.clone().text());
    const overtimeTooSmall = await call('/api/workforce/overtime/request', 'POST', {
      tenantId: registrationData.tenant.id,
      minutes: 5
    }, pinCookie);
    assert.equal(overtimeTooSmall.status, 400);
    const myTime = await call('/api/workforce/my-time', 'GET', undefined, pinCookie);
    const myTimeBody = await myTime.json() as { entry: { overtimeStatus: string; overtimeMinutes: number } | null };
    assert.equal(myTimeBody.entry?.overtimeStatus, 'requested');
    assert.equal(myTimeBody.entry?.overtimeMinutes, 60);

    assert.equal((await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'start_break'
    }, pinCookie)).status, 200);
    assert.equal((await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'end_break'
    }, pinCookie)).status, 200);
    assert.equal((await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'clock_out'
    }, pinCookie)).status, 200);

    const today = new Date().toISOString().slice(0, 10);
    const entriesResponse = await call(
      `/api/workforce/time-entries?tenantId=${registrationData.tenant.id}&from=${today}&to=${today}`,
      'GET',
      undefined,
      cookie
    );
    const entries = await entriesResponse.json() as { entries: Array<{ id: string; status: string }> };
    assert.equal(entriesResponse.status, 200);
    assert.equal(entries.entries.length, 1);
    assert.equal(entries.entries[0].status, 'submitted');

    const overtimeReview = await call('/api/workforce/overtime/review', 'POST', {
      tenantId: registrationData.tenant.id,
      entryId: entries.entries[0].id,
      decision: 'approved'
    }, cookie);
    assert.equal(overtimeReview.status, 200, await overtimeReview.clone().text());
    const duplicateOvertimeReview = await call('/api/workforce/overtime/review', 'POST', {
      tenantId: registrationData.tenant.id,
      entryId: entries.entries[0].id,
      decision: 'approved'
    }, cookie);
    assert.equal(duplicateOvertimeReview.status, 404);
    const entriesWithOvertime = await call(
      `/api/workforce/time-entries?tenantId=${registrationData.tenant.id}&from=${today}&to=${today}`,
      'GET',
      undefined,
      cookie
    );
    const overtimeEntry = (await entriesWithOvertime.json() as { entries: Array<{ overtimeStatus: string; overtimeMinutes: number }> }).entries[0];
    assert.equal(overtimeEntry.overtimeStatus, 'approved');
    assert.equal(overtimeEntry.overtimeMinutes, 60);

    const correctionEnd = new Date();
    const correctionStart = new Date(Math.max(
      new Date(`${today}T00:00:00.000Z`).getTime(),
      correctionEnd.getTime() - 2 * 60 * 60 * 1000
    )).toISOString();
    const invalidCorrection = await call(`/api/workforce/time-entries/${entries.entries[0].id}`, 'PATCH', {
      tenantId: registrationData.tenant.id,
      clockIn: correctionStart,
      clockOut: correctionEnd.toISOString(),
      breakMinutes: 999999,
      reason: 'Correcting missed punch'
    }, cookie);
    assert.equal(invalidCorrection.status, 400);
    const correction = await call(`/api/workforce/time-entries/${entries.entries[0].id}`, 'PATCH', {
      tenantId: registrationData.tenant.id,
      clockIn: correctionStart,
      clockOut: correctionEnd.toISOString(),
      breakMinutes: 0,
      reason: 'Correcting missed punch'
    }, cookie);
    assert.equal(correction.status, 200, await correction.clone().text());
    const timeAudit = sqlite.prepare(
      'SELECT reason FROM employee_time_audit WHERE entry_id = ?'
    ).get(entries.entries[0].id) as { reason: string };
    assert.equal(timeAudit.reason, 'Correcting missed punch');

    const approval = await call('/api/workforce/timesheets/approve', 'POST', {
      tenantId: registrationData.tenant.id,
      entryId: entries.entries[0].id,
      decision: 'approved'
    }, cookie);
    assert.equal(approval.status, 200);
    const duplicateApproval = await call('/api/workforce/timesheets/approve', 'POST', {
      tenantId: registrationData.tenant.id,
      entryId: entries.entries[0].id,
      decision: 'approved'
    }, cookie);
    assert.equal(duplicateApproval.status, 404);

    sqlite.prepare(
      `UPDATE employees SET pay_rate_minor = 9999
       WHERE tenant_id = ? AND user_id = (SELECT id FROM users WHERE email = 'owner@example.com')`
    ).run(registrationData.tenant.id);
    const exportResponse = await call(
      `/api/workforce/payroll/export?tenantId=${registrationData.tenant.id}&from=${today}&to=${today}`,
      'GET',
      undefined,
      cookie
    );
    const csv = await exportResponse.text();
    assert.equal(exportResponse.status, 200);
    assert.match(csv, /"'=SUM\(1,1\)"/);
    const correctedHours = Math.round(
      (correctionEnd.getTime() - Date.parse(correctionStart)) / 36_000
    ) / 100;
    const expectedGrossMinor = Math.round(correctedHours * 1250);
    assert.match(csv, new RegExp(`,"1250","${expectedGrossMinor}","USD"$`));
    assert.equal((await call('/api/tenants', 'GET', undefined, pinCookie)).status, 200);

    const setup = await call('/api/auth/setup', 'POST', {
      email: env.BOOTSTRAP_ADMIN_EMAIL,
      password: 'platform admin password is sufficiently long',
      token: env.BOOTSTRAP_ADMIN_TOKEN,
      pin: env.SUPER_ADMIN_PIN
    });
    assert.equal(setup.status, 200, await setup.clone().text());
    const adminCookie = setup.headers.get('set-cookie')?.split(';')[0];
    assert.ok(adminCookie);
    const repeatSetup = await call('/api/auth/setup', 'POST', {
      email: env.BOOTSTRAP_ADMIN_EMAIL,
      password: 'platform admin password is sufficiently long',
      token: env.BOOTSTRAP_ADMIN_TOKEN,
      pin: env.SUPER_ADMIN_PIN
    });
    assert.equal(repeatSetup.status, 409);

    const adminTenants = await call('/api/tenants', 'GET', undefined, adminCookie);
    const managed = await adminTenants.json() as { tenants: unknown[] };
    assert.equal(managed.tenants.length, 2);
    const planUpdate = await call('/api/plans/plan-starter', 'PUT', { price: 35, maxItems: 1 }, adminCookie);
    assert.equal(planUpdate.status, 200);
    const overPlanInventory = await call('/api/sync', 'POST', {
      cafeId: registrationData.tenant.id,
      actions: [{
        id: 'operation-over-plan-item-limit',
        actionType: 'ADD_ITEM',
        payload: {
          item: {
            id: 'second-item',
            name: 'Oat Milk',
            category: 'Dairy',
            unit: 'litre',
            openingStock: 3,
            currentStock: 3,
            minLevel: 1,
            maxLevel: 8,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            lastUpdated: new Date().toISOString()
          }
        }
      }]
    }, cookie);
    assert.equal(overPlanInventory.status, 409);
    const cappedInventory = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(((await cappedInventory.json()) as { items: unknown[] }).items.length, 1);
    const draftSave = await call('/api/content', 'PUT', {
      publish: false,
      content: {
        ...DEFAULT_PUBLIC_SITE_CONTENT,
        headline: 'Private draft headline'
      }
    }, adminCookie);
    assert.equal(draftSave.status, 200);
    const adminDraft = await call('/api/content/draft', 'GET', undefined, adminCookie);
    assert.equal(adminDraft.status, 200);
    assert.equal(((await adminDraft.json()) as { content: { headline: string } }).content.headline, 'Private draft headline');
    const publicContentBeforePublish = await call('/api/content');
    assert.notEqual(
      ((await publicContentBeforePublish.json()) as { content: { headline: string } }).content.headline,
      'Private draft headline'
    );
    assert.equal((await call('/api/content/draft')).status, 401);
    assert.equal((await call('/api/content/draft', 'GET', undefined, cookie)).status, 403);
    const largeContent = {
      ...DEFAULT_PUBLIC_SITE_CONTENT,
      featureCards: Array.from({ length: 12 }, (_, index) => ({
        title: `Feature ${index} `.padEnd(120, 'x'),
        description: 'd'.repeat(500)
      })),
      marketingMetrics: Array.from({ length: 6 }, () => ({ value: 'v'.repeat(40), label: 'l'.repeat(120) })),
      multiBranchBenefits: Array.from({ length: 8 }, () => ({ title: 't'.repeat(120), description: 'd'.repeat(500) })),
      branchPreview: {
        organizationName: 'x'.repeat(180),
        activeBranchesLabel: 'x'.repeat(180),
        flagshipName: 'x'.repeat(180),
        flagshipDetails: 'x'.repeat(180),
        secondBranchName: 'x'.repeat(180),
        secondBranchDetails: 'x'.repeat(180),
        singleBranchNotice: 'x'.repeat(180),
        singleBranchName: 'x'.repeat(180),
        singleBranchDetails: 'x'.repeat(180)
      }
    };
    assert.ok(Buffer.byteLength(JSON.stringify({ content: largeContent, publish: false })) > 16_384);
    assert.ok(Buffer.byteLength(JSON.stringify({ content: largeContent, publish: false })) < 32_768);
    const largeDraftSave = await call('/api/content', 'PUT', {
      publish: false,
      content: largeContent
    }, adminCookie);
    assert.equal(largeDraftSave.status, 200, await largeDraftSave.clone().text());
    const contentUpdate = await call('/api/content', 'PUT', {
      publish: true,
      content: {
        ...DEFAULT_PUBLIC_SITE_CONTENT,
        brandName: 'NileLink Stock',
        logoUrl: 'https://assets.example.com/logo.png',
        headline: 'A new public headline',
        pricingHeadline: 'Plans that fit your business',
        marketingMetrics: [{ value: 'Tenant-ready', label: 'Content controlled by the owner' }],
        multiBranchBenefits: [{ title: 'Custom benefit', description: 'Updated by the platform administrator.' }],
        branchPreview: {
          ...DEFAULT_PUBLIC_SITE_CONTENT.branchPreview,
          organizationName: 'Updated illustrative organization'
        },
        pageLabels: {
          ...DEFAULT_PUBLIC_SITE_CONTENT.pageLabels,
          ownerSignIn: 'Business account login'
        }
      }
    }, adminCookie);
    assert.equal(contentUpdate.status, 200);
    const publicContent = await call('/api/content');
    const published = await publicContent.json() as {
      content: {
        brandName: string;
        logoUrl: string;
        headline: string;
        pricingHeadline: string;
        marketingMetrics: { value: string; label: string }[];
        multiBranchBenefits: { title: string; description: string }[];
        branchPreview: { organizationName: string };
        pageLabels: { ownerSignIn: string };
      };
    };
    assert.equal(published.content.brandName, 'NileLink Stock');
    assert.equal(published.content.logoUrl, 'https://assets.example.com/logo.png');
    assert.equal(published.content.headline, 'A new public headline');
    assert.equal(published.content.pricingHeadline, 'Plans that fit your business');
    assert.equal(published.content.marketingMetrics[0].value, 'Tenant-ready');
    assert.equal(published.content.multiBranchBenefits[0].title, 'Custom benefit');
    assert.equal(published.content.branchPreview.organizationName, 'Updated illustrative organization');
    assert.equal(published.content.pageLabels.ownerSignIn, 'Business account login');
    const invalidLogo = await call('/api/content', 'PUT', {
      publish: true,
      content: { ...DEFAULT_PUBLIC_SITE_CONTENT, logoUrl: 'javascript:alert(1)' }
    }, adminCookie);
    assert.equal(invalidLogo.status, 400);
    const invalidMetric = await call('/api/content', 'PUT', {
      publish: true,
      content: {
        ...DEFAULT_PUBLIC_SITE_CONTENT,
        marketingMetrics: [{ value: 'x'.repeat(41), label: 'Invalid metric' }]
      }
    }, adminCookie);
    assert.equal(invalidMetric.status, 400);
    const unauthenticatedContentUpdate = await call('/api/content', 'PUT', {
      publish: true,
      content: DEFAULT_PUBLIC_SITE_CONTENT
    });
    assert.equal(unauthenticatedContentUpdate.status, 401);

    const ownerSubscriptionChange = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { status: 'SUSPENDED' },
      cookie
    );
    assert.equal(ownerSubscriptionChange.status, 400);
    const adminSuspension = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { status: 'SUSPENDED' },
      adminCookie
    );
    assert.equal(adminSuspension.status, 200);
    assert.equal((await call('/api/tenants', 'GET', undefined, cookie)).status, 401);

    const adminReactivation = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { status: 'ACTIVE', paidUntil: registrationData.tenant.paidUntil },
      adminCookie
    );
    assert.equal(adminReactivation.status, 200);

    const passwordChange = await call('/api/auth/change-password', 'POST', {
      password: 'platform admin password is sufficiently long',
      newPassword: 'a different platform administrator password',
      pin: env.SUPER_ADMIN_PIN
    }, adminCookie);
    assert.equal(passwordChange.status, 200);
    const refreshedAdminCookie = passwordChange.headers.get('set-cookie')?.split(';')[0];
    assert.ok(refreshedAdminCookie);
    assert.equal((await call('/api/tenants', 'GET', undefined, adminCookie)).status, 401);
    assert.equal((await call('/api/auth/login', 'POST', {
      email: env.BOOTSTRAP_ADMIN_EMAIL,
      password: 'platform admin password is sufficiently long',
      pin: '000000'
    })).status, 401);
    const updatedPasswordLogin = await call('/api/auth/login', 'POST', {
      email: env.BOOTSTRAP_ADMIN_EMAIL,
      password: 'a different platform administrator password',
      pin: env.SUPER_ADMIN_PIN
    });
    assert.equal(updatedPasswordLogin.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('registration defers trial activation until the email link is verified', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_core.sql',
    '0002_public_site_controls.sql',
    '0003_editable_landing_details.sql',
    '0004_editable_public_page_labels.sql',
    '0005_time_entry_compensation_snapshot.sql',
    '0006_email_verification.sql',
    '0007_rebrand_nilelink_stock.sql',
    '0008_plan_presentation_fields.sql',
    '0009_tenant_welcome.sql',
    '0010_shift_overtime.sql',
    '0011_entitlements_trial_invites.sql'
  ]) {
    sqlite.exec(await import('node:fs').then(fs => fs.readFileSync(`migrations/${file}`, 'utf8')));
  }

  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
    BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site',
    RESEND_API_KEY: 'resend-test-key',
    MAIL_FROM: 'NileLink <no-reply@nilelink.app>',
    APP_BASE_URL: 'https://app.example'
  };
  const originalFetch = globalThis.fetch;
  let deliveredBody: string | null = null;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.href
      : input.url;
    if (url.includes('challenges.cloudflare.com')) {
      return new Response(JSON.stringify({ success: true, hostname: 'app.example', action: 'register' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.includes('api.resend.com')) {
      deliveredBody = typeof init?.body === 'string' ? init.body : null;
      return new Response(JSON.stringify({ id: 'email-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    const request = new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return onRequest({ request, env, params: {} });
  };

  try {
    const registration = await call('/api/auth/register', 'POST', {
      name: 'Verified Cafe',
      ownerName: 'Owner Person',
      email: 'verify-owner@example.com',
      password: 'a sufficiently long password',
      pin: '123456',
      turnstileToken: 'test-turnstile-token',
      planId: 'plan-starter',
      currency: 'USD'
    });
    assert.equal(registration.status, 200, await registration.clone().text());
    const registrationData = await registration.json() as {
      requiresVerification: boolean;
      user?: unknown;
      tenant: { id: string };
    };
    assert.equal(registrationData.requiresVerification, true);
    assert.equal(registrationData.user, undefined);
    assert.equal(registration.headers.get('set-cookie'), null);
    assert.ok(deliveredBody, 'verification email should be sent');
    const delivered = JSON.parse(deliveredBody) as { html: string };
    const match = delivered.html.match(/verify-email\?token=([^"&\s]+)/);
    assert.ok(match, 'email should contain a verification link');
    const token = decodeURIComponent(match[1]);

    const unverifiedLogin = await call('/api/auth/login', 'POST', {
      email: 'verify-owner@example.com',
      password: 'a sufficiently long password'
    });
    assert.equal(unverifiedLogin.status, 200);
    const unverifiedUser = (await unverifiedLogin.json() as { user: { emailVerified: boolean } }).user;
    assert.equal(unverifiedUser.emailVerified, false);

    const verified = await call(`/api/auth/verify-email?token=${encodeURIComponent(token)}`);
    assert.equal(verified.status, 200);
    assert.match(await verified.text(), /Email verified/);

    const reused = await call(`/api/auth/verify-email?token=${encodeURIComponent(token)}`);
    assert.equal(reused.status, 400);

    const verifiedLogin = await call('/api/auth/login', 'POST', {
      email: 'verify-owner@example.com',
      password: 'a sufficiently long password'
    });
    assert.equal(verifiedLogin.status, 200);
    const verifiedUser = (await verifiedLogin.json() as { user: { emailVerified: boolean } }).user;
    assert.equal(verifiedUser.emailVerified, true);
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('entitlements, invite links, PIN lockout, and expired-trial read-only mode work on SQLite', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  for (const file of [
    '0001_core.sql',
    '0002_public_site_controls.sql',
    '0003_editable_landing_details.sql',
    '0004_editable_public_page_labels.sql',
    '0005_time_entry_compensation_snapshot.sql',
    '0006_email_verification.sql',
    '0007_rebrand_nilelink_stock.sql',
    '0008_plan_presentation_fields.sql',
    '0009_tenant_welcome.sql',
    '0010_shift_overtime.sql',
    '0011_entitlements_trial_invites.sql'
  ]) {
    sqlite.exec(await import('node:fs').then(fs => fs.readFileSync(`migrations/${file}`, 'utf8')));
  }

  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    APP_BASE_URL: 'https://app.example'
  } as never;

  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    const request = new Request(`https://app.example${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return onRequest({ request, env, params: {} });
  };

  try {
    // Register an owner on the Starter plan (no Turnstile/Resend keys → immediate session).
    const registration = await call('/api/auth/register', 'POST', {
      name: 'Invite Test Cafe',
      ownerName: 'Owner Person',
      email: 'invite-owner@example.com',
      password: 'a sufficiently long password',
      pin: '123456',
      planId: 'plan-starter',
      currency: 'USD'
    });
    assert.equal(registration.status, 200, await registration.clone().text());
    const cookie = registration.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(cookie, 'registration should return a session cookie');
    const tenantId = (await registration.json() as { tenant: { id: string } }).tenant.id;

    // Entitlements reflect the seeded Starter plan and full trial access.
    const entitlements = await call(`/api/tenant/entitlements?tenantId=${encodeURIComponent(tenantId)}`, 'GET', undefined, cookie);
    assert.equal(entitlements.status, 200, await entitlements.clone().text());
    const access = (await entitlements.json() as { entitlements: Record<string, unknown> }).entitlements;
    assert.equal(access.planId, 'plan-starter');
    assert.equal(access.mode, 'full');
    assert.equal(access.billingStatus, 'trialing');
    assert.equal((access.entitlements as { limits: Record<string, number> }).limits.max_employees, 3);
    assert.equal((access.entitlements as { features: Record<string, boolean> }).features.auto_order, false);

    // Starter allows 3 employees; the owner is 1, so two more new-hire invites fit and a third is refused.
    const firstInvite = await call('/api/workforce/invites', 'POST', {
      tenantId, name: 'New Barista', role: 'staff'
    }, cookie);
    assert.equal(firstInvite.status, 201, await firstInvite.clone().text());
    const firstInviteData = await firstInvite.json() as { invite: { token: string; requiresSetup: boolean; employeeId: string | null } };
    assert.equal(firstInviteData.invite.requiresSetup, true);
    assert.equal(firstInviteData.invite.employeeId, null);
    assert.ok(firstInviteData.invite.token.length >= 16);

    const secondInvite = await call('/api/workforce/invites', 'POST', {
      tenantId, name: 'Second Barista', role: 'staff'
    }, cookie);
    assert.equal(secondInvite.status, 201, await secondInvite.clone().text());

    const thirdInvite = await call('/api/workforce/invites', 'POST', {
      tenantId, name: 'Third Barista', role: 'staff'
    }, cookie);
    assert.equal(thirdInvite.status, 409, await thirdInvite.clone().text());

    // Public invite info is readable without a session.
    const inviteInfo = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}`);
    assert.equal(inviteInfo.status, 200, await inviteInfo.clone().text());
    const inviteInfoData = await inviteInfo.json() as { invite: { employeeName: string; requiresPinSetup: boolean } };
    assert.equal(inviteInfoData.invite.employeeName, 'New Barista');
    assert.equal(inviteInfoData.invite.requiresPinSetup, true);

    // First open: the invitee chooses a PIN, which creates the employee and signs them in.
    const setup = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}`, 'POST', { pin: '654321' });
    assert.equal(setup.status, 200, await setup.clone().text());
    const setupCookie = setup.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(setupCookie, 'invite setup should return a session cookie');
    const setupUser = (await setup.json() as { user: { role: string; tenantId: string } }).user;
    assert.equal(setupUser.tenantId, tenantId);

    // Wrong PINs accumulate until the fifth failure locks the account.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}/login`, 'POST', { pin: '000000' });
      assert.equal(failed.status, 401, await failed.clone().text());
    }
    const locked = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}/login`, 'POST', { pin: '654321' });
    assert.equal(locked.status, 429, await locked.clone().text());

    // Expire the trial → the workspace drops to read-only and writes are rejected with 402.
    sqlite.exec(`UPDATE tenants SET paid_until = '2000-01-01', trial_end = '2000-01-01' WHERE id = '${tenantId.replace(/'/g, "''")}'`);
    const readOnlyWrite = await call('/api/workforce/invites', 'POST', {
      tenantId, name: 'Blocked Barista', role: 'staff'
    }, cookie);
    assert.equal(readOnlyWrite.status, 402, await readOnlyWrite.clone().text());

    // Reads still work in read-only mode and report the expired billing status.
    const readOnlyEntitlements = await call(`/api/tenant/entitlements?tenantId=${encodeURIComponent(tenantId)}`, 'GET', undefined, cookie);
    assert.equal(readOnlyEntitlements.status, 200, await readOnlyEntitlements.clone().text());
    const readOnlyAccess = (await readOnlyEntitlements.json() as { entitlements: Record<string, unknown> }).entitlements;
    assert.equal(readOnlyAccess.mode, 'readonly');
    assert.equal(readOnlyAccess.billingStatus, 'expired');
  } finally {
    sqlite.close();
  }
});
