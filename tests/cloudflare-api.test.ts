import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import { D1Database, D1Statement, generateTotp } from '../functions/api/_lib/security.ts';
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
  const fs = await import('node:fs');
  const migrationFiles = fs.readdirSync('migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  }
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
    // This scenario predates verification and deliberately runs without a
    // mail provider; the local bypass keeps its legacy immediate-session flow.
    ALLOW_INSECURE_AUTH: '1',
    BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
    BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    BOOTSTRAP_ADMIN_TOTP_SECRET: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    POS_SESSION_SECRET: 'test-pos-session-signing-secret-minimum-32',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site'
  };
  const adminTotp = await generateTotp(env.BOOTSTRAP_ADMIN_TOTP_SECRET);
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

  const callPos = (path: string, method: string, body: unknown, token: string, overrideToken?: string) => {
    const headers = new Headers({
      origin: 'https://app.example',
      'content-type': 'application/json',
      authorization: `Bearer ${token}`
    });
    if (overrideToken) headers.set('x-pos-manager-override', overrideToken);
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
      pin: '482913',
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

    const changeCurrencyToLbp = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { currency: 'LBP' },
      cookie
    );
    assert.equal(changeCurrencyToLbp.status, 200);
    const changeCurrencyBackToUsd = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { currency: 'USD' },
      cookie
    );
    assert.equal(changeCurrencyBackToUsd.status, 200);
    const unsupportedCurrency = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { currency: 'EGP' },
      cookie
    );
    assert.equal(unsupportedCurrency.status, 400);

    for (const weakPin of ['000000', '123456', '987654']) {
      const weakRegistration = await call('/api/auth/register', 'POST', {
        name: 'Weak PIN Cafe',
        ownerName: 'Weak PIN Owner',
        email: `weak-${weakPin}@example.com`,
        password: 'a sufficiently long test password',
        pin: weakPin,
        turnstileToken: 'test-turnstile-token',
        planId: 'plan-starter',
        currency: 'USD'
      });
      assert.equal(weakRegistration.status, 400, 'Weak owner PINs must be rejected.');
    }

    const session = await call('/api/auth/me', 'GET', undefined, cookie);
    assert.equal(session.status, 200);

    const otherRegistration = await call('/api/auth/register', 'POST', {
      name: 'Other Cafe',
      ownerName: 'Other Owner',
      email: 'other-owner@example.com',
      password: 'another sufficiently long password',
      pin: '482914',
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
      pin: '482915',
      payType: 'salary',
      payRateMinor: 420000,
      payPeriod: 'monthly',
      currency: 'USD'
    }, cookie);
    assert.equal(employeeCreate.status, 201);
    const createdEmployee = await employeeCreate.json() as { employee: { id: string } };
    const managerLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '482915'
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
    const managerRosterText = await managerRoster.clone().text();
    const roster = await managerRoster.json() as { employees: Array<Record<string, unknown>> };
    assert.equal(managerRoster.status, 200, managerRosterText);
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

    const cashierCreate = await call('/api/workforce/employees', 'POST', {
      tenantId: registrationData.tenant.id,
      name: 'Cashier User',
      role: 'cashier',
      pin: '482916',
      payType: 'hourly',
      payRateMinor: 1500,
      payPeriod: 'monthly',
      currency: 'USD'
    }, cookie);
    assert.equal(cashierCreate.status, 201, await cashierCreate.clone().text());
    const createdCashier = (await cashierCreate.json() as { employee: { role: string } }).employee;
    assert.equal(createdCashier.role, 'cashier');
    const cashierLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '482916'
    });
    assert.equal(cashierLogin.status, 200);
    const cashierLoginBody = await cashierLogin.clone().json() as { user: { role: string } };
    assert.equal(cashierLoginBody.user.role, 'cashier');
    const cashierCookie = cashierLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cashierCookie);

    const pricedInventory = await call('/api/inventory', 'PUT', {
      tenantId: registrationData.tenant.id,
      items: [{
        ...initialInventory[0],
        nameEn: 'Whole Milk',
        nameAr: 'حليب كامل الدسم',
        brand: 'Valley Dairy',
        barcodes: ['0123456789012', '0123456789029'],
        unitConversions: [{ unit: 'box', baseQuantityMilli: 12_000 }],
        sellPriceMinor: 125,
        taxRateBps: 500,
        taxInclusive: false,
        costMinor: 55,
        unitCost: 0.55,
        expiryTracked: true,
        imageUrl: '/product-images/milk.png',
        archived: false
      }]
    }, cookie);
    assert.equal(pricedInventory.status, 200, await pricedInventory.clone().text());
    const extendedInventory = await call(
      `/api/inventory?tenantId=${registrationData.tenant.id}`,
      'GET', undefined, cookie
    );
    const extendedProduct = (await extendedInventory.json() as { items: Array<Record<string, unknown>> }).items[0];
    assert.deepEqual(extendedProduct.barcodes, ['0123456789012', '0123456789029']);
    assert.deepEqual(extendedProduct.unitConversions, [{ unit: 'box', baseQuantityMilli: 12_000 }]);
    assert.equal(extendedProduct.nameAr, 'حليب كامل الدسم');
    assert.equal(extendedProduct.sellPriceMinor, 125);
    assert.equal(extendedProduct.expiryTracked, true);
    assert.equal(extendedProduct.imageUrl, '/product-images/milk.png');
    assert.equal(extendedProduct.archived, false);

    const branchId = registrationData.tenant.id;
    const secondBranchId = 'branch-location-02';
    sqlite.prepare(
      'INSERT INTO pos_branches (id, tenant_id, name, created_at) VALUES (?, ?, ?, ?)'
    ).run(secondBranchId, registrationData.tenant.id, 'Second Location', new Date().toISOString());
    const cashierCrossBranchPin = await call('/api/pos/pin-session', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId: secondBranchId,
      pin: '482916'
    });
    assert.equal(cashierCrossBranchPin.status, 403);
    const managerPosSession = await call('/api/pos/pin-session', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      pin: '482915'
    });
    assert.equal(managerPosSession.status, 201, await managerPosSession.clone().text());
    const managerToken = (await managerPosSession.json() as { token: string }).token;
    const cashierPosSession = await call('/api/pos/pin-session', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      pin: '482916'
    });
    assert.equal(cashierPosSession.status, 201, await cashierPosSession.clone().text());
    const cashierPosBody = await cashierPosSession.json() as { token: string; user: { role: string } };
    assert.equal(cashierPosBody.user.role, 'cashier');
    const cashierToken = cashierPosBody.token;

    sqlite.prepare(
      `UPDATE plans SET max_terminals = 1,
         entitlements_json = '{"features":{},"limits":{"max_terminals":1}}'
       WHERE id = ?`
    ).run('plan-starter');
    const registerCreate = await callPos('/api/pos/registers', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      name: 'Front Register'
    }, managerToken);
    assert.equal(registerCreate.status, 201, await registerCreate.clone().text());
    const register = (await registerCreate.json() as { register: { id: string } }).register;
    const registerOpen = await callPos(`/api/pos/registers/${register.id}/open`, 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      openingFloatMinor: 10_000
    }, managerToken);
    assert.equal(registerOpen.status, 201, await registerOpen.clone().text());
    const registerSessionId = (await registerOpen.json() as { registerSession: { id: string } }).registerSession.id;
    const cashierRegisters = await callPos(
      `/api/pos/registers?tenantId=${registrationData.tenant.id}&branchId=${branchId}`,
      'GET', undefined, cashierToken
    );
    assert.equal(cashierRegisters.status, 200, await cashierRegisters.clone().text());
    const cashierRegister = (await cashierRegisters.json() as {
      registers: Array<Record<string, unknown>>;
    }).registers[0];
    assert.equal(cashierRegister.open, true);
    assert.equal(cashierRegister.registerSessionId, registerSessionId);
    assert.equal('openingFloatMinor' in cashierRegister, false);

    const overLimitRegister = await callPos('/api/pos/registers', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      name: 'Extra Register'
    }, managerToken);
    assert.equal(overLimitRegister.status, 409, await overLimitRegister.clone().text());
    assert.equal((await overLimitRegister.json() as { error: string }).error, 'limit_exceeded');

    const cashierCatalog = await callPos(
      `/api/pos/catalog?tenantId=${registrationData.tenant.id}&branchId=${branchId}&registerSessionId=${registerSessionId}`,
      'GET', undefined, cashierToken
    );
    assert.equal(cashierCatalog.status, 200, await cashierCatalog.clone().text());
    const catalogItem = (await cashierCatalog.json() as { items: Array<Record<string, unknown>> }).items[0];
    assert.equal('costMinor' in catalogItem, false);
    assert.equal('profitMinor' in catalogItem, false);
    const cashierInventory = await call(`/api/inventory?tenantId=${registrationData.tenant.id}`, 'GET', undefined, cashierCookie);
    const cashierInventoryItem = (await cashierInventory.json() as { items: Array<Record<string, unknown>> }).items[0];
    assert.equal('unitCost' in cashierInventoryItem, false);
    assert.equal('costMinor' in cashierInventoryItem, false);

    const crossTenantCatalog = await callPos(
      `/api/pos/catalog?tenantId=${otherTenant.tenant.id}&branchId=${otherTenant.tenant.id}&registerSessionId=${registerSessionId}`,
      'GET', undefined, cashierToken
    );
    assert.equal(crossTenantCatalog.status, 403);
    const catalogWithoutRegister = await callPos(
      `/api/pos/catalog?tenantId=${registrationData.tenant.id}&branchId=${branchId}`,
      'GET', undefined, cashierToken
    );
    assert.equal(catalogWithoutRegister.status, 409);
    const unauthorizedRegister = await callPos('/api/pos/registers', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      name: 'Unauthorized Register'
    }, cashierToken);
    assert.equal(unauthorizedRegister.status, 403);

    const saleBody = {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      saleId: '4a0a9f6b-4745-4c33-9a9f-a204a9fd3f72',
      deviceId: 'register-device-1',
      deviceSequence: 1,
      expectedTotalMinor: 131,
      lines: [{ itemId: 'milk-item-1', quantityMilli: 1_000 }],
      payments: [
        { method: 'cash', amountMinor: 65, tenderedMinor: 100 },
        { method: 'card', amountMinor: 66 }
      ]
    };
    const tamperedSale = await callPos('/api/pos/sales', 'POST', {
      ...saleBody,
      expectedTotalMinor: 130
    }, cashierToken);
    assert.equal(tamperedSale.status, 409);
    const crossTenantSale = await callPos('/api/pos/sales', 'POST', {
      ...saleBody,
      tenantId: otherTenant.tenant.id,
      branchId: otherTenant.tenant.id
    }, cashierToken);
    assert.equal(crossTenantSale.status, 403);
    const postedSale = await callPos('/api/pos/sales', 'POST', saleBody, cashierToken);
    assert.equal(postedSale.status, 201, await postedSale.clone().text());
    const currencyChangeAfterSale = await call(
      `/api/tenants/${registrationData.tenant.id}`,
      'PUT',
      { currency: 'EUR' },
      cookie
    );
    assert.equal(currencyChangeAfterSale.status, 409);
    const publicReceipt = await callPos(`/api/pos/receipt/${saleBody.saleId}`, 'GET', undefined, '');
    assert.equal(publicReceipt.status, 200, await publicReceipt.clone().text());
    const publicReceiptBody = await publicReceipt.json() as {
      receipt: { saleId: string; lines: Array<{ name: string; quantityMilli: number }> };
      business: { name: string };
    };
    assert.equal(publicReceiptBody.receipt.saleId, saleBody.saleId);
    assert.deepEqual(
      publicReceiptBody.receipt.lines.map(line => [line.name, line.quantityMilli]),
      [['Whole Milk', 1_000]]
    );
    assert.equal(typeof publicReceiptBody.business.name, 'string');
    assert.equal('tenantId' in publicReceiptBody, false);
    assert.equal('cashierId' in publicReceiptBody.receipt, false);
    const storedSale = await callPos(
      `/api/pos/sales/${saleBody.saleId}?tenantId=${registrationData.tenant.id}&branchId=${branchId}&registerSessionId=${registerSessionId}`,
      'GET', undefined, cashierToken
    );
    assert.equal(storedSale.status, 200, await storedSale.clone().text());
    const storedSaleBody = (await storedSale.json() as { sale: Record<string, unknown> }).sale;
    assert.equal(storedSaleBody.totalMinor, 131);
    assert.equal('costMinor' in storedSaleBody, false);
    assert.equal('profitMinor' in storedSaleBody, false);
    assert.equal(
      (storedSaleBody.payments as Array<{ changeMinor: number }>).find(payment => payment.changeMinor > 0)?.changeMinor,
      35
    );
    const regressiveSequence = await callPos('/api/pos/sales', 'POST', {
      ...saleBody,
      saleId: '4a0a9f6b-4745-4c33-9a9f-a204a9fd3f74'
    }, cashierToken);
    assert.equal(regressiveSequence.status, 409);
    const saleReplay = await callPos('/api/pos/sales', 'POST', saleBody, cashierToken);
    assert.equal(saleReplay.status, 200);
    assert.equal((await saleReplay.json() as { replayed: boolean }).replayed, true);
    const saleCount = sqlite.prepare('SELECT COUNT(*) AS count FROM pos_sales WHERE tenant_id = ?')
      .get(registrationData.tenant.id) as { count: number };
    assert.equal(saleCount.count, 1);
    const saleStock = sqlite.prepare('SELECT current_stock AS currentStock FROM inventory_items WHERE tenant_id = ? AND id = ?')
      .get(registrationData.tenant.id, 'milk-item-1') as { currentStock: number };
    assert.equal(saleStock.currentStock, 7);

    const saleItem = sqlite.prepare('SELECT id FROM pos_sale_items_read WHERE sale_id = ?').get(saleBody.saleId) as { id: string };
    const refundBody = {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      saleId: saleBody.saleId,
      reason: 'Damaged package return',
      paymentMethod: 'cash',
      lines: [{ saleItemId: saleItem.id, quantityMilli: 333, restock: true }]
    };
    const refundWithoutManagerPin = await callPos('/api/pos/refunds', 'POST', refundBody, cashierToken);
    assert.equal(refundWithoutManagerPin.status, 403);
    const managerApprovalResponse = await callPos('/api/pos/manager-override', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      pin: '482915',
      permission: 'pos.refund',
      reason: refundBody.reason
    }, cashierToken);
    assert.equal(managerApprovalResponse.status, 201, await managerApprovalResponse.clone().text());
    const managerOverrideToken = (await managerApprovalResponse.json() as { overrideToken: string }).overrideToken;
    const approvedRefund = await callPos('/api/pos/refunds', 'POST', refundBody, cashierToken, managerOverrideToken);
    assert.equal(approvedRefund.status, 201, await approvedRefund.clone().text());
    const replayedOverride = await callPos('/api/pos/refunds', 'POST', refundBody, cashierToken, managerOverrideToken);
    assert.equal(replayedOverride.status, 403);
    const secondManagerApproval = await callPos('/api/pos/manager-override', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      pin: '482915',
      permission: 'pos.refund',
      reason: refundBody.reason
    }, cashierToken);
    assert.equal(secondManagerApproval.status, 201);
    const secondRefund = await callPos('/api/pos/refunds', 'POST', {
      ...refundBody,
      lines: [{ saleItemId: saleItem.id, quantityMilli: 667, restock: true }]
    }, cashierToken, (await secondManagerApproval.json() as { overrideToken: string }).overrideToken);
    assert.equal(secondRefund.status, 201, await secondRefund.clone().text());
    const refundTotal = sqlite.prepare(
      'SELECT SUM(amount_minor) AS total FROM pos_refunds WHERE tenant_id = ? AND sale_id = ?'
    ).get(registrationData.tenant.id, saleBody.saleId) as { total: number };
    assert.equal(refundTotal.total, 131);
    const restoredStock = sqlite.prepare(
      'SELECT current_stock AS currentStock FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).get(registrationData.tenant.id, 'milk-item-1') as { currentStock: number };
    assert.equal(restoredStock.currentStock, 8);
    const refundRecord = sqlite.prepare(
      `SELECT requested_by AS actorId, approved_by AS approverId, reason,
              sale_id AS saleId, amount_minor AS amountMinor
       FROM pos_refunds WHERE tenant_id = ? AND sale_id = ? LIMIT 1`
    ).get(registrationData.tenant.id, saleBody.saleId) as {
      actorId: string; approverId: string; reason: string; saleId: string; amountMinor: number;
    };
    assert.ok(refundRecord.actorId);
    assert.ok(refundRecord.approverId);
    assert.equal(refundRecord.reason, refundBody.reason);
    assert.equal(refundRecord.saleId, saleBody.saleId);
    assert.ok(refundRecord.amountMinor > 0);

    // --- Cart discount: ceiling, manager override and voided-line audit -----
    // 131 minor at 16% -> 21 discount -> 110 charged.
    const discountReason = 'Staff purchase approved by manager';
    const aboveLimitSale = {
      ...saleBody,
      saleId: '4a0a9f6b-4745-4c33-9a9f-a204a9fd3f75',
      deviceSequence: 5,
      expectedTotalMinor: 110,
      discount: { kind: 'percent', rateBps: 1_600, reason: discountReason },
      payments: [{ method: 'card', amountMinor: 110 }]
    };
    const discountWithoutApproval = await callPos('/api/pos/sales', 'POST', aboveLimitSale, cashierToken);
    assert.equal(discountWithoutApproval.status, 403);
    const discountApproval = await callPos('/api/pos/manager-override', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      pin: '482915',
      permission: 'pos.discount',
      reason: discountReason
    }, cashierToken);
    assert.equal(discountApproval.status, 201, await discountApproval.clone().text());
    const discountToken = (await discountApproval.json() as { overrideToken: string }).overrideToken;
    const discountedSale = await callPos('/api/pos/sales', 'POST', aboveLimitSale, cashierToken, discountToken);
    assert.equal(discountedSale.status, 201, await discountedSale.clone().text());
    const discountedRow = sqlite.prepare(
      'SELECT total_minor AS totalMinor, discount_minor AS discountMinor FROM pos_sales WHERE client_sale_id = ?'
    ).get(aboveLimitSale.saleId) as { totalMinor: number; discountMinor: number };
    assert.equal(discountedRow.discountMinor, 20);
    assert.equal(discountedRow.totalMinor, 110);
    const discountAudit = sqlite.prepare(
      `SELECT approver_id AS approverId, reason FROM pos_audit_log_read
       WHERE tenant_id = ? AND action = 'sale.discount' AND entity_id = ?`
    ).get(registrationData.tenant.id, aboveLimitSale.saleId) as { approverId: string; reason: string };
    assert.ok(discountAudit.approverId);
    assert.equal(discountAudit.reason, discountReason);

    // 131 minor at 5% -> 7 discount -> 124 charged, no PIN needed.
    const voidedSale = {
      ...saleBody,
      saleId: '4a0a9f6b-4745-4c33-9a9f-a204a9fd3f76',
      deviceSequence: 6,
      expectedTotalMinor: 125,
      discount: { kind: 'percent', rateBps: 500, reason: 'Loyalty discount' },
      voidedLines: [{
        itemId: 'milk-item-1',
        itemName: 'Whole Milk',
        quantityMilli: 1_000,
        reason: 'Customer changed mind'
      }],
      payments: [{ method: 'card', amountMinor: 125 }]
    };
    const smallDiscount = await callPos('/api/pos/sales', 'POST', voidedSale, cashierToken);
    assert.equal(smallDiscount.status, 201, await smallDiscount.clone().text());
    const voidAudit = sqlite.prepare(
      `SELECT actor_id AS actorId, reason FROM pos_audit_log_read
       WHERE tenant_id = ? AND action = 'sale.line_voided' AND entity_id = ?`
    ).get(registrationData.tenant.id, voidedSale.saleId) as { actorId: string; reason: string };
    assert.ok(voidAudit.actorId);
    assert.equal(voidAudit.reason, 'Customer changed mind');

    const cashMovement = await callPos('/api/pos/cash-movements', 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      registerSessionId,
      movementId: '4a0a9f6b-4745-4c33-9a9f-a204a9fd3f73',
      type: 'pay_in',
      amountMinor: 500,
      reason: 'Till float top-up'
    }, managerToken);
    assert.equal(cashMovement.status, 201, await cashMovement.clone().text());
    const registerClose = await callPos(`/api/pos/register-sessions/${registerSessionId}/close`, 'POST', {
      tenantId: registrationData.tenant.id,
      branchId,
      countedCashMinor: 10_434,
      blindCount: false
    }, managerToken);
    assert.equal(registerClose.status, 200, await registerClose.clone().text());
    const zReport = (await registerClose.json() as { zReport: Record<string, number | null> }).zReport;
    // 131 (cash sale) + 110 (16% discount, card) + 124 (5% discount, card).
    assert.equal(zReport.salesTotalMinor, 366);
    assert.equal(zReport.saleCount, 3);
    assert.equal(zReport.expectedCashMinor, 10_434);
    assert.equal(zReport.overShortMinor, 0);
    assert.throws(
      () => sqlite.prepare('UPDATE pos_sales SET total_minor = 0 WHERE id = ?').run(saleBody.saleId),
      /pos_sales_are_append_only/
    );
    const mismatchAudit = sqlite.prepare(
      `SELECT COUNT(*) AS count FROM pos_audit_log_read WHERE tenant_id = ? AND action = 'sale.total_mismatch'`
    ).get(registrationData.tenant.id) as { count: number };
    // Non-sale audit events go to Workers Logs; only sale facts live in D1 JSON.
    assert.equal(mismatchAudit.count, 0);

    for (const actionType of ['UPDATE_ITEM', 'ADD_ITEM']) {
      const catalogMutation = await call('/api/sync', 'POST', {
        cafeId: registrationData.tenant.id,
        actions: [{
          id: `staff-catalog-${actionType.toLowerCase()}`,
          actionType,
          payload: { item: {} }
        }]
      }, cashierCookie);
      assert.equal(catalogMutation.status, 403);
    }

    const pinLogin = await call('/api/auth/pin', 'POST', {
      tenantId: registrationData.tenant.id,
      pin: '482913'
    });
    assert.equal(pinLogin.status, 200);
    const pinCookie = pinLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(pinCookie);
    sqlite.prepare(
      `UPDATE employees SET pay_type = 'hourly', pay_rate_minor = 1250, pay_period = 'monthly', currency = 'USD'
       WHERE tenant_id = ? AND user_id = (SELECT id FROM users WHERE email = 'owner@example.com')`
    ).run(registrationData.tenant.id);
    sqlite.prepare(
      `UPDATE tenants SET location_lat = 24.7136, location_lng = 46.6753,
         geofence_radius_meters = 100, require_location_for_shift = 1 WHERE id = ?`
    ).run(registrationData.tenant.id);

    const clockIn = await call('/api/workforce/clock', 'POST', {
      tenantId: registrationData.tenant.id,
      action: 'clock_in',
      lat: 0,
      lng: 0
    }, pinCookie);
    assert.equal(clockIn.status, 201);
    const clockInBody = await clockIn.json() as {
      entryId: string;
      locationVerification: string;
      distanceMeters: number;
    };
    assert.equal(clockInBody.locationVerification, 'unverified');
    assert.ok(clockInBody.distanceMeters > 100, 'an outside, client-supplied estimate must not block clock-in');
    const clockInEstimate = sqlite.prepare(
      'SELECT clock_in_lat AS lat, clock_in_lng AS lng, clock_in_distance_meters AS distance FROM time_entries WHERE id = ?'
    ).get(clockInBody.entryId) as { lat: number; lng: number; distance: number };
    assert.equal(clockInEstimate.lat, 0);
    assert.equal(clockInEstimate.lng, 0);
    assert.ok(clockInEstimate.distance > 100);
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
    const entries = await entriesResponse.json() as {
      entries: Array<{ id: string; status: string; clockInLocationVerification: string }>;
    };
    assert.equal(entriesResponse.status, 200);
    assert.equal(entries.entries.length, 1);
    assert.equal(entries.entries[0].status, 'submitted');
    assert.equal(entries.entries[0].clockInLocationVerification, 'unverified');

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
  const fs = await import('node:fs');
  const migrationFiles = fs.readdirSync('migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  }

  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
    BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    POS_SESSION_SECRET: 'test-pos-session-signing-secret-minimum-32',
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
      pin: '482913',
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

    const confirm = await call(`/api/auth/verify-email?token=${encodeURIComponent(token)}`);
    assert.equal(confirm.status, 200);
    assert.match(await confirm.text(), /Confirm your email/);

    const unverifiedAfterPreview = await call('/api/auth/login', 'POST', {
      email: 'verify-owner@example.com',
      password: 'a sufficiently long password'
    });
    const previewUser = (await unverifiedAfterPreview.json() as { user: { emailVerified: boolean } }).user;
    assert.equal(previewUser.emailVerified, false, 'GET must not consume the token');

    const verified = await call('/api/auth/verify-email', 'POST', { token });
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
  const fs = await import('node:fs');
  const migrationFiles = fs.readdirSync('migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  }

  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    ALLOW_INSECURE_AUTH: '1',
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
      pin: '482913',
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
      tenantId, name: 'New Cashier', role: 'cashier'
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
    assert.equal(inviteInfoData.invite.employeeName, 'New Cashier');
    assert.equal(inviteInfoData.invite.requiresPinSetup, true);

    // First open: the invitee chooses a PIN, which creates the employee and signs them in.
    const setup = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}`, 'POST', { pin: '482914' });
    assert.equal(setup.status, 200, await setup.clone().text());
    const setupCookie = setup.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(setupCookie, 'invite setup should return a session cookie');
    const setupUser = (await setup.json() as { user: { role: string; tenantId: string } }).user;
    assert.equal(setupUser.tenantId, tenantId);
    assert.equal(setupUser.role, 'cashier', 'invite redemption must preserve the cashier role');

    // Wrong PINs accumulate until the fifth failure locks the account.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}/login`, 'POST', { pin: '000000' });
      assert.equal(failed.status, 401, await failed.clone().text());
    }
    const locked = await call(`/api/invite/${encodeURIComponent(firstInviteData.invite.token)}/login`, 'POST', { pin: '482914' });
    assert.equal(locked.status, 429, await locked.clone().text());

    // Expire the trial → the workspace drops to read-only and writes are rejected with 402.
    sqlite.prepare(
      `UPDATE tenants SET business_type = 'supermarket', paid_until = '2000-01-01', trial_end = '2000-01-01'
       WHERE id = ?`
    ).run(tenantId);
    const readOnlyWrite = await call('/api/workforce/invites', 'POST', {
      tenantId, name: 'Blocked Barista', role: 'staff'
    }, cookie);
    assert.equal(readOnlyWrite.status, 402, await readOnlyWrite.clone().text());

    // Read-only dashboard access remains available after the trial ends.
    const expiredTrialDashboard = await call(
      `/api/pos/dashboard?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(tenantId)}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(expiredTrialDashboard.status, 200, await expiredTrialDashboard.clone().text());
    assert.equal(
      (await expiredTrialDashboard.json() as { dashboard: { kind: string } }).dashboard.kind,
      'manager'
    );

    // A tenant explicitly marked expired keeps the same read-only access.
    sqlite.prepare('UPDATE tenants SET status = ? WHERE id = ?').run('EXPIRED', tenantId);
    const expiredTenantDashboard = await call(
      `/api/pos/dashboard?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(tenantId)}`,
      'GET',
      undefined,
      cookie
    );
    assert.equal(expiredTenantDashboard.status, 200, await expiredTenantDashboard.clone().text());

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

test('supermarket working-hours schedules, time reviews, swaps and audit are tenant-scoped', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const fs = await import('node:fs');
  const migrationFiles = fs.readdirSync('migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  }
  const db = new SqliteD1(sqlite);
  const env = {
    DB: db,
    ALLOW_INSECURE_AUTH: '1',
    BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
    BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
    SUPER_ADMIN_PIN: '426850',
    EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
    POS_SESSION_SECRET: 'test-pos-session-signing-secret-minimum-32',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site'
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true, hostname: 'app.example', action: 'register'
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const call = (path: string, method = 'GET', body?: unknown, cookie?: string) => {
    const headers = new Headers();
    if (method !== 'GET') {
      headers.set('origin', 'https://app.example');
      headers.set('content-type', 'application/json');
    }
    if (cookie) headers.set('cookie', cookie);
    return onRequest({
      request: new Request(`https://app.example${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      env,
      params: {}
    });
  };

  try {
    const registration = await call('/api/auth/register', 'POST', {
      name: 'Hours Market',
      ownerName: 'Hours Owner',
      email: 'hours-owner@example.com',
      password: 'a sufficiently long password',
      pin: '482913',
      turnstileToken: 'test-turnstile-token',
      planId: 'plan-starter',
      currency: 'USD'
    });
    assert.equal(registration.status, 200, await registration.clone().text());
    const { tenant } = await registration.json() as { tenant: { id: string } };
    const cookie = registration.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    sqlite.prepare("UPDATE tenants SET business_type = 'supermarket', timezone = 'UTC' WHERE id = ?").run(tenant.id);
    sqlite.prepare(
      `UPDATE employees SET pay_type = 'hourly', pay_rate_minor = 1200, pay_period = 'monthly', currency = 'USD'
       WHERE tenant_id = ?`
    ).run(tenant.id);

    const pinLogin = await call('/api/auth/pin', 'POST', { tenantId: tenant.id, pin: '482913' });
    assert.equal(pinLogin.status, 200, await pinLogin.clone().text());
    const pinCookie = pinLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(pinCookie);

    const today = new Date().toISOString().slice(0, 10);
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date().getUTCDay()];
    const createSchedule = await call('/api/workforce/schedules', 'POST', {
      tenantId: tenant.id,
      name: 'Morning',
      days: [weekday],
      startTime: '08:00',
      endTime: '16:00'
    }, cookie);
    assert.equal(createSchedule.status, 201, await createSchedule.clone().text());
    const { schedule } = await createSchedule.json() as { schedule: { id: string } };

    const schedules = await call(`/api/workforce/schedules?tenantId=${tenant.id}`, 'GET', undefined, pinCookie);
    assert.equal(schedules.status, 200);
    assert.equal(((await schedules.json() as { schedules: unknown[] }).schedules).length, 1);

    const branchManagerCreate = await call('/api/workforce/employees', 'POST', {
      tenantId: tenant.id, name: 'Branch Manager', role: 'manager', pin: '482916', branchId: 'branch-a',
      payType: 'salary', payRateMinor: 420000, payPeriod: 'monthly', currency: 'USD'
    }, cookie);
    assert.equal(branchManagerCreate.status, 201, await branchManagerCreate.clone().text());
    const managerLogin = await call('/api/auth/pin', 'POST', { tenantId: tenant.id, pin: '482916' });
    assert.equal(managerLogin.status, 200, await managerLogin.clone().text());
    const managerCookie = managerLogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(managerCookie);
    for (const [name, branchId] of [['Branch A morning', 'branch-a'], ['Branch B evening', 'branch-b']] as const) {
      const response = await call('/api/workforce/schedules', 'POST', {
        tenantId: tenant.id, name, branchId, days: ['Mon'], startTime: '08:00', endTime: '16:00'
      }, cookie);
      assert.equal(response.status, 201, await response.clone().text());
    }
    const scopedSchedules = await call(`/api/workforce/schedules?tenantId=${tenant.id}`, 'GET', undefined, managerCookie);
    assert.equal(scopedSchedules.status, 200);
    const scopedNames = (await scopedSchedules.json() as { schedules: Array<{ name: string }> }).schedules.map(schedule => schedule.name);
    assert.ok(scopedNames.includes('Morning'));
    assert.ok(scopedNames.includes('Branch A morning'));
    assert.ok(!scopedNames.includes('Branch B evening'), 'managers only see their own branch and global schedules');
    assert.equal((await call(
      `/api/workforce/schedules?tenantId=${tenant.id}&branchId=branch-b`, 'GET', undefined, managerCookie
    )).status, 403, 'a manager cannot query another branch schedule');
    assert.equal((await call(
      `/api/workforce/time-entries?tenantId=${tenant.id}&from=${new Date().toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}&branchId=branch-b`,
      'GET', undefined, managerCookie
    )).status, 403, 'a manager cannot query another branch time entries');

    const clockIn = await call('/api/workforce/clock', 'POST', {
      tenantId: tenant.id, action: 'clock_in', source: 'pos'
    }, pinCookie);
    assert.equal(clockIn.status, 201, await clockIn.clone().text());
    const active = await call('/api/workforce/my-time', 'GET', undefined, pinCookie);
    const activeBody = await active.json() as {
      entry: { clockSource: string; scheduleId?: string | null; scheduledStart?: string | null; lateMinutes?: number } | null;
    };
    assert.equal(activeBody.entry?.clockSource, 'pos');
    assert.ok(activeBody.entry?.scheduleId, 'clock-in is linked to the active schedule');
    assert.ok(activeBody.entry?.scheduledStart, 'scheduled start is stored on the entry');
    assert.ok((activeBody.entry?.lateMinutes ?? 0) >= 0);
    assert.equal((await call('/api/workforce/clock', 'POST', {
      tenantId: tenant.id, action: 'clock_out'
    }, pinCookie)).status, 200);

    const from = `${today.slice(0, 8)}01`;
    const history = await call(
      `/api/workforce/my-time/history?tenantId=${tenant.id}&from=${from}&to=${today}`,
      'GET', undefined, pinCookie
    );
    assert.equal(history.status, 200, await history.clone().text());
    const historyBody = await history.json() as { entries: Array<{ clockSource: string; hours: number }> };
    assert.equal(historyBody.entries[0]?.clockSource, 'pos');
    assert.ok(historyBody.entries[0]?.hours >= 0);

    const employeeCreate = await call('/api/workforce/employees', 'POST', {
      tenantId: tenant.id, name: 'Swap Partner', role: 'staff', pin: '482915',
      payType: 'hourly', payRateMinor: 1500, payPeriod: 'monthly', currency: 'USD'
    }, cookie);
    assert.equal(employeeCreate.status, 201, await employeeCreate.clone().text());
    const { employee: partner } = await employeeCreate.json() as { employee: { id: string } };

    const swapRequest = await call('/api/workforce/shift-swaps', 'POST', {
      tenantId: tenant.id, scheduleId: schedule.id, toEmployeeId: partner.id,
      effectiveDate: today, reason: 'Coverage change'
    }, pinCookie);
    assert.equal(swapRequest.status, 201, await swapRequest.clone().text());
    const { swapId } = await swapRequest.json() as { swapId: string };
    const swapReview = await call(`/api/workforce/shift-swaps/${swapId}/review`, 'POST', {
      tenantId: tenant.id, decision: 'approved'
    }, cookie);
    assert.equal(swapReview.status, 200, await swapReview.clone().text());
    const swaps = await call(`/api/workforce/shift-swaps?tenantId=${tenant.id}`, 'GET', undefined, cookie);
    assert.equal(((await swaps.json() as { swaps: Array<{ status: string }> }).swaps)[0]?.status, 'approved');

    const clockInIso = new Date(`${today}T08:00:00.000Z`).toISOString();
    const clockOutIso = new Date(`${today}T16:00:00.000Z`).toISOString();
    const reviewRequest = await call('/api/workforce/time-reviews', 'POST', {
      tenantId: tenant.id, kind: 'missed_clock_in', clockIn: clockInIso,
      clockOut: clockOutIso, breakMinutes: 30, reason: 'Forgot to clock in this morning'
    }, pinCookie);
    assert.equal(reviewRequest.status, 201, await reviewRequest.clone().text());
    const { reviewId } = await reviewRequest.json() as { reviewId: string };
    const reviewQueue = await call(
      `/api/workforce/time-reviews?tenantId=${tenant.id}&status=requested`, 'GET', undefined, cookie
    );
    assert.equal(reviewQueue.status, 200);
    assert.equal(((await reviewQueue.json() as { reviews: unknown[] }).reviews).length, 1);
    const reviewApproval = await call(`/api/workforce/time-reviews/${reviewId}/review`, 'POST', {
      tenantId: tenant.id, decision: 'approved'
    }, cookie);
    assert.equal(reviewApproval.status, 200, await reviewApproval.clone().text());
    const { entryId } = await reviewApproval.json() as { entryId: string };
    assert.ok(entryId);

    const audit = await call(
      `/api/workforce/time-entries/${entryId}/audit?tenantId=${tenant.id}`, 'GET', undefined, cookie
    );
    assert.equal(audit.status, 200, await audit.clone().text());
    assert.ok(Array.isArray((await audit.json() as { audit: unknown[] }).audit));

    const entries = await call(
      `/api/workforce/time-entries?tenantId=${tenant.id}&from=${from}&to=${today}`, 'GET', undefined, cookie
    );
    assert.equal(entries.status, 200);
    const entryRows = (await entries.json() as { entries: Array<{ reviewStatus: string | null; clockSource: string | null }> }).entries;
    assert.ok(entryRows.some(entry => entry.reviewStatus === 'approved' && entry.clockSource === 'missed_punch'));

    const exportResponse = await call(
      `/api/workforce/payroll/export?tenantId=${tenant.id}&from=${from}&to=${today}`, 'GET', undefined, cookie
    );
    assert.equal(exportResponse.status, 200);
    assert.match(await exportResponse.text(), /Clock source/);
    const exportAudit = sqlite.prepare(
      "SELECT COUNT(*) AS count FROM audit_events WHERE tenant_id = ? AND action = 'time.payroll_exported'"
    ).get(tenant.id) as { count: number };
    assert.equal(exportAudit.count, 1, 'payroll export is audited');

    const otherRegistration = await call('/api/auth/register', 'POST', {
      name: 'Cafe Hours', ownerName: 'Cafe Owner', email: 'cafe-hours@example.com',
      password: 'another sufficiently long password', pin: '482917',
      turnstileToken: 'test-turnstile-token', planId: 'plan-starter', currency: 'USD'
    });
    assert.equal(otherRegistration.status, 200);
    const { tenant: otherTenant } = await otherRegistration.json() as { tenant: { id: string } };
    const otherCookie = otherRegistration.headers.get('set-cookie')?.split(';')[0];
    assert.ok(otherCookie);
    const otherSchedules = await call(`/api/workforce/schedules?tenantId=${otherTenant.id}`, 'GET', undefined, otherCookie);
    assert.equal(otherSchedules.status, 404, 'advanced hours are supermarket-only');
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

async function freshMigratedSqlite(): Promise<DatabaseSync> {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const fs = await import('node:fs');
  const migrations = fs.readdirSync('migrations')
    .filter(name => name.endsWith('.sql'))
    .sort();
  for (const file of migrations) sqlite.exec(fs.readFileSync(`migrations/${file}`, 'utf8'));
  return sqlite;
}

const STRICT_BASE_ENV = {
  BOOTSTRAP_ADMIN_EMAIL: 'platform@example.com',
  BOOTSTRAP_ADMIN_TOKEN: 'test-bootstrap-token-that-is-long-enough-32',
  SUPER_ADMIN_PIN: '426850',
  EMPLOYEE_PIN_PEPPER: 'test-pin-pepper-that-is-at-least-32-characters',
  POS_SESSION_SECRET: 'test-pos-session-signing-secret-minimum-32',
  APP_BASE_URL: 'https://app.example'
};

function strictCall(env: Record<string, unknown>) {
  return (path: string, method = 'GET', body?: unknown, cookie?: string) => {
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
}

test('production registration fails closed without mail, CAPTCHA or working delivery', async () => {
  const sqlite = await freshMigratedSqlite();
  const db = new SqliteD1(sqlite);
  const originalFetch = globalThis.fetch;
  const registration = {
    name: 'Hardened Cafe',
    ownerName: 'Owner Person',
    email: 'hardened-owner@example.com',
    password: 'a sufficiently long password',
    pin: '482913',
    turnstileToken: 'test-turnstile-token',
    planId: 'plan-starter',
    currency: 'USD'
  };
  const turnstileResponse = () => new Response(JSON.stringify({
    success: true, hostname: 'app.example', action: 'register'
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    // No mail provider: strict mode refuses instead of verifying by assumption.
    globalThis.fetch = async () => turnstileResponse();
    let response = await strictCall({ ...STRICT_BASE_ENV, DB: db, TURNSTILE_SECRET_KEY: 'test' })(
      '/api/auth/register', 'POST', registration
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: string }).error, 'email_verification_unavailable');

    // No Turnstile secret: strict mode refuses instead of skipping the check.
    globalThis.fetch = async () => new Response(JSON.stringify({ id: 'email-1' }), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    });
    response = await strictCall({
      ...STRICT_BASE_ENV, DB: db, RESEND_API_KEY: 'resend-test-key', MAIL_FROM: 'NileLink <no-reply@example.com>'
    })('/api/auth/register', 'POST', registration);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: string }).error, 'verification_unavailable');

    // Provider rejection: no rows activated and no session issued.
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('challenges.cloudflare.com')) return turnstileResponse();
      if (url.includes('api.resend.com')) return new Response('{}', { status: 500 });
      return new Response('{}', { status: 200 });
    };
    response = await strictCall({
      ...STRICT_BASE_ENV, DB: db, TURNSTILE_SECRET_KEY: 'test',
      RESEND_API_KEY: 'resend-test-key', MAIL_FROM: 'NileLink <no-reply@example.com>'
    })('/api/auth/register', 'POST', registration);
    assert.equal(response.status, 502);
    assert.equal((await response.json() as { error: string }).error, 'verification_email_failed');
    assert.equal(response.headers.get('set-cookie'), null, 'a failed delivery never creates a session');
    const counts = sqlite.prepare(
      'SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM tenants) AS tenants'
    ).get() as { users: number; tenants: number };
    assert.deepEqual({ ...counts }, { users: 0, tenants: 0 });
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('Super Admin setup, login and password change require a valid authenticator code', async () => {
  const sqlite = await freshMigratedSqlite();
  const db = new SqliteD1(sqlite);
  const originalFetch = globalThis.fetch;
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const totp = await generateTotp(secret);
  const env = { ...STRICT_BASE_ENV, DB: db, BOOTSTRAP_ADMIN_TOTP_SECRET: secret };
  const call = strictCall(env);
  const admin = {
    email: env.BOOTSTRAP_ADMIN_EMAIL,
    password: 'platform admin password is sufficiently long',
    token: env.BOOTSTRAP_ADMIN_TOKEN,
    pin: env.SUPER_ADMIN_PIN
  };
  try {
    globalThis.fetch = async () => new Response('{}', { status: 200 });
    const missingSetupCode = await call('/api/auth/setup', 'POST', admin);
    assert.equal(missingSetupCode.status, 401);
    assert.equal((await missingSetupCode.json() as { error: string }).error, 'super_admin_mfa_invalid');

    const setup = await call('/api/auth/setup', 'POST', { ...admin, totp });
    assert.equal(setup.status, 200, await setup.clone().text());
    const cookie = setup.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);

    const missingLoginCode = await call('/api/auth/login', 'POST', {
      email: admin.email, password: admin.password, pin: admin.pin
    });
    assert.equal(missingLoginCode.status, 401);
    const login = await call('/api/auth/login', 'POST', {
      email: admin.email, password: admin.password, pin: admin.pin, totp
    });
    assert.equal(login.status, 200, await login.clone().text());

    const wrongChangeCode = await call('/api/auth/change-password', 'POST', {
      password: admin.password, newPassword: 'a different platform administrator password',
      pin: admin.pin, totp: '000000'
    }, cookie);
    assert.equal(wrongChangeCode.status, 401);
    const changed = await call('/api/auth/change-password', 'POST', {
      password: admin.password, newPassword: 'a different platform administrator password',
      pin: admin.pin, totp
    }, cookie);
    assert.equal(changed.status, 200, await changed.clone().text());
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('health reports ready only when release auth secrets are configured', async () => {
  const sqlite = await freshMigratedSqlite();
  const db = new SqliteD1(sqlite);
  const base = { ...STRICT_BASE_ENV, DB: db };
  const call = strictCall(base);
  try {
    const degraded = await call('/api/health');
    assert.equal(degraded.status, 503);
    const degradedBody = await degraded.json() as Record<string, unknown>;
    assert.equal(degradedBody.status, 'degraded');
    assert.equal(degradedBody.registrationReady, false);
    assert.equal(degradedBody.superAdminMfaReady, false);
    assert.equal(degradedBody.licenseSigningConfigured, false);

    const complete = {
      ...base,
      TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
      TURNSTILE_SITE_KEY: 'test-turnstile-site',
      RESEND_API_KEY: 'resend-test-key',
      MAIL_FROM: 'NileLink <no-reply@example.com>',
      BOOTSTRAP_ADMIN_TOTP_SECRET: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
      LICENSE_SIGNING_SECRET: 'local-only-license-signing-secret-32chars'
    };
    const ready = await strictCall(complete)('/api/health');
    assert.equal(ready.status, 200, await ready.clone().text());
    const readyBody = await ready.json() as Record<string, unknown>;
    assert.equal(readyBody.status, 'ready');
    assert.equal(readyBody.registrationReady, true);
    assert.equal(readyBody.superAdminMfaReady, true);

    // Four-character PINs used to satisfy health but could never be used to log in.
    const shortPin = await strictCall({ ...complete, SUPER_ADMIN_PIN: '1234' })('/api/health');
    assert.equal(shortPin.status, 503);
    assert.equal((await shortPin.json() as { authConfigured: boolean }).authConfigured, false);

    // A local-only bypass is the explicit exception for dev/E2E processes.
    const dev = await strictCall({ ...base, ALLOW_INSECURE_AUTH: '1' })('/api/health');
    assert.equal(dev.status, 200);
  } finally {
    sqlite.close();
  }
});

test('resend verification fails closed without a mail provider outside local dev', async () => {
  const sqlite = await freshMigratedSqlite();
  const db = new SqliteD1(sqlite);
  const devEnv = { ...STRICT_BASE_ENV, DB: db, ALLOW_INSECURE_AUTH: '1' };
  const strictEnv = { ...STRICT_BASE_ENV, DB: db };
  const email = 'resend-hardening@example.com';
  try {
    // Seed an unverified owner through the explicit local bypass, then drop the
    // flag so the resend path sees a production-like environment.
    const seeded = await strictCall(devEnv)('/api/auth/register', 'POST', {
      name: 'Resend Cafe', ownerName: 'Resend Owner', email,
      password: 'a sufficiently long password', pin: '482913',
      planId: 'plan-starter', currency: 'USD'
    });
    assert.equal(seeded.status, 200, await seeded.clone().text());
    const cookie = seeded.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    sqlite.prepare('UPDATE users SET email_verified = 0 WHERE email = ?').run(email);

    const failed = await strictCall(strictEnv)('/api/auth/resend-verification', 'POST', {}, cookie);
    assert.equal(failed.status, 503);
    assert.equal((await failed.json() as { error: string }).error, 'email_verification_unavailable');
    const verified = sqlite.prepare('SELECT email_verified AS value FROM users WHERE email = ?')
      .get(email) as { value: number };
    assert.equal(verified.value, 0, 'a failed resend never activates the account');

    const local = await strictCall(devEnv)('/api/auth/resend-verification', 'POST', {}, cookie);
    assert.equal(local.status, 200);
    assert.equal((await local.json() as { alreadyVerified: boolean }).alreadyVerified, true);
  } finally {
    sqlite.close();
  }
});
