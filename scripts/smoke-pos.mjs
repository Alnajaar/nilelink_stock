#!/usr/bin/env node
/**
 * Post-deploy smoke test for the POS (run against stock.nilelink.app).
 *
 *   POS_TENANT_ID=... POS_BRANCH_ID=... POS_PIN=...... node scripts/smoke-pos.mjs
 *
 * Optional: POS_BASE_URL (default https://stock.nilelink.app), POS_MANAGER_PIN,
 * POS_REGISTER_NAME. It logs in with a PIN, opens a register if needed, sells
 * one catalog item for cash, refunds it, then closes the register.
 * Exits non-zero on the first failed step.
 */
const base = (process.env.POS_BASE_URL || 'https://stock.nilelink.app').replace(/\/$/, '');
const tenantId = process.env.POS_TENANT_ID;
const branchId = process.env.POS_BRANCH_ID;
const pin = process.env.POS_PIN;
const managerPin = process.env.POS_MANAGER_PIN;

if (!tenantId || !branchId || !pin) {
  console.error('Set POS_TENANT_ID, POS_BRANCH_ID and POS_PIN.');
  process.exit(2);
}

const origin = new URL(base).origin;
let token = '';
let registerSessionId = '';

async function call(path, { method = 'GET', body, override } = {}) {
  const headers = { origin, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (override) headers['x-pos-manager-override'] = override;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: response.status, data };
}

function step(name, result, ok = [200, 201]) {
  if (!ok.includes(result.status)) {
    console.error(`FAIL ${name}: ${result.status} ${JSON.stringify(result.data)}`);
    process.exit(1);
  }
  console.log(`ok   ${name} (${result.status})`);
  return result.data;
}

const session = step('login with PIN', await call('/api/pos/pin-session', {
  method: 'POST', body: { tenantId, branchId, pin }
}));
token = session.token;

const registers = step('list registers', await call(
  `/api/pos/registers?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(branchId)}`
));
const open = (registers.registers || []).find(entry => entry.open && entry.registerSessionId);
if (open) {
  registerSessionId = open.registerSessionId;
  console.log(`ok   using open register ${open.name}`);
} else {
  const created = step('create register', await call('/api/pos/registers', {
    method: 'POST', body: { tenantId, branchId, name: process.env.POS_REGISTER_NAME || 'Smoke Register' }
  }));
  const opened = step('open register', await call(`/api/pos/registers/${created.register.id}/open`, {
    method: 'POST', body: { tenantId, branchId, openingFloatMinor: 0 }
  }));
  registerSessionId = opened.registerSession.id;
}

const catalog = step('load catalog', await call(
  `/api/pos/catalog?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(branchId)}&registerSessionId=${encodeURIComponent(registerSessionId)}`
));
const item = (catalog.items || []).find(entry => entry.sellPriceMinor != null);
if (!item) {
  console.error('FAIL no priced catalog item to sell');
  process.exit(1);
}

const quantityMilli = 1000;
// Mirrors shared/posMath.calculateSaleLineTotals with half-up rounding.
const rate = item.taxRateBps || 0;
const amount = Math.round((item.sellPriceMinor * quantityMilli) / 1000);
const taxMinor = item.taxInclusive
  ? Math.round((amount * rate) / (10000 + rate))
  : Math.round((amount * rate) / 10000);
const totalMinor = item.taxInclusive ? amount : amount + taxMinor;
const saleId = crypto.randomUUID();
const sale = step('post sale', await call('/api/pos/sales', {
  method: 'POST',
  body: {
    tenantId, branchId, registerSessionId, saleId,
    deviceId: `smoke-${crypto.randomUUID()}`,
    deviceSequence: 1,
    expectedTotalMinor: totalMinor,
    lines: [{ itemId: item.id, quantityMilli }],
    payments: [{ method: 'cash', amountMinor: totalMinor, tenderedMinor: totalMinor }]
  }
}));

const detail = step('read sale', await call(
  `/api/pos/sales/${saleId}?tenantId=${encodeURIComponent(tenantId)}&branchId=${encodeURIComponent(branchId)}&registerSessionId=${encodeURIComponent(registerSessionId)}`
));
const saleItem = detail.sale.lines[0];

const refundBody = {
  tenantId, branchId, registerSessionId, saleId,
  reason: 'Post-deploy smoke refund',
  paymentMethod: 'cash',
  lines: [{ saleItemId: saleItem.id, quantityMilli, restock: true }]
};
let refund = await call('/api/pos/refunds', { method: 'POST', body: refundBody });
if (refund.status === 403 && managerPin) {
  const override = step('manager override for refund', await call('/api/pos/manager-override', {
    method: 'POST',
    body: {
      tenantId, branchId, registerSessionId, pin: managerPin,
      permission: 'pos.refund', reason: refundBody.reason
    }
  }));
  refund = await call('/api/pos/refunds', {
    method: 'POST', body: refundBody, override: override.overrideToken
  });
}
step('refund', refund);

step('close register', await call(`/api/pos/register-sessions/${registerSessionId}/close`, {
  method: 'POST', body: { tenantId, branchId, countedCashMinor: 0, blindCount: true }
}));

console.log('\nPOS smoke test passed against', base);
