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
  POS_BRANCH_ID,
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
    manager: await signIn(target, POS_MANAGER_PIN),
    owner: await signIn(target, POS_OWNER_PIN)
  };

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
    "SELECT id FROM pos_sale_items WHERE sale_id = ? AND item_id = 'juice-01'",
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
    receiptFooter: 'Thanks from the smoke test',
    taxNumber: 'VAT-123456'
  };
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
  assert.equal(savedBody.taxNumber, 'VAT-123456');
  assert.equal(savedBody.taxOnDiscountedBase, false);
  assert.equal(savedBody.allowNegativeStock, true);

  const readBackSettings = await target.call(
    `/api/pos/settings?tenantId=${POS_TENANT_ID}&branchId=${POS_BRANCH_ID}`,
    { token: tokens.cashier }
  );
  const readBackBody = await readBackSettings.json() as {
    settings: {
      receiptPaper: string; receiptFooter: string; taxNumber: string; allowNegativeStock: boolean;
      lastChange: { by: string; at: string } | null;
    };
  };
  assert.equal(readBackBody.settings.receiptPaper, '58mm');
  assert.equal(readBackBody.settings.receiptFooter, 'Thanks from the smoke test');
  assert.equal(readBackBody.settings.taxNumber, 'VAT-123456');
  assert.equal(readBackBody.settings.allowNegativeStock, true);
  // The receipt reads these three fields, so a cashier must be able to read them.
  assert.equal(readBackBody.settings.lastChange?.by, 'Demo Owner');
  assert.ok(readBackSettings.headers.get('content-type')?.includes('application/json'));

  const settingsAudit = await target.query<{ beforeJson: string; afterJson: string }>(
    `SELECT before_json AS beforeJson, after_json AS afterJson
     FROM pos_audit_log WHERE tenant_id = ? AND action = 'settings.updated' LIMIT 1`,
    POS_TENANT_ID
  );
  assert.equal(JSON.parse(settingsAudit[0].beforeJson).receiptPaper, '80mm');
  assert.equal(JSON.parse(settingsAudit[0].afterJson).receiptPaper, '58mm');
  assert.equal(JSON.parse(settingsAudit[0].beforeJson).maxDiscountBps, 1_000);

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

  const closeAudit = await target.query<{ afterJson: string }>(
    `SELECT after_json AS afterJson FROM pos_audit_log
     WHERE tenant_id = ? AND action = 'register.closed' LIMIT 1`,
    POS_TENANT_ID
  );
  const closeAuditBody = JSON.parse(closeAudit[0].afterJson) as Record<string, number>;
  assert.equal(closeAuditBody.expectedCashMinor, 12_803);
  assert.equal(closeAuditBody.overShortMinor, 197);
  assert.equal(closeAuditBody.payInTotalMinor, 5_000);
  assert.equal(closeAuditBody.payOutTotalMinor, 2_000);
}
