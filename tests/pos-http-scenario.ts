/**
 * The POS integration scenario, written against the `PosTarget` interface so
 * the same checks run on the node:sqlite shim (`npm test`) and on
 * `wrangler pages dev` with a real D1 database (`npm run test:http:workerd`).
 *
 * Nothing here is mocked: every call is HTTP against the production handler,
 * and every database assertion reads the database the handler actually wrote.
 */
import assert from 'node:assert/strict';
import {
  demoSessionCookie,
  POS_BRANCH_ID,
  POS_CASHIER_B_PIN,
  POS_CASHIER_PIN,
  POS_MANAGER_PIN,
  POS_OTHER_TENANT_ID,
  POS_OWNER_PIN,
  POS_SECOND_BRANCH_ID,
  POS_TENANT_ID
} from '../scripts/e2e-pos-backend';
import type { PosTarget } from './pos-http-target';

const REGISTER_SESSION_ID = 'register-session-front';

interface PosTokens {
  cashier: string;
  cashierB: string;
  manager: string;
  owner: string;
}

async function signIn(target: PosTarget, pin: string): Promise<string> {
  const response = await target.call('/api/pos/pin-session', {
    method: 'POST',
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin })
  });
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json() as { token: string }).token;
}

async function callDashboard(
  target: PosTarget,
  cookie?: string,
  tenantId = POS_TENANT_ID,
  branchId = POS_BRANCH_ID,
  token?: string
): Promise<Response> {
  const date = new Date().toISOString().slice(0, 10);
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  return target.call(
    `/api/pos/dashboard?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(branchId)}&date=${date}`,
    { headers }
  );
}

function salesHistoryPath(
  path = '/api/pos/sales/history',
  params: Record<string, string | number | boolean | undefined> = {},
  tenantId = POS_TENANT_ID,
  branchId = POS_BRANCH_ID
): string {
  const query = new URLSearchParams({ tenantId, branchId });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  return `${path}?${query}`;
}

async function callHistory(
  target: PosTarget,
  path: string,
  options: { token?: string; cookie?: string; method?: string; body?: string } = {}
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body) headers['content-type'] = 'application/json';
  return target.call(path, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body ? { body: options.body } : {})
  });
}

function objectKeysDeep(value: unknown): Set<string> {
  const keys = new Set<string>();
  const walk = (current: unknown) => {
    if (!current || typeof current !== 'object') return;
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }
    for (const [key, child] of Object.entries(current as Record<string, unknown>)) {
      keys.add(key);
      walk(child);
    }
  };
  walk(value);
  return keys;
}

function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: POS_TENANT_ID,
    branchId: POS_BRANCH_ID,
    registerSessionId: REGISTER_SESSION_ID,
    saleId: crypto.randomUUID(),
    deviceId: 'http-device-1',
    deviceSequence: 1,
    expectedTotalMinor: 678,
    lines: [
      { itemId: 'juice-01', quantityMilli: 1_000 },
      { itemId: 'bread-01', quantityMilli: 1_000 },
      { itemId: 'milk-01', quantityMilli: 1_000 }
    ],
    payments: [{ method: 'cash', amountMinor: 678, tenderedMinor: 1_000 }],
    ...overrides
  };
}

export async function runPosScenario(target: PosTarget): Promise<void> {
  const tokens: PosTokens = {
    cashier: await signIn(target, POS_CASHIER_PIN),
    cashierB: await signIn(target, POS_CASHIER_B_PIN),
    manager: await signIn(target, POS_MANAGER_PIN),
    owner: await signIn(target, POS_OWNER_PIN)
  };
  // The cashier dashboard is scoped to the open staff shift, not merely to an
  // open till. Seed that shift before any cashier sale is posted.
  const activeShiftId = 'http-active-shift-cashier';
  const shiftStartedAt = new Date(Date.now() - 60_000).toISOString();
  await target.query(
    `INSERT INTO time_entries
       (id, tenant_id, employee_id, branch_id, clock_in, clock_out, break_minutes,
        notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 0, '', 'open', ?, ?)`,
    activeShiftId, POS_TENANT_ID, 'emp-cashier', POS_BRANCH_ID,
    shiftStartedAt, shiftStartedAt, shiftStartedAt
  );

  // --- a. discount above the limit needs a manager override ----------------
  const discountReason = 'Staff purchase approved by manager';
  const discountSale = saleBody({
    saleId: crypto.randomUUID(),
    deviceSequence: 10,
    expectedTotalMinor: 507,
    discount: { kind: 'percent', rateBps: 2_500, reason: discountReason },
    payments: [{ method: 'card', amountMinor: 507 }]
  });
  const discountDenied = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier, body: JSON.stringify(discountSale)
  });
  assert.equal(discountDenied.status, 403, await discountDenied.clone().text());

  const override = await target.call('/api/pos/manager-override', {
    method: 'POST',
    token: tokens.cashier,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID,
      branchId: POS_BRANCH_ID,
      registerSessionId: REGISTER_SESSION_ID,
      pin: POS_MANAGER_PIN,
      permission: 'pos.discount',
      reason: discountReason
    })
  });
  assert.equal(override.status, 201, await override.clone().text());
  const overrideToken = (await override.json() as { overrideToken: string }).overrideToken;

  const discountPosted = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier, overrideToken,
    body: JSON.stringify(discountSale)
  });
  assert.equal(discountPosted.status, 201, await discountPosted.clone().text());
  const discountSaleResult = await discountPosted.json() as {
    sale: { totalMinor: number; discountMinor: number };
  };
  // Tax after discount: 25% of the 6.50 net is 1.63, tax falls to 0.20.
  assert.equal(discountSaleResult.sale.discountMinor, 163);
  assert.equal(discountSaleResult.sale.totalMinor, 507);

  // --- b. replaying the same UUID returns the original ---------------------
  const replay = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier, overrideToken,
    body: JSON.stringify(discountSale)
  });
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.equal((await replay.json() as { replayed: boolean }).replayed, true);
  const saleRows = await target.query<{ count: number }>(
    'SELECT COUNT(*) AS count FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?',
    POS_TENANT_ID, discountSale.saleId as string
  );
  assert.equal(saleRows[0].count, 1);

  // --- c. a tampered total is rejected ------------------------------------
  const tampered = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier,
    body: JSON.stringify(saleBody({ saleId: crypto.randomUUID(), deviceSequence: 11, expectedTotalMinor: 500 }))
  });
  assert.equal(tampered.status, 409);
  assert.equal((await tampered.json() as { error: string }).error, 'pos_total_mismatch');

  // --- d. cashier tokens never see cost or profit -------------------------
  const catalog = await target.call(
    `/api/pos/catalog?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&registerSessionId=${REGISTER_SESSION_ID}`,
    { token: tokens.cashier }
  );
  assert.equal(catalog.status, 200);
  const catalogItems = (await catalog.json() as { items: Array<Record<string, unknown>> }).items;
  assert.ok(catalogItems.length >= 3);
  assert.ok(catalogItems.every(item => !('costMinor' in item) && !('profitMinor' in item)));
  assert.equal(
    catalogItems.find(item => item.id === 'juice-01')?.imageUrl,
    '/item-images/citrus.svg'
  );

  const readSale = await target.call(
    `/api/pos/sales/${discountSale.saleId}?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&registerSessionId=${REGISTER_SESSION_ID}`,
    { token: tokens.cashier }
  );
  assert.equal(readSale.status, 200, await readSale.clone().text());
  const saleDetail = (await readSale.json() as { sale: Record<string, unknown> }).sale;
  assert.equal('costMinor' in saleDetail, false);
  assert.equal('profitMinor' in saleDetail, false);

  // --- whole-app identity: a PIN session is not a back-office session ------
  for (const backendPath of [
    `/api/inventory?tenantId=${POS_TENANT_ID}`,
    `/api/workforce/employees?tenantId=${POS_TENANT_ID}`,
    `/api/tenant/entitlements?tenantId=${POS_TENANT_ID}`
  ]) {
    for (const [label, token] of [['cashier', tokens.cashier], ['manager', tokens.manager]] as const) {
      const denied = await target.call(backendPath, { token });
      assert.ok(
        [401, 403].includes(denied.status),
        `${label} POS token reached ${backendPath}: ${denied.status}`
      );
    }
  }

  // --- e. cross-tenant and cross-branch access is denied ------------------
  const crossTenantCatalog = await target.call(
    `/api/pos/catalog?tenantId=${POS_OTHER_TENANT_ID}&branchId=${POS_OTHER_TENANT_ID}&registerSessionId=${REGISTER_SESSION_ID}`,
    { token: tokens.cashier }
  );
  assert.equal(crossTenantCatalog.status, 403);

  const crossTenantSale = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier,
    body: JSON.stringify(saleBody({
      tenantId: POS_OTHER_TENANT_ID,
      branchId: POS_OTHER_TENANT_ID,
      saleId: crypto.randomUUID(),
      deviceSequence: 12
    }))
  });
  assert.equal(crossTenantSale.status, 403);

  const crossBranchRead = await target.call(
    `/api/pos/sales/${discountSale.saleId}?tenantId=${POS_TENANT_ID}&branchId=${POS_SECOND_BRANCH_ID}&registerSessionId=${REGISTER_SESSION_ID}`,
    { token: tokens.cashier }
  );
  assert.ok([403, 404, 409].includes(crossBranchRead.status), `unexpected ${crossBranchRead.status}`);

  // --- f. refund needs a manager PIN and restocks the item ----------------
  const saleItemRows = await target.query<{ id: string }>(
    "SELECT id FROM pos_sale_items_read WHERE sale_id = ? AND item_id = 'juice-01'",
    discountSale.saleId as string
  );
  const saleItem = saleItemRows[0];
  const stockBefore = (await target.query<{ currentStock: number }>(
    "SELECT current_stock AS currentStock FROM inventory_items WHERE tenant_id = ? AND id = 'juice-01'",
    POS_TENANT_ID
  ))[0];
  const refundBody = {
    tenantId: POS_TENANT_ID,
    branchId: POS_BRANCH_ID,
    registerSessionId: REGISTER_SESSION_ID,
    saleId: discountSale.saleId,
    reason: 'Damaged bottle returned',
    paymentMethod: 'cash',
    lines: [{ saleItemId: saleItem.id, quantityMilli: 1_000, restock: true }]
  };
  const refundDenied = await target.call('/api/pos/refunds', {
    method: 'POST', token: tokens.cashier, body: JSON.stringify(refundBody)
  });
  assert.equal(refundDenied.status, 403);

  const refundOverride = await target.call('/api/pos/manager-override', {
    method: 'POST', token: tokens.cashier,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID,
      branchId: POS_BRANCH_ID,
      registerSessionId: REGISTER_SESSION_ID,
      pin: POS_MANAGER_PIN,
      permission: 'pos.refund',
      reason: refundBody.reason
    })
  });
  assert.equal(refundOverride.status, 201, await refundOverride.clone().text());
  const refundToken = (await refundOverride.json() as { overrideToken: string }).overrideToken;
  const refunded = await target.call('/api/pos/refunds', {
    method: 'POST', token: tokens.cashier, overrideToken: refundToken,
    body: JSON.stringify(refundBody)
  });
  assert.equal(refunded.status, 201, await refunded.clone().text());
  const refundResult = await refunded.json() as {
    refund: { id: string; amountMinor: number; taxMinor: number };
  };
  // The juice line after the 25% cart discount: 1.88 net + 0.09 tax = 1.97.
  assert.equal(refundResult.refund.amountMinor, 197);
  assert.equal(refundResult.refund.taxMinor, 9);
  const refundTaxRow = await target.query<{ taxMinor: number }>(
    'SELECT tax_minor AS taxMinor FROM pos_refunds WHERE id = ?', refundResult.refund.id
  );
  assert.equal(refundTaxRow[0].taxMinor, 9);
  const refundItemTaxRow = await target.query<{ taxMinor: number }>(
    'SELECT tax_minor AS taxMinor FROM pos_refund_items WHERE refund_id = ?', refundResult.refund.id
  );
  assert.equal(refundItemTaxRow[0].taxMinor, 9);
  const rereadSale = await target.call(
    `/api/pos/sales/${discountSale.saleId}?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&registerSessionId=${REGISTER_SESSION_ID}`,
    { token: tokens.cashier }
  );
  const rereadBody = await rereadSale.json() as { sale: { refundedMinor: number; refundedTaxMinor: number } };
  assert.equal(rereadBody.sale.refundedMinor, 197);
  assert.equal(rereadBody.sale.refundedTaxMinor, 9);
  const stockAfter = await target.query<{ currentStock: number }>(
    "SELECT current_stock AS currentStock FROM inventory_items WHERE tenant_id = ? AND id = 'juice-01'",
    POS_TENANT_ID
  );
  assert.equal(stockAfter[0].currentStock, stockBefore.currentStock + 1);

  // --- g. sales cannot be edited or deleted through any endpoint ----------
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const mutate = await target.call(`/api/pos/sales/${discountSale.saleId}`, {
      method, token: tokens.manager, body: JSON.stringify({ totalMinor: 1 })
    });
    assert.equal(mutate.status, 404, `${method} should not be routed`);
  }
  await target.execExpectError(
    `UPDATE pos_sales SET total_minor = 0 WHERE id = '${discountSale.saleId}'`,
    /pos_sales_are_append_only/
  );
  await target.execExpectError(
    `DELETE FROM pos_sales WHERE id = '${discountSale.saleId}'`,
    /pos_sales_are_append_only/
  );

  // --- admin settings: owner-only, validated, audited ----------------------
  const settingsBody = {
    tenantId: POS_TENANT_ID,
    branchId: POS_BRANCH_ID,
    maxDiscountBps: 1_500,
    refundManagerLimitMinor: 2_000,
    taxOnDiscountedBase: false,
    allowNegativeStock: true,
    receiptPaper: '58mm',
    autoPrintReceipt: true,
    receiptFooter: 'Thanks from the smoke test',
    taxNumber: 'VAT-123456',
    receiptCompanyName: 'Demo Retail',
    receiptEmail: 'receipts@example.com',
    receiptLogoUrl: 'data:image/jpeg;base64,/9j/2Q=='
  };
  const initialSettings = await target.call(
    `/api/pos/settings?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { token: tokens.cashier }
  );
  assert.equal(initialSettings.status, 200, await initialSettings.clone().text());
  const initialSettingsBody = await initialSettings.json() as { settings: { autoPrintReceipt: boolean } };
  // The tenant's settings row is initialized without an explicit value, so
  // this verifies the migration's default for a newly initialized tenant.
  assert.equal(initialSettingsBody.settings.autoPrintReceipt, true);

  const cashierSettings = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.cashier, body: JSON.stringify(settingsBody)
  });
  assert.equal(cashierSettings.status, 403);
  const managerSettings = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.manager, body: JSON.stringify(settingsBody)
  });
  assert.equal(managerSettings.status, 403);

  const invalidPaper = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, receiptPaper: 'a3' })
  });
  assert.equal(invalidPaper.status, 400);
  assert.equal((await invalidPaper.json() as { error: string }).error, 'pos_settings_paper_invalid');
  const invalidAutoPrint = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, autoPrintReceipt: 'yes' })
  });
  assert.equal(invalidAutoPrint.status, 400);
  assert.equal((await invalidAutoPrint.json() as { error: string }).error, 'pos_settings_auto_print_invalid');
  const invalidTaxNumber = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, taxNumber: 'not a number!' })
  });
  assert.equal(invalidTaxNumber.status, 400);
  assert.equal((await invalidTaxNumber.json() as { error: string }).error, 'pos_settings_tax_number_invalid');
  const invalidDiscount = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, maxDiscountBps: 10_001 })
  });
  assert.equal(invalidDiscount.status, 400);
  assert.equal((await invalidDiscount.json() as { error: string }).error, 'pos_settings_discount_invalid');
  const crossTenantSettings = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, tenantId: POS_OTHER_TENANT_ID, branchId: POS_OTHER_TENANT_ID })
  });
  assert.equal(crossTenantSettings.status, 403);

  const savedSettings = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner, body: JSON.stringify(settingsBody)
  });
  assert.equal(savedSettings.status, 200, await savedSettings.clone().text());
  const savedBody = (await savedSettings.json() as { settings: Record<string, unknown> }).settings;
  assert.equal(savedBody.maxDiscountBps, 1_500);
  assert.equal(savedBody.receiptPaper, '58mm');
  assert.equal(savedBody.autoPrintReceipt, true);
  assert.equal(savedBody.taxNumber, 'VAT-123456');
  assert.equal(savedBody.receiptCompanyName, 'Demo Retail');
  assert.equal(savedBody.receiptEmail, 'receipts@example.com');
  assert.equal(savedBody.receiptLogoUrl, 'data:image/jpeg;base64,/9j/2Q==');
  assert.equal(savedBody.taxOnDiscountedBase, false);
  assert.equal(savedBody.allowNegativeStock, true);

  const readBackSettings = await target.call(
    `/api/pos/settings?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { token: tokens.cashier }
  );
  const readBackBody = await readBackSettings.json() as {
    settings: {
      receiptPaper: string; receiptFooter: string; taxNumber: string; allowNegativeStock: boolean;
      autoPrintReceipt: boolean;
      lastChange: { by: string; at: string } | null;
    };
  };
  assert.equal(readBackBody.settings.receiptPaper, '58mm');
  assert.equal(readBackBody.settings.autoPrintReceipt, true);
  assert.equal(readBackBody.settings.receiptFooter, 'Thanks from the smoke test');
  assert.equal(readBackBody.settings.taxNumber, 'VAT-123456');
  assert.equal(readBackBody.settings.allowNegativeStock, true);
  const settingsChangeMetadata = await target.query<{ last_change_json: string }>(
    'SELECT last_change_json FROM pos_settings WHERE tenant_id = ?',
    POS_TENANT_ID
  );
  const parsedSettingsChange = JSON.parse(settingsChangeMetadata[0].last_change_json) as Record<string, unknown>;
  assert.equal('before' in parsedSettingsChange, false);
  assert.equal('after' in parsedSettingsChange, false);
  // The receipt reads these three fields, so a cashier must be able to read them.
  assert.equal(readBackBody.settings.lastChange?.by, 'Demo Owner');
  assert.ok(readBackSettings.headers.get('content-type')?.includes('application/json'));

  // Change metadata stays on the settings row; the audit event goes to Workers Logs.
  const settingsAudit = await target.query<{ count: number }>(
    `SELECT COUNT(*) AS count FROM pos_audit_log
     WHERE tenant_id = ? AND action = 'settings.updated'`,
    POS_TENANT_ID
  );
  assert.equal(settingsAudit[0].count, 0);
  assert.equal(readBackBody.settings.lastChange?.by, 'Demo Owner');

  const autoPrintOff = await target.call('/api/pos/settings', {
    method: 'PUT', token: tokens.owner,
    body: JSON.stringify({ ...settingsBody, autoPrintReceipt: false })
  });
  assert.equal(autoPrintOff.status, 200, await autoPrintOff.clone().text());
  assert.equal(
    (await autoPrintOff.json() as { settings: { autoPrintReceipt: boolean } }).settings.autoPrintReceipt,
    false
  );

  // --- cash drawer: pay in and pay out need a reason and manager rights ----
  const movement = (type: 'pay_in' | 'pay_out', amountMinor: number, reason: string,
    movementId = crypto.randomUUID()) => ({
    tenantId: POS_TENANT_ID,
    branchId: POS_BRANCH_ID,
    registerSessionId: REGISTER_SESSION_ID,
    movementId,
    type,
    amountMinor,
    reason
  });

  const cashierMovement = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.cashier,
    body: JSON.stringify(movement('pay_in', 5_000, 'Change from the safe'))
  });
  assert.equal(cashierMovement.status, 403);
  const shortReason = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_in', 5_000, 'ok'))
  });
  assert.equal(shortReason.status, 400);
  assert.equal((await shortReason.json() as { error: string }).error, 'pos_movement_reason_required');
  const zeroAmount = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_in', 0, 'Change from the safe'))
  });
  assert.equal(zeroAmount.status, 400);

  const payInId = crypto.randomUUID();
  const payIn = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_in', 5_000, 'Change from the safe', payInId))
  });
  assert.equal(payIn.status, 201, await payIn.clone().text());
  const payInReplay = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_in', 5_000, 'Change from the safe', payInId))
  });
  assert.equal(payInReplay.status, 200);
  assert.equal((await payInReplay.json() as { replayed: boolean }).replayed, true);
  const payInMismatch = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_out', 5_000, 'Change from the safe', payInId))
  });
  assert.equal(payInMismatch.status, 409);
  assert.equal((await payInMismatch.json() as { error: string }).error, 'pos_movement_replay_mismatch');

  const payOut = await target.call('/api/pos/cash-movements', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(movement('pay_out', 2_000, 'Courier paid from the till'))
  });
  assert.equal(payOut.status, 201, await payOut.clone().text());

  // --- register summary: the drawer the cashier is about to count ---------
  const cashierSummary = await target.call(
    `/api/pos/register-sessions/${REGISTER_SESSION_ID}/summary?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { token: tokens.cashier }
  );
  assert.equal(cashierSummary.status, 403);
  const summaryResponse = await target.call(
    `/api/pos/register-sessions/${REGISTER_SESSION_ID}/summary?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { token: tokens.manager }
  );
  assert.equal(summaryResponse.status, 200, await summaryResponse.clone().text());
  const summaryBody = await summaryResponse.json() as {
    summary: {
      openingFloatMinor: number; cashSalesMinor: number; cashRefundsMinor: number;
      payInTotalMinor: number; payOutTotalMinor: number; expectedCashMinor: number;
    };
    movements: Array<{ type: string; amountMinor: number; reason: string }>;
  };
  // Float 100.00, no cash sales (the sale was paid by card), 1.97 cash refund,
  // 50.00 paid in and 20.00 paid out.
  assert.equal(summaryBody.summary.openingFloatMinor, 10_000);
  assert.equal(summaryBody.summary.cashSalesMinor, 0);
  assert.equal(summaryBody.summary.cashRefundsMinor, 197);
  assert.equal(summaryBody.summary.payInTotalMinor, 5_000);
  assert.equal(summaryBody.summary.payOutTotalMinor, 2_000);
  assert.equal(summaryBody.summary.expectedCashMinor, 12_803);
  assert.equal(summaryBody.movements.length, 2);
  assert.deepEqual(
    summaryBody.movements.map(entry => entry.type).sort(),
    ['pay_in', 'pay_out']
  );

  // --- retail dashboard: role-scoped server payloads ----------------------
  // A real sale records the void price in the audit ledger. Use a separate
  // open register so the Z-report assertions below still describe one drawer.
  const voidRegisterResponse = await target.call('/api/pos/registers', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, name: 'Dashboard Audit Register' })
  });
  assert.equal(voidRegisterResponse.status, 201, await voidRegisterResponse.clone().text());
  const voidRegisterId = (await voidRegisterResponse.json() as { register: { id: string } }).register.id;
  const voidSessionResponse = await target.call(`/api/pos/registers/${voidRegisterId}/open`, {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, openingFloatMinor: 0 })
  });
  assert.equal(voidSessionResponse.status, 201, await voidSessionResponse.clone().text());
  const voidSessionId = (await voidSessionResponse.json() as { registerSession: { id: string } }).registerSession.id;
  const voidSaleBody = saleBody({
    saleId: crypto.randomUUID(),
    registerSessionId: voidSessionId,
    deviceSequence: 30,
    expectedTotalMinor: 363,
    lines: [{ itemId: 'juice-01', quantityMilli: 1_000 }, { itemId: 'bread-01', quantityMilli: 1_000 }],
    payments: [{ method: 'cash', amountMinor: 363, tenderedMinor: 400 }],
    voidedLines: [{
      itemId: 'milk-01', itemName: 'Whole Milk', quantityMilli: 2_000,
      unitPriceMinor: 300, reason: 'Dashboard void total check'
    }]
  });
  const voidSale = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify(voidSaleBody)
  });
  assert.equal(voidSale.status, 201, await voidSale.clone().text());
  const managerCookie = demoSessionCookie('manager');
  const teamleadCookie = demoSessionCookie('teamlead');
  const cashierCookie = demoSessionCookie('cashier');
  const platformCookie = demoSessionCookie('platform');
  const cafeCookie = demoSessionCookie('cafe');
  const cashierForbiddenKeys = [
    'revenueTodayMinor', 'revenueYesterdayMinor', 'averageBasketMinor', 'taxCollectedTodayMinor',
    'refundCountToday', 'refundTotalTodayMinor', 'voidCountToday', 'voidTotalTodayMinor',
    'cashInTodayMinor', 'cashOutTodayMinor', 'lowStockItems', 'lowStockAlerts', 'expiringSoonItems',
    'expiringSoonAlerts', 'pendingReviewCount', 'openRegisters', 'topSellers', 'slowSellers',
    'sellerWindowDays', 'salesByHour', 'cashierPerformance', 'costMinor', 'profitMinor'
  ];
  const managerRequiredKeys = [
    'revenueTodayMinor', 'revenueYesterdayMinor', 'transactionCountToday', 'averageBasketMinor',
    'taxCollectedTodayMinor', 'refundCountToday', 'refundTotalTodayMinor', 'voidCountToday',
    'voidTotalTodayMinor', 'cashInTodayMinor', 'cashOutTodayMinor', 'lowStockItems', 'lowStockAlerts',
    'expiringSoonAlerts', 'sellerWindowDays', 'openRegisters', 'topSellers', 'slowSellers',
    'salesByHour', 'cashierPerformance'
  ];

  // Temporary ledger rows prove that alerts, seven-day sellers and net
  // yesterday figures come from real data rather than today's totals alone.
  const shiftedDate = (days: number) => {
    const value = new Date();
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString();
  };
  const yesterdayAt = shiftedDate(-1);
  const oldSaleAt = shiftedDate(-3);
  const alertExpiry = shiftedDate(3).slice(0, 10);
  const alertItemId = 'dashboard-alert-item';
  await target.query(
    `INSERT INTO inventory_items (tenant_id, id, name, current_stock, data_json, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)`,
    POS_TENANT_ID, alertItemId, 'Dashboard Alert Item',
    JSON.stringify({ minLevel: 5, barcode: 'DASH-ALERT-1', expiryDate: alertExpiry }),
    new Date().toISOString()
  );
  const yesterdaySaleId = crypto.randomUUID();
  await target.query(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, shift_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
        total_minor, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'dashboard-seed-device', 900, ?, ?, 'USD', 1000, 0, 0, 1000, ?)`,
    yesterdaySaleId, POS_TENANT_ID, POS_BRANCH_ID, voidSessionId, 'user-cashier',
    'dashboard-yesterday-sale', 'dashboard-yesterday-hash', yesterdayAt
  );
  await target.query(
    `INSERT INTO pos_refunds
       (id, tenant_id, branch_id, sale_id, register_session_id, requested_by, reason,
        payment_method, amount_minor, tax_minor, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'Dashboard yesterday refund', 'cash', 250, 0, 'posted', ?)`,
    crypto.randomUUID(), POS_TENANT_ID, POS_BRANCH_ID, yesterdaySaleId, voidSessionId,
    'user-cashier', yesterdayAt
  );
  const oldSaleId = crypto.randomUUID();
  await target.query(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, shift_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
        total_minor, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'dashboard-seed-device', 901, ?, ?, 'USD', 999, 0, 0, 999, ?)`,
    oldSaleId, POS_TENANT_ID, POS_BRANCH_ID, voidSessionId, 'user-cashier',
    'dashboard-old-sale', 'dashboard-old-hash', oldSaleAt
  );
  await target.query(
    `INSERT INTO pos_sale_items
       (id, tenant_id, sale_id, item_id, item_name, quantity_milli, unit_price_minor, tax_rate_bps,
        tax_inclusive, line_subtotal_minor, line_tax_minor, line_total_minor)
     VALUES (?, ?, ?, 'bread-01', 'Sourdough Bread', 3000, 100, 0, 0, 999, 0, 999)`,
    crypto.randomUUID(), POS_TENANT_ID, oldSaleId
  );
  // Raw ledger fixtures bypass POST /api/pos/sales, so seed the same bounded
  // dashboard summaries the write path would have maintained.
  await target.query(
    `INSERT INTO pos_sales_day_summary
       (tenant_id, branch_id, day, sale_count, revenue_minor, tax_minor)
     VALUES (?, ?, ?, 1, 1000, 0), (?, ?, ?, 1, 999, 0)`,
    POS_TENANT_ID, POS_BRANCH_ID, yesterdayAt.slice(0, 10),
    POS_TENANT_ID, POS_BRANCH_ID, oldSaleAt.slice(0, 10)
  );
  await target.query(
    `INSERT INTO pos_sales_item_summary
       (tenant_id, branch_id, day, item_id, item_name, quantity_milli, total_minor)
     VALUES (?, ?, ?, 'bread-01', 'Sourdough Bread', 3000, 999)`,
    POS_TENANT_ID, POS_BRANCH_ID, oldSaleAt.slice(0, 10)
  );

  interface DashboardCase {
    label: string;
    cookie?: string;
    token?: string;
    status: number;
    kind?: string;
    forbidden?: string[];
    required?: string[];
  }
  const dashboardCases: DashboardCase[] = [
    { label: 'anonymous', status: 401 },
    { label: 'cashier session', cookie: cashierCookie, status: 200, kind: 'cashier', forbidden: cashierForbiddenKeys },
    { label: 'cashier PIN token', token: tokens.cashier, status: 200, kind: 'cashier', forbidden: cashierForbiddenKeys },
    { label: 'supervisor session', cookie: teamleadCookie, status: 200, kind: 'operational', forbidden: ['cashierPerformance', 'costMinor', 'profitMinor'] },
    { label: 'manager session', cookie: managerCookie, status: 200, kind: 'manager', required: managerRequiredKeys, forbidden: ['costMinor', 'profitMinor'] },
    { label: 'super admin session', cookie: platformCookie, status: 200, kind: 'manager', required: managerRequiredKeys, forbidden: ['costMinor', 'profitMinor'] }
  ];
  for (const testCase of dashboardCases) {
    const response = await callDashboard(target, testCase.cookie, POS_TENANT_ID, POS_BRANCH_ID, testCase.token);
    assert.equal(response.status, testCase.status, `${testCase.label}: ${await response.clone().text()}`);
    if (testCase.status !== 200) continue;
    const body = await response.json() as { dashboard: Record<string, unknown> };
    assert.equal(body.dashboard.kind, testCase.kind, testCase.label);
    const keys = objectKeysDeep(body.dashboard);
    for (const key of testCase.forbidden ?? []) {
      assert.equal(keys.has(key), false, `${testCase.label} leaked ${key}`);
    }
    for (const key of testCase.required ?? []) {
      assert.equal(keys.has(key), true, `${testCase.label} omitted ${key}`);
    }
    if (testCase.kind === 'cashier') {
      assert.equal(body.dashboard.mySaleCount, 1);
      assert.equal(body.dashboard.mySaleTotalMinor, 507);
    }
    if (testCase.kind === 'manager') {
      for (const moneyKey of ['revenueTodayMinor', 'averageBasketMinor', 'refundTotalTodayMinor', 'voidTotalTodayMinor', 'cashInTodayMinor', 'cashOutTodayMinor']) {
        assert.equal(Number.isSafeInteger(body.dashboard[moneyKey]), true, `${moneyKey} must be integer minor units`);
      }
      const dashboard = body.dashboard as Record<string, any>;
      assert.equal(dashboard.voidCountToday, 1);
      assert.equal(dashboard.voidTotalTodayMinor, 600);
      assert.equal(dashboard.cashInTodayMinor, 5_000);
      assert.equal(dashboard.cashOutTodayMinor, 2_000);
      assert.equal(dashboard.transactionCountToday, 2);
      assert.equal(dashboard.revenueTodayMinor, 673, 'today must be net of refunds');
      assert.equal(dashboard.averageBasketMinor, 337, 'average basket must use net revenue');
      assert.equal(dashboard.taxCollectedTodayMinor, 24, 'tax must be net of refunded tax');
      assert.equal(dashboard.revenueYesterdayMinor, 750, 'yesterday must be net of refunds');
      assert.equal(dashboard.sellerWindowDays, 7);
      assert.equal(dashboard.expiringSoonItems, 1);
      assert.ok(dashboard.lowStockItems >= 1);
      const alerts = dashboard.lowStockAlerts as Array<{ itemId: string }>;
      const expiring = dashboard.expiringSoonAlerts as Array<{ itemId: string }>;
      assert.ok(alerts.some(row => row.itemId === alertItemId), 'low-stock list must include the seeded item');
      assert.ok(expiring.some(row => row.itemId === alertItemId), 'expiry list must include the seeded item');
      const sellers = dashboard.topSellers as Array<{ itemId: string; quantityMilli: number }>;
      const bread = sellers.find(row => row.itemId === 'bread-01');
      assert.ok(bread && bread.quantityMilli >= 5_000, 'top sellers must use a seven-day window');
      const cashiers = dashboard.cashierPerformance as Array<{
        cashierId: string; saleCount: number; totalMinor: number;
      }>;
      const ownPerformance = cashiers.find(row => row.cashierId === 'user-cashier');
      assert.ok(ownPerformance);
      assert.equal(ownPerformance.saleCount, 1);
      assert.equal(ownPerformance.totalMinor, 507);
      assert.equal(keys.has('pendingReviewCount'), false, 'fake pending review count must not be returned');
    }
  }

  // A sale in the same open register but outside the cashier's active shift
  // must not leak into the cashier dashboard.
  const outsideShiftSaleId = crypto.randomUUID();
  await target.query(
    `INSERT INTO pos_sales
       (id, tenant_id, branch_id, register_session_id, cashier_id, shift_id, device_id, device_sequence,
        client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
        total_minor, created_at)
     VALUES (?, ?, ?, ?, ?, 'dashboard-closed-shift', 'dashboard-outside-device', 902,
             ?, ?, 'USD', 777, 0, 0, 777, ?)`,
    outsideShiftSaleId, POS_TENANT_ID, POS_BRANCH_ID, voidSessionId, 'user-cashier',
    'dashboard-outside-shift-sale', 'dashboard-outside-shift-hash', new Date().toISOString()
  );
  const shiftScoped = await callDashboard(target, cashierCookie);
  assert.equal(shiftScoped.status, 200, await shiftScoped.clone().text());
  const shiftScopedBody = await shiftScoped.json() as { dashboard: { mySaleCount: number; mySaleTotalMinor: number } };
  assert.equal(shiftScopedBody.dashboard.mySaleCount, 1, 'outside-shift sale must be excluded');
  assert.equal(shiftScopedBody.dashboard.mySaleTotalMinor, 507);
  const managerAfterOutside = await callDashboard(target, managerCookie);
  assert.equal(managerAfterOutside.status, 200, await managerAfterOutside.clone().text());
  const managerAfterOutsideBody = await managerAfterOutside.json() as {
    dashboard: { cashierPerformance: Array<{ cashierId: string; saleCount: number; totalMinor: number }> };
  };
  const currentShiftPerformance = managerAfterOutsideBody.dashboard.cashierPerformance
    .find(row => row.cashierId === 'user-cashier');
  assert.ok(currentShiftPerformance);
  assert.equal(currentShiftPerformance.saleCount, 1, 'cashier performance must ignore closed shifts');
  assert.equal(currentShiftPerformance.totalMinor, 507);

  // An open till without a clocked-in shift must never reveal cashier numbers.
  await target.query(
    'UPDATE time_entries SET clock_out = ? WHERE tenant_id = ? AND id = ?',
    new Date().toISOString(), POS_TENANT_ID, activeShiftId
  );
  const noShift = await callDashboard(target, cashierCookie);
  assert.equal(noShift.status, 200, await noShift.clone().text());
  const noShiftBody = await noShift.json() as { dashboard: { mySaleCount: number; mySaleTotalMinor: number } };
  assert.equal(noShiftBody.dashboard.mySaleCount, 0, 'open register is not an active shift');
  assert.equal(noShiftBody.dashboard.mySaleTotalMinor, 0);
  await target.query(
    'UPDATE time_entries SET clock_out = NULL WHERE tenant_id = ? AND id = ?',
    POS_TENANT_ID, activeShiftId
  );

  // Omitting `date` must use the tenant timezone on the server. The seeded
  // tenant is UTC, so the echoed date is today's UTC calendar date.
  const serverDated = await target.call(
    `/api/pos/dashboard?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { headers: { cookie: managerCookie } }
  );
  assert.equal(serverDated.status, 200, await serverDated.clone().text());
  const serverDatedBody = await serverDated.json() as {
    dashboard: { date: string; timeZone: string };
  };
  assert.equal(serverDatedBody.dashboard.date, new Date().toISOString().slice(0, 10));
  assert.equal(serverDatedBody.dashboard.timeZone, 'UTC');

  const crossDashboardCases = [
    { label: 'manager cross tenant', cookie: managerCookie, tenantId: POS_OTHER_TENANT_ID, branchId: POS_OTHER_TENANT_ID },
    { label: 'manager cross branch', cookie: managerCookie, tenantId: POS_TENANT_ID, branchId: POS_SECOND_BRANCH_ID },
    { label: 'cashier cross branch', cookie: cashierCookie, tenantId: POS_TENANT_ID, branchId: POS_SECOND_BRANCH_ID },
    { label: 'POS token cross tenant', token: tokens.cashier, tenantId: POS_OTHER_TENANT_ID, branchId: POS_OTHER_TENANT_ID },
    { label: 'POS token cross branch', token: tokens.cashier, tenantId: POS_TENANT_ID, branchId: POS_SECOND_BRANCH_ID }
  ];
  for (const testCase of crossDashboardCases) {
    const response = await callDashboard(target, testCase.cookie, testCase.tenantId, testCase.branchId, testCase.token);
    assert.equal(response.status, 403, `${testCase.label}: ${await response.clone().text()}`);
    assert.equal((await response.json() as { error: string }).error, 'pos_branch_forbidden', testCase.label);
  }

  // Cafe tenants keep their existing dashboard; the retail endpoint is not theirs.
  for (const [label, cookie] of [['cafe owner', cafeCookie], ['super admin for cafe', platformCookie]] as const) {
    const response = await callDashboard(target, cookie, POS_OTHER_TENANT_ID, POS_OTHER_TENANT_ID);
    assert.equal(response.status, 403, `${label}: ${await response.clone().text()}`);
    assert.equal((await response.json() as { error: string }).error, 'pos_dashboard_not_supported');
  }

  await target.query(
    `INSERT INTO pos_refunds
       (id, tenant_id, branch_id, sale_id, register_session_id, requested_by, reason,
        payment_method, amount_minor, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'cash', ?, 'review', ?)`,
    crypto.randomUUID(), POS_TENANT_ID, POS_BRANCH_ID, discountSale.saleId as string,
    REGISTER_SESSION_ID, 'user-cashier', 'Needs stock check', 100, new Date().toISOString()
  );
  const pendingResponse = await callDashboard(target, managerCookie);
  assert.equal(pendingResponse.status, 200, await pendingResponse.clone().text());
  const pendingBody = await pendingResponse.json() as { dashboard: { pendingReviewCount?: number } };
  assert.equal(pendingBody.dashboard.pendingReviewCount, 1);

  // --- h. PIN lockout after repeated failures -----------------------------
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    const failed = await target.call('/api/pos/pin-session', {
      method: 'POST',
      body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin: '000000' })
    });
    assert.equal(failed.status, 401, `attempt ${attempt}`);
  }
  const lockedOut = await target.call('/api/pos/pin-session', {
    method: 'POST',
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, pin: '000000' })
  });
  assert.equal(lockedOut.status, 429);
  assert.equal((await lockedOut.json() as { error: string }).error, 'rate_limited');

  // --- Z report reconciles sales, refunds, tax and the cash movements -----
  const countedCashMinor = 13_000;
  const closed = await target.call(`/api/pos/register-sessions/${REGISTER_SESSION_ID}/close`, {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, countedCashMinor, blindCount: false
    })
  });
  assert.equal(closed.status, 200, await closed.clone().text());
  const zReport = (await closed.json() as { zReport: Record<string, number | null> }).zReport;
  assert.equal(zReport.saleCount, 1);
  assert.equal(zReport.salesTotalMinor, 507);
  assert.equal(zReport.refundCount, 1);
  assert.equal(zReport.refundTotalMinor, 197);
  assert.equal(zReport.refundTaxMinor, 9);
  assert.equal(zReport.netSalesMinor, 310);
  assert.equal(zReport.openingFloatMinor, 10_000);
  assert.equal(zReport.cashSalesMinor, 0);
  assert.equal(zReport.cashRefundsMinor, 197);
  assert.equal(zReport.payInTotalMinor, 5_000);
  assert.equal(zReport.payOutTotalMinor, 2_000);
  assert.equal(zReport.expectedCashMinor, 12_803);
  assert.equal(zReport.countedCashMinor, countedCashMinor);
  assert.equal(zReport.overShortMinor, 197);

  const closedAgain = await target.call(`/api/pos/register-sessions/${REGISTER_SESSION_ID}/close`, {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, countedCashMinor, blindCount: false
    })
  });
  assert.equal(closedAgain.status, 409);
  assert.equal((await closedAgain.json() as { error: string }).error, 'pos_register_session_not_open');

  const closedSessionRow = await target.query<{ countedCashMinor: number; blindCount: number }>(
    'SELECT counted_cash_minor AS countedCashMinor, blind_count AS blindCount FROM pos_register_sessions WHERE id = ?',
    REGISTER_SESSION_ID
  );
  assert.equal(closedSessionRow[0].countedCashMinor, countedCashMinor);
  assert.equal(closedSessionRow[0].blindCount, 0);

  // Register close facts remain on the session row; the audit event is logged
  // to Workers Logs rather than written to D1.
  const closeAudit = await target.query<{ count: number }>(
    `SELECT COUNT(*) AS count FROM pos_audit_log
     WHERE tenant_id = ? AND action = 'register.closed'`,
    POS_TENANT_ID
  );
  assert.equal(closeAudit[0].count, 0);

  // --- supermarket sales history: search, scope, export and reprint --------
  // A separate drawer keeps the Z-report assertions above describing one till.
  const historyRegisterResponse = await target.call('/api/pos/registers', {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, name: 'Sales History Register' })
  });
  assert.equal(historyRegisterResponse.status, 201, await historyRegisterResponse.clone().text());
  const historyRegisterId = (await historyRegisterResponse.json() as { register: { id: string } }).register.id;
  const historySessionResponse = await target.call(`/api/pos/registers/${historyRegisterId}/open`, {
    method: 'POST', token: tokens.manager,
    body: JSON.stringify({ tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, openingFloatMinor: 0 })
  });
  assert.equal(historySessionResponse.status, 201, await historySessionResponse.clone().text());
  const historySessionId = (await historySessionResponse.json() as { registerSession: { id: string } }).registerSession.id;

  const historySaleA = saleBody({
    registerSessionId: historySessionId,
    deviceId: 'history-device-a',
    deviceSequence: 300,
    customer: 'Cashier A Customer'
  });
  const historySaleB = saleBody({
    registerSessionId: historySessionId,
    deviceId: 'history-device-b',
    deviceSequence: 301,
    customer: 'Cashier B Customer'
  });
  const postedA = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashier, body: JSON.stringify(historySaleA)
  });
  assert.equal(postedA.status, 201, await postedA.clone().text());
  const postedB = await target.call('/api/pos/sales', {
    method: 'POST', token: tokens.cashierB, body: JSON.stringify(historySaleB)
  });
  assert.equal(postedB.status, 201, await postedB.clone().text());

  const storedSale = (await target.query<{ customer: string }>(
    'SELECT customer FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?',
    POS_TENANT_ID, historySaleB.saleId
  ))[0];
  assert.equal(storedSale?.customer, 'Cashier B Customer');
  const storedBarcode = (await target.query<{ barcode: string }>(
    'SELECT barcode FROM pos_sale_items_read WHERE tenant_id = ? AND sale_id = ? AND barcode IS NOT NULL LIMIT 1',
    POS_TENANT_ID, historySaleB.saleId
  ))[0];
  assert.ok(storedBarcode?.barcode, 'barcode must be stored on the sold line');

  interface HistoryListBody {
    history: {
      rows: Array<{
        receiptNo: string; customer: string | null; cashierId: string;
        registerId: string; totalMinor: number;
      }>;
      total: number; pages: number; page: number; pageSize: number;
    };
  }

  const managerHistory = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history', { pageSize: 100 }), { token: tokens.manager }
  );
  assert.equal(managerHistory.status, 200, await managerHistory.clone().text());
  const managerBody = await managerHistory.json() as HistoryListBody;
  assert.ok(managerBody.history.rows.some(row => row.receiptNo === historySaleA.saleId));
  assert.ok(managerBody.history.rows.some(row => row.receiptNo === historySaleB.saleId));
  assert.ok(managerBody.history.total >= 2);

  const cashierAHistory = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history', { pageSize: 100 }), { token: tokens.cashier }
  );
  assert.equal(cashierAHistory.status, 200, await cashierAHistory.clone().text());
  const cashierABody = await cashierAHistory.json() as HistoryListBody;
  assert.ok(cashierABody.history.rows.some(row => row.receiptNo === historySaleA.saleId));
  assert.equal(cashierABody.history.rows.some(row => row.receiptNo === historySaleB.saleId), false);
  assert.ok(cashierABody.history.rows.every(row => row.cashierId === 'user-cashier'));

  const cashierBBoby = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history', { pageSize: 100 }), { token: tokens.cashierB }
  );
  assert.equal(cashierBBoby.status, 200, await cashierBBoby.clone().text());
  const cashierBBody = await cashierBBoby.json() as HistoryListBody;
  assert.ok(cashierBBody.history.rows.some(row => row.receiptNo === historySaleB.saleId));
  assert.equal(cashierBBody.history.rows.some(row => row.receiptNo === historySaleA.saleId), false);

  const otherCashierDenied = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history', { cashierId: 'user-cashier-b' }),
    { token: tokens.cashier }
  );
  assert.equal(otherCashierDenied.status, 403);
  assert.equal((await otherCashierDenied.json() as { error: string }).error, 'pos_sales_history_forbidden');

  const deniedDetail = await callHistory(
    target,
    salesHistoryPath('/api/pos/sales/history/detail', { saleId: historySaleB.saleId }),
    { token: tokens.cashier }
  );
  assert.equal(deniedDetail.status, 404);
  assert.equal((await deniedDetail.json() as { error: string }).error, 'pos_sale_not_found');

  // The older direct receipt endpoint must enforce the same cashier boundary.
  const directSalePath = (saleId: string) =>
    `/api/pos/sales/${encodeURIComponent(saleId)}?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}&registerSessionId=${historySessionId}`;
  const directOwn = await target.call(directSalePath(historySaleA.saleId as string), { token: tokens.cashier });
  assert.equal(directOwn.status, 200, await directOwn.clone().text());
  const directOther = await target.call(directSalePath(historySaleB.saleId as string), { token: tokens.cashier });
  assert.equal(directOther.status, 404);
  assert.equal((await directOther.json() as { error: string }).error, 'pos_sale_not_found');
  const directManager = await target.call(directSalePath(historySaleB.saleId as string), { token: tokens.manager });
  assert.equal(directManager.status, 200, await directManager.clone().text());

  // A manager override must not turn the refund endpoint into a receipt lookup
  // for another cashier's sale.
  const crossRefundReason = 'Cross cashier refund scope check';
  const crossOverride = await target.call('/api/pos/manager-override', {
    method: 'POST', token: tokens.cashier,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, registerSessionId: historySessionId,
      pin: POS_MANAGER_PIN, permission: 'pos.refund', reason: crossRefundReason
    })
  });
  assert.equal(crossOverride.status, 201, await crossOverride.clone().text());
  const crossOverrideToken = (await crossOverride.json() as { overrideToken: string }).overrideToken;
  const otherSaleItem = (await target.query<{ id: string }>(
    `SELECT si.id FROM pos_sale_items_read si
       JOIN pos_sales s ON s.tenant_id = si.tenant_id AND s.id = si.sale_id
      WHERE si.tenant_id = ? AND s.client_sale_id = ? ORDER BY si.sort_key LIMIT 1`,
    POS_TENANT_ID, historySaleB.saleId
  ))[0];
  assert.ok(otherSaleItem?.id);
  const crossRefund = await target.call('/api/pos/refunds', {
    method: 'POST', token: tokens.cashier, overrideToken: crossOverrideToken,
    body: JSON.stringify({
      tenantId: POS_TENANT_ID, branchId: POS_BRANCH_ID, registerSessionId: historySessionId,
      saleId: historySaleB.saleId, reason: crossRefundReason, paymentMethod: 'cash',
      lines: [{ saleItemId: otherSaleItem.id, quantityMilli: 1_000, restock: true }]
    })
  });
  assert.equal(crossRefund.status, 404);
  assert.equal((await crossRefund.json() as { error: string }).error, 'pos_sale_not_found');

  const searchCases = [
    { label: 'receipt', value: historySaleA.saleId as string, expected: historySaleA.saleId as string },
    { label: 'customer', value: 'Cashier B Customer', expected: historySaleB.saleId as string },
    { label: 'barcode', value: storedBarcode.barcode, expected: historySaleB.saleId as string }
  ];
  for (const searchCase of searchCases) {
    const response = await callHistory(
      target, salesHistoryPath('/api/pos/sales/history', { search: searchCase.value }), { token: tokens.manager }
    );
    assert.equal(response.status, 200, `${searchCase.label}: ${await response.clone().text()}`);
    const body = await response.json() as HistoryListBody;
    assert.ok(
      body.history.rows.some(row => row.receiptNo === searchCase.expected),
      `${searchCase.label} search missed ${searchCase.expected}`
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  const filterCases = [
    ['date', { from: today, to: today }, historySaleA.saleId as string],
    ['cashier', { cashierId: 'user-cashier' }, historySaleA.saleId as string],
    ['register', { registerId: historyRegisterId }, historySaleB.saleId as string],
    ['payment method', { paymentMethod: 'cash' }, historySaleB.saleId as string],
    ['refunded', { refunded: true }, discountSale.saleId as string],
    ['voided', { voided: true }, voidSaleBody.saleId as string]
  ] as const;
  for (const [label, params, expected] of filterCases) {
    const response = await callHistory(
      target, salesHistoryPath('/api/pos/sales/history', { ...params, pageSize: 100 }), { token: tokens.manager }
    );
    assert.equal(response.status, 200, `${label}: ${await response.clone().text()}`);
    const body = await response.json() as HistoryListBody;
    assert.ok(
      body.history.rows.some(row => row.receiptNo === expected),
      `${label} filter missed ${expected}`
    );
  }

  const paged = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history', { pageSize: 1, page: 2 }), { token: tokens.manager }
  );
  assert.equal(paged.status, 200);
  const pagedBody = await paged.json() as HistoryListBody;
  assert.equal(pagedBody.history.rows.length, 1);
  assert.ok(pagedBody.history.pages >= 2);
  assert.equal(pagedBody.history.page, 2);

  const options = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/options'), { token: tokens.manager }
  );
  assert.equal(options.status, 200, await options.clone().text());
  const optionsBody = await options.json() as {
    options: { registers: Array<{ id: string }>; cashiers: Array<{ id: string }> };
  };
  assert.ok(optionsBody.options.registers.some(entry => entry.id === historyRegisterId));
  assert.ok(optionsBody.options.cashiers.some(entry => entry.id === 'user-cashier-b'));

  const cashierOptions = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/options'), { cookie: cashierCookie }
  );
  assert.equal(cashierOptions.status, 200);
  const cashierOptionsBody = await cashierOptions.json() as typeof optionsBody;
  assert.deepEqual(cashierOptionsBody.options.cashiers.map(entry => entry.id), ['user-cashier']);

  const detailBefore = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/detail', { saleId: historySaleA.saleId }),
    { token: tokens.manager }
  );
  assert.equal(detailBefore.status, 200, await detailBefore.clone().text());
  const detailBeforeBody = await detailBefore.json() as { sale: { reprintCount: number; receipt: { lines: unknown[] } } };
  assert.equal(detailBeforeBody.sale.reprintCount, 0);
  assert.equal(detailBeforeBody.sale.receipt.lines.length, 3);

  const reprint = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/reprint'),
    { method: 'POST', token: tokens.manager, body: JSON.stringify({ saleId: historySaleA.saleId }) }
  );
  assert.equal(reprint.status, 200, await reprint.clone().text());
  const reprintBody = await reprint.json() as { sale: { reprintCount: number } };
  assert.equal(reprintBody.sale.reprintCount, 1);
  const reprintAudit = await target.query<{ count: number }>(
    `SELECT COUNT(*) AS count FROM pos_audit_log
      WHERE tenant_id = ? AND action = 'sale.reprint' AND entity_id = ?`,
    POS_TENANT_ID, (await target.query<{ id: string }>(
      'SELECT id FROM pos_sales WHERE tenant_id = ? AND client_sale_id = ?',
      POS_TENANT_ID, historySaleA.saleId
    ))[0].id
  );
  assert.equal(reprintAudit[0].count, 0, 'reprint audit events are logged, not written to D1');

  const exportDenied = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/export'), { token: tokens.cashier }
  );
  assert.equal(exportDenied.status, 403);
  assert.equal((await exportDenied.json() as { error: string }).error, 'pos_sales_history_export_forbidden');

  const exportAllowed = await callHistory(
    target, salesHistoryPath('/api/pos/sales/history/export', { pageSize: 100 }), { token: tokens.manager }
  );
  assert.equal(exportAllowed.status, 200, await exportAllowed.clone().text());
  const exportBody = await exportAllowed.json() as {
    export: { rows: Array<{ receiptNo: string }>; total: number; generatedAt: string };
  };
  assert.ok(exportBody.export.rows.some(row => row.receiptNo === historySaleB.saleId));
  assert.ok(exportBody.export.generatedAt);

  const historyScopeCases = [
    { label: 'cashier POS token cross tenant', path: salesHistoryPath(
      '/api/pos/sales/history', {}, POS_OTHER_TENANT_ID, POS_OTHER_TENANT_ID
    ), token: tokens.cashier },
    { label: 'cashier POS token cross branch', path: salesHistoryPath(
      '/api/pos/sales/history', {}, POS_TENANT_ID, POS_SECOND_BRANCH_ID
    ), token: tokens.cashier },
    { label: 'manager cookie cross tenant', path: salesHistoryPath(
      '/api/pos/sales/history', {}, POS_OTHER_TENANT_ID, POS_OTHER_TENANT_ID
    ), cookie: managerCookie },
    { label: 'manager cookie cross branch', path: salesHistoryPath(
      '/api/pos/sales/history', {}, POS_TENANT_ID, POS_SECOND_BRANCH_ID
    ), cookie: managerCookie }
  ];
  for (const testCase of historyScopeCases) {
    const response = await callHistory(target, testCase.path, testCase);
    assert.equal(response.status, 403, `${testCase.label}: ${await response.clone().text()}`);
    assert.equal((await response.json() as { error: string }).error, 'pos_branch_forbidden');
  }

  for (const [label, cookie] of [['cafe owner', cafeCookie], ['super admin for cafe', platformCookie]] as const) {
    const response = await callHistory(
      target, salesHistoryPath('/api/pos/sales/history', {}, POS_OTHER_TENANT_ID, POS_OTHER_TENANT_ID),
      { cookie }
    );
    assert.equal(response.status, 403, `${label}: ${await response.clone().text()}`);
    assert.equal((await response.json() as { error: string }).error, 'pos_sales_history_not_supported');
  }
}
