/**
 * Supermarket-only inventory scale APIs.
 *
 * These routes extend the shared inventory screens without changing cafe or
 * restaurant behaviour. Every handler first checks the tenant business type and
 * the caller's tenant/permission scope before touching the derived catalog
 * tables added by 0029_inventory_scale.sql.
 */

import {
  AuthEnv,
  AuthenticatedUser,
  D1Database,
  HttpError,
  id,
  json,
  readJson,
  requireDatabase,
  requireSameOrigin,
  requireSession
} from './security';
import { assertWritable, loadTenantAccess, requireTenantAccess } from './entitlements';
import { can } from '../../../shared/permissions';
import { isSafeItemImageUrl } from '../../../shared/itemImage';
import { normalizeProductCode, normalizeProductSearchText } from '../../../shared/productSearchText';

interface ScaleEnv extends AuthEnv {}

const BASE_PATH = '/api/inventory/catalog';
const CATEGORY_PATH = '/api/inventory/categories';
const ALL_TENANT_ROLES = ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'] as const;

function boundedText(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return value.trim();
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return boundedText(value, field, 1, max);
}

function boundedNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return value;
}

function minorAmount(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1_000_000_000) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return Number(value);
}

function dateOnly(value: unknown, field: string): string {
  const text = boundedText(value, field, 10, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00.000Z`))) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return text;
}

function intParam(url: URL, key: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new HttpError(400, 'invalid_field', { field: key });
  const value = Number(raw);
  if (value < min || value > max) throw new HttpError(400, 'invalid_field', { field: key });
  return value;
}

async function scaleTenant(db: D1Database, tenantId: string): Promise<void> {
  if (!tenantId) throw new HttpError(400, 'invalid_field', { field: 'tenantId' });
  const row = await db.prepare(
    'SELECT business_type AS businessType FROM tenants WHERE id = ?'
  ).bind(tenantId).first<{ businessType: string | null }>();
  if (!row) throw new HttpError(404, 'tenant_not_found');
  if (row.businessType !== 'supermarket') throw new HttpError(404, 'inventory_scale_not_supported');
}

async function assertWritableTenant(db: D1Database, tenantId: string): Promise<void> {
  assertWritable(await loadTenantAccess(db, tenantId));
}

async function handleCategories(
  request: Request,
  env: ScaleEnv,
  url: URL,
  user: AuthenticatedUser,
  db: D1Database
): Promise<Response> {
  const path = url.pathname;
  const categoryId = path === CATEGORY_PATH ? null : path.slice(CATEGORY_PATH.length + 1);
  const body = request.method === 'GET' || request.method === 'DELETE'
    ? null
    : await readJson<Record<string, unknown>>(request, 450_000);
  const tenantId = url.searchParams.get('tenantId') ||
    (typeof body?.tenantId === 'string' ? body.tenantId : '');

  if (request.method === 'GET' && categoryId === null) {
    await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
    await scaleTenant(db, tenantId);
    if (!can(user.role, 'stock.view')) throw new HttpError(403, 'action_not_allowed');
    const { results } = await db.prepare(
      `SELECT id, name, name_ar AS nameAr, color, image_url AS imageUrl,
              sort_order AS sortOrder, created_at AS createdAt, updated_at AS updatedAt
       FROM inventory_categories WHERE tenant_id = ? ORDER BY sort_order ASC, name COLLATE NOCASE ASC`
    ).bind(tenantId).all<Record<string, unknown>>();
    const { results: usedCategories } = await db.prepare(
      `SELECT DISTINCT category FROM inventory_catalog_search
       WHERE tenant_id = ? AND category IS NOT NULL AND trim(category) <> ''
       ORDER BY category COLLATE NOCASE`
    ).bind(tenantId).all<{ category: string }>();
    const knownNames = new Set(results.map(row => String(row.name).toLocaleLowerCase()));
    const inferred = usedCategories
      .filter(row => !knownNames.has(row.category.toLocaleLowerCase()))
      .map(row => ({
        id: `legacy-${id()}`,
        name: row.category,
        color: '#475569',
        sortOrder: 10_000,
        legacy: true
      }));
    return json({ success: true, categories: [
      ...results.map(row => ({
        ...row,
        ...(row.nameAr === null ? { nameAr: undefined } : {}),
        ...(row.imageUrl === null ? { imageUrl: undefined } : {})
      })),
      ...inferred
    ] });
  }

  if ((request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') && body) {
    await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES]);
    await scaleTenant(db, tenantId);
    if (!can(user.role, 'stock.catalog')) throw new HttpError(403, 'action_not_allowed');
    await assertWritableTenant(db, tenantId);

    const requestedId = categoryId ?? (typeof body.id === 'string' ? body.id : id());
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(requestedId)) {
      throw new HttpError(400, 'invalid_field', { field: 'id' });
    }
    const name = boundedText(body.name, 'name', 1, 80);
    const previousName = body.previousName === undefined || body.previousName === null || body.previousName === ''
      ? null
      : boundedText(body.previousName, 'previousName', 1, 80);
    const nameAr = body.nameAr === undefined || body.nameAr === null || body.nameAr === ''
      ? null
      : boundedText(body.nameAr, 'nameAr', 1, 80);
    const color = body.color === undefined ? '#334155' : boundedText(body.color, 'color', 7, 7);
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new HttpError(400, 'invalid_field', { field: 'color' });
    const imageUrl = body.imageUrl === undefined || body.imageUrl === null || body.imageUrl === ''
      ? null
      : body.imageUrl;
    if (imageUrl !== null && !isSafeItemImageUrl(imageUrl)) {
      throw new HttpError(400, 'invalid_field', { field: 'imageUrl' });
    }
    const sortOrder = body.sortOrder === undefined ? 0 : body.sortOrder;
    if (!Number.isInteger(sortOrder) || Number(sortOrder) < 0 || Number(sortOrder) > 10_000) {
      throw new HttpError(400, 'invalid_field', { field: 'sortOrder' });
    }
    const existing = await db.prepare(
      'SELECT id FROM inventory_categories WHERE tenant_id = ? AND name = ? COLLATE NOCASE'
    ).bind(tenantId, name).first<{ id: string }>();
    if (existing && existing.id !== requestedId) throw new HttpError(409, 'category_name_taken');

    const now = new Date().toISOString();
    const statements = [db.prepare(
      `INSERT INTO inventory_categories
         (tenant_id, id, name, name_ar, color, image_url, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, id) DO UPDATE SET
         name = excluded.name, name_ar = excluded.name_ar, color = excluded.color,
         image_url = excluded.image_url, sort_order = excluded.sort_order, updated_at = excluded.updated_at`
    ).bind(tenantId, requestedId, name, nameAr, color.toUpperCase(), imageUrl, sortOrder, now, now)];
    if (previousName && previousName.toLocaleLowerCase() !== name.toLocaleLowerCase()) {
      statements.push(
        db.prepare(
          `UPDATE inventory_items
           SET data_json = json_set(data_json, '$.category', ?), updated_at = ?
           WHERE tenant_id = ? AND json_extract(data_json, '$.category') = ? COLLATE NOCASE`
        ).bind(name, now, tenantId, previousName),
        db.prepare(
          `UPDATE inventory_catalog_search SET category = ?, updated_at = ?
           WHERE tenant_id = ? AND category = ? COLLATE NOCASE`
        ).bind(name, now, tenantId, previousName)
      );
    }
    await db.batch(statements);
    await audit(db, user, tenantId, 'inventory.category_saved', { id: requestedId, name });
    return json({ success: true, category: {
      id: requestedId, name, ...(nameAr ? { nameAr } : {}), color: color.toUpperCase(),
      ...(typeof imageUrl === 'string' ? { imageUrl } : {}), sortOrder, createdAt: now, updatedAt: now
    } });
  }

  if (request.method === 'DELETE' && categoryId) {
    await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES]);
    await scaleTenant(db, tenantId);
    if (!can(user.role, 'stock.catalog')) throw new HttpError(403, 'action_not_allowed');
    await assertWritableTenant(db, tenantId);
    const existing = await db.prepare(
      'SELECT id FROM inventory_categories WHERE tenant_id = ? AND id = ?'
    ).bind(tenantId, categoryId).first<{ id: string }>();
    if (!existing) throw new HttpError(404, 'category_not_found');
    await db.prepare('DELETE FROM inventory_categories WHERE tenant_id = ? AND id = ?')
      .bind(tenantId, categoryId).run();
    await audit(db, user, tenantId, 'inventory.category_deleted', { id: categoryId });
    return json({ success: true, deleted: true });
  }

  throw new HttpError(405, 'method_not_allowed');
}

function audit(db: D1Database, user: AuthenticatedUser, tenantId: string, action: string, details: unknown): Promise<unknown> {
  return db.prepare(
    `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, 'inventory', ?, ?, ?)`
  ).bind(id(), tenantId, user.id, action, tenantId, JSON.stringify(details ?? {}), new Date().toISOString()).run();
}

function parseItem(
  dataJson: string,
  user: AuthenticatedUser,
  idValue?: string,
  nameValue?: string
): Record<string, unknown> {
  let item: Record<string, unknown>;
  try {
    item = JSON.parse(dataJson) as Record<string, unknown>;
  } catch {
    throw new HttpError(500, 'invalid_catalog_row');
  }
  if (idValue && item.id === undefined) item.id = idValue;
  if (nameValue && !item.name) item.name = nameValue;
  if (!can(user.role, 'pos.cost.view')) {
    delete item.unitCost;
    delete item.costMinor;
  }
  return item;
}

const CATALOG_SELECT = `SELECT c.product_id AS id, c.name, c.sku, c.category, c.brand,
  c.supplier_id AS supplierId, c.archived, c.updated_at AS updatedAt,
  c.search_text AS searchText, i.data_json AS dataJson
  FROM inventory_catalog_search c
  JOIN inventory_items i ON i.tenant_id = c.tenant_id AND i.id = c.product_id`;

function catalogWhere(tenantId: string, url: URL): { sql: string; binds: string[] } {
  const clauses: string[] = ['c.tenant_id = ?'];
  const binds: string[] = [tenantId];
  const normalized = normalizeProductSearchText(url.searchParams.get('q') || '');
  const tokens = normalized.split(' ').filter(Boolean).slice(0, 6);
  if (tokens.length > 0) {
    for (const token of tokens) {
      clauses.push('c.search_text LIKE ?');
      binds.push(`%${token}%`);
    }
  }
  const category = (url.searchParams.get('category') || '').trim();
  if (category) {
    clauses.push('c.category = ? COLLATE NOCASE');
    binds.push(category.slice(0, 80));
  }
  const brand = (url.searchParams.get('brand') || '').trim();
  if (brand) {
    clauses.push('c.brand = ? COLLATE NOCASE');
    binds.push(brand.slice(0, 120));
  }
  const supplierId = (url.searchParams.get('supplierId') || '').trim();
  if (supplierId) {
    clauses.push('c.supplier_id = ?');
    binds.push(supplierId.slice(0, 100));
  }
  const archived = url.searchParams.get('archived');
  if (archived === 'active' || archived === 'archived') {
    clauses.push('c.archived = ?');
    binds.push(archived === 'archived' ? '1' : '0');
  }
  return { sql: clauses.join(' AND '), binds };
}

function catalogOrder(value: string | null): string {
  switch (value) {
    case 'updated':
      return 'c.updated_at DESC, c.name COLLATE NOCASE ASC';
    case 'stock':
      return "CAST(json_extract(i.data_json, '$.currentStock') AS REAL) DESC, c.name COLLATE NOCASE ASC";
    case 'sku':
      return 'c.sku COLLATE NOCASE ASC, c.name COLLATE NOCASE ASC';
    case 'name':
    default:
      return 'c.name COLLATE NOCASE ASC';
  }
}

async function searchCatalog(
  request: Request,
  env: ScaleEnv,
  url: URL,
  user: AuthenticatedUser,
  db: D1Database
): Promise<Response> {
  const tenantId = url.searchParams.get('tenantId') || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
  await scaleTenant(db, tenantId);
  const page = intParam(url, 'page', 1, 1, 100_000);
  const pageSize = intParam(url, 'pageSize', 100, 1, 200);
  const { sql: where, binds } = catalogWhere(tenantId, url);
  const started = performance.now();
  const countRow = await db.prepare(
    `SELECT COUNT(*) AS count FROM inventory_catalog_search c WHERE ${where}`
  ).bind(...binds).first<{ count: number }>();
  const total = Number(countRow?.count || 0);
  const { results } = await db.prepare(
    `${CATALOG_SELECT} WHERE ${where}
     ORDER BY ${catalogOrder(url.searchParams.get('sort'))}
     LIMIT ? OFFSET ?`
  ).bind(...binds, pageSize, (page - 1) * pageSize).all<Record<string, unknown>>();
  const items = results.map(row => parseItem(String(row.dataJson), user, String(row.id), String(row.name)));
  return json({
    success: true,
    items,
    total,
    page,
    pageSize,
    queryMs: Number((performance.now() - started).toFixed(2))
  });
}

async function lookupCode(
  request: Request,
  env: ScaleEnv,
  url: URL,
  user: AuthenticatedUser,
  db: D1Database
): Promise<Response> {
  const tenantId = url.searchParams.get('tenantId') || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
  await scaleTenant(db, tenantId);
  const code = normalizeProductCode(url.searchParams.get('q') || url.searchParams.get('code') || '');
  if (!code || code.length > 160) throw new HttpError(400, 'invalid_field', { field: 'q' });
  const row = await db.prepare(
    `SELECT i.id, i.name, i.data_json AS dataJson FROM inventory_product_codes c
     JOIN inventory_items i ON i.tenant_id = c.tenant_id AND i.id = c.product_id
     WHERE c.tenant_id = ? AND c.code = ?
     ORDER BY CASE c.code_type WHEN 'barcode' THEN 0 ELSE 1 END
     LIMIT 5`
  ).bind(tenantId, code).all<{ id: string; name: string; dataJson: string }>();
  const match = row.results.map(entry => parseItem(entry.dataJson, user, entry.id, entry.name)).find(item => item.archived !== true);
  return json({ success: true, item: match ?? null });
}

async function bulkEdit(
  request: Request,
  env: ScaleEnv,
  db: D1Database,
  user: AuthenticatedUser
): Promise<Response> {
  if (!can(user.role, 'stock.catalog')) throw new HttpError(403, 'action_not_allowed');
  const body = await readJson<{ tenantId?: string; ids?: unknown; patch?: Record<string, unknown> }>(request, 64_000);
  const tenantId = body.tenantId || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES]);
  await scaleTenant(db, tenantId);
  await assertWritableTenant(db, tenantId);
  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 200 ||
      body.ids.some(value => typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))) {
    throw new HttpError(400, 'invalid_field', { field: 'ids' });
  }
  const patch = body.patch || {};
  const clean: Record<string, unknown> = {};
  if (patch.minLevel !== undefined) clean.minLevel = boundedNumber(patch.minLevel, 'minLevel', 0, 1_000_000_000);
  if (patch.maxLevel !== undefined) clean.maxLevel = boundedNumber(patch.maxLevel, 'maxLevel', 0, 1_000_000_000);
  if (patch.supplierId !== undefined) {
    clean.supplierId = patch.supplierId === '' ? '' : boundedText(patch.supplierId, 'supplierId', 1, 100);
  }
  if (patch.archived !== undefined) {
    if (typeof patch.archived !== 'boolean') throw new HttpError(400, 'invalid_field', { field: 'archived' });
    clean.archived = patch.archived;
  }
  for (const field of ['sellPriceMinor', 'costMinor', 'taxRateBps'] as const) {
    const value = minorAmount(patch[field], field);
    if (value !== undefined) clean[field] = value;
  }
  if (clean.taxRateBps !== undefined && Number(clean.taxRateBps) > 10_000) {
    throw new HttpError(400, 'invalid_field', { field: 'taxRateBps' });
  }
  if (Object.keys(clean).length === 0) throw new HttpError(400, 'invalid_field', { field: 'patch' });

  const now = new Date().toISOString();
  const update = db.prepare(
    'UPDATE inventory_items SET data_json = ?, updated_at = ? WHERE tenant_id = ? AND id = ?'
  );
  let updated = 0;
  for (const productId of body.ids as string[]) {
    const row = await db.prepare(
      'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).bind(tenantId, productId).first<{ dataJson: string }>();
    if (!row) continue;
    const item = JSON.parse(row.dataJson) as Record<string, unknown>;
    Object.assign(item, clean);
    await update.bind(JSON.stringify(item), now, tenantId, productId).run();
    updated += 1;
  }
  await audit(db, user, tenantId, 'inventory.catalog_bulk_edited', {
    count: updated,
    fields: Object.keys(clean)
  });
  return json({ success: true, updated });
}

async function recordReceiving(
  request: Request,
  env: ScaleEnv,
  db: D1Database,
  user: AuthenticatedUser
): Promise<Response> {
  if (!can(user.role, 'stock.in')) throw new HttpError(403, 'action_not_allowed');
  const body = await readJson<{
    tenantId?: string;
    branchId?: string;
    supplierId?: string;
    invoiceNo?: string;
    lines?: unknown;
  }>(request, 64_000);
  const tenantId = body.tenantId || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES]);
  await scaleTenant(db, tenantId);
  await assertWritableTenant(db, tenantId);
  if (!Array.isArray(body.lines) || body.lines.length === 0 || body.lines.length > 100) {
    throw new HttpError(400, 'invalid_field', { field: 'lines' });
  }
  const supplierId = optionalText(body.supplierId, 'supplierId', 100);
  const invoiceNo = optionalText(body.invoiceNo, 'invoiceNo', 120);
  const effectiveDate = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const insertBatch = db.prepare(
    `INSERT INTO inventory_receiving_batches
      (id, tenant_id, product_id, branch_id, batch_number, expiry_date, quantity, supplier_id, invoice_no, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertPrice = db.prepare(
    `INSERT INTO inventory_price_history
      (id, tenant_id, product_id, supplier_id, sell_price_minor, cost_minor, invoice_no, effective_date, recorded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let recorded = 0;
  for (const raw of body.lines) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'invalid_field', { field: 'lines' });
    const line = raw as Record<string, unknown>;
    const productId = boundedText(line.productId, 'productId', 1, 100);
    const quantity = boundedNumber(line.quantity, 'quantity', 0.000001, 1_000_000_000);
    const batchNumber = boundedText(line.batchNumber, 'batchNumber', 1, 80);
    const expiryDate = dateOnly(line.expiryDate, 'expiryDate');
    const row = await db.prepare(
      'SELECT data_json AS dataJson FROM inventory_items WHERE tenant_id = ? AND id = ?'
    ).bind(tenantId, productId).first<{ dataJson: string }>();
    if (!row) throw new HttpError(404, 'catalog_product_not_found');
    const item = JSON.parse(row.dataJson) as Record<string, unknown>;
    await insertBatch.bind(
      id(), tenantId, productId, optionalText(body.branchId, 'branchId', 100), batchNumber,
      expiryDate, quantity, supplierId, invoiceNo, user.id, now
    ).run();
    await insertPrice.bind(
      id(), tenantId, productId, supplierId,
      line.sellPriceMinor === undefined ? (item.sellPriceMinor ?? null) : minorAmount(line.sellPriceMinor, 'sellPriceMinor'),
      line.costMinor === undefined ? (item.costMinor ?? null) : minorAmount(line.costMinor, 'costMinor'),
      invoiceNo, effectiveDate, user.id, now
    ).run();
    recorded += 1;
  }
  await audit(db, user, tenantId, 'inventory.receiving_recorded', { count: recorded, invoiceNo });
  return json({ success: true, recorded });
}

async function recordVariance(
  request: Request,
  env: ScaleEnv,
  db: D1Database,
  user: AuthenticatedUser
): Promise<Response> {
  if (!can(user.role, 'stock.count')) throw new HttpError(403, 'action_not_allowed');
  const body = await readJson<{
    tenantId?: string;
    branchId?: string;
    productId?: string;
    systemQty?: number;
    countedQty?: number;
    countType?: string;
    notes?: string;
  }>(request, 32_000);
  const tenantId = body.tenantId || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES]);
  await scaleTenant(db, tenantId);
  await assertWritableTenant(db, tenantId);
  const productId = boundedText(body.productId, 'productId', 1, 100);
  const systemQty = boundedNumber(body.systemQty, 'systemQty', 0, 1_000_000_000);
  const countedQty = boundedNumber(body.countedQty, 'countedQty', 0, 1_000_000_000);
  const countType = body.countType === 'week' || body.countType === 'cycle' ? body.countType : 'night';
  const exists = await db.prepare(
    'SELECT id FROM inventory_items WHERE tenant_id = ? AND id = ?'
  ).bind(tenantId, productId).first<{ id: string }>();
  if (!exists) throw new HttpError(404, 'catalog_product_not_found');
  await db.prepare(
    `INSERT INTO inventory_count_variance
      (id, tenant_id, branch_id, product_id, system_qty, counted_qty, variance_qty, count_type, notes, counted_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id(), tenantId, optionalText(body.branchId, 'branchId', 100), productId,
    systemQty, countedQty, Number((countedQty - systemQty).toFixed(6)), countType,
    optionalText(body.notes, 'notes', 500) || '', user.id, new Date().toISOString()
  ).run();
  await audit(db, user, tenantId, 'inventory.count_variance_recorded', { productId, systemQty, countedQty });
  return json({ success: true, variance: Number((countedQty - systemQty).toFixed(6)) }, 201);
}

async function readVariance(request: Request, env: ScaleEnv, url: URL, db: D1Database): Promise<Response> {
  const tenantId = url.searchParams.get('tenantId') || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
  await scaleTenant(db, tenantId);
  const limit = intParam(url, 'limit', 100, 1, 200);
  const clauses = ['v.tenant_id = ?'];
  const binds: string[] = [tenantId];
  const productId = (url.searchParams.get('productId') || '').trim();
  if (productId) {
    clauses.push('v.product_id = ?');
    binds.push(productId.slice(0, 100));
  }
  const from = url.searchParams.get('from');
  if (from) {
    clauses.push('v.created_at >= ?');
    binds.push(dateOnly(from, 'from'));
  }
  const to = url.searchParams.get('to');
  if (to) {
    clauses.push('v.created_at < ?');
    binds.push(`${dateOnly(to, 'to')}T23:59:59.999Z`);
  }
  const { results } = await db.prepare(
    `SELECT v.id, v.product_id AS productId, COALESCE(i.name, v.product_id) AS productName,
       v.system_qty AS systemQty, v.counted_qty AS countedQty, v.variance_qty AS varianceQty,
       v.count_type AS countType, v.notes, v.counted_by AS countedBy, v.created_at AS createdAt
     FROM inventory_count_variance v
     LEFT JOIN inventory_items i ON i.tenant_id = v.tenant_id AND i.id = v.product_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY v.created_at DESC LIMIT ?`
  ).bind(...binds, limit).all<Record<string, unknown>>();
  return json({ success: true, rows: results });
}

async function readBatches(request: Request, env: ScaleEnv, url: URL, db: D1Database): Promise<Response> {
  const tenantId = url.searchParams.get('tenantId') || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
  await scaleTenant(db, tenantId);
  const limit = intParam(url, 'limit', 100, 1, 200);
  const clauses = ['b.tenant_id = ?'];
  const binds: string[] = [tenantId];
  const productId = (url.searchParams.get('productId') || '').trim();
  if (productId) {
    clauses.push('b.product_id = ?');
    binds.push(productId.slice(0, 100));
  }
  const expiringDays = intParam(url, 'expiringDays', 0, 0, 365);
  if (expiringDays > 0) {
    clauses.push('b.expiry_date <= date(?, ?)');
    binds.push(new Date().toISOString().slice(0, 10), `+${expiringDays} days`);
  }
  const { results } = await db.prepare(
    `SELECT b.id, b.product_id AS productId, COALESCE(i.name, b.product_id) AS productName,
       b.branch_id AS branchId, b.batch_number AS batchNumber, b.expiry_date AS expiryDate,
       b.quantity, b.supplier_id AS supplierId, b.invoice_no AS invoiceNo,
       b.recorded_by AS recordedBy, b.created_at AS createdAt
     FROM inventory_receiving_batches b
     LEFT JOIN inventory_items i ON i.tenant_id = b.tenant_id AND i.id = b.product_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY b.expiry_date ASC, b.created_at DESC LIMIT ?`
  ).bind(...binds, limit).all<Record<string, unknown>>();
  return json({ success: true, rows: results });
}

async function readPriceHistory(request: Request, env: ScaleEnv, url: URL, db: D1Database): Promise<Response> {
  const tenantId = url.searchParams.get('tenantId') || '';
  await requireTenantAccess(request, env, tenantId, [...ALL_TENANT_ROLES], { allowReadOnly: true });
  await scaleTenant(db, tenantId);
  const limit = intParam(url, 'limit', 100, 1, 200);
  const clauses = ['h.tenant_id = ?'];
  const binds: string[] = [tenantId];
  const productId = (url.searchParams.get('productId') || '').trim();
  if (productId) {
    clauses.push('h.product_id = ?');
    binds.push(productId.slice(0, 100));
  }
  const supplierId = (url.searchParams.get('supplierId') || '').trim();
  if (supplierId) {
    clauses.push('h.supplier_id = ?');
    binds.push(supplierId.slice(0, 100));
  }
  const { results } = await db.prepare(
    `SELECT h.id, h.product_id AS productId, COALESCE(i.name, h.product_id) AS productName,
       h.supplier_id AS supplierId, h.sell_price_minor AS sellPriceMinor,
       h.cost_minor AS costMinor, h.invoice_no AS invoiceNo,
       h.effective_date AS effectiveDate, h.recorded_by AS recordedBy, h.created_at AS createdAt
     FROM inventory_price_history h
     LEFT JOIN inventory_items i ON i.tenant_id = h.tenant_id AND i.id = h.product_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY h.effective_date DESC, h.created_at DESC LIMIT ?`
  ).bind(...binds, limit).all<Record<string, unknown>>();
  return json({ success: true, rows: results });
}

export async function handleInventoryScaleRequest(
  request: Request,
  env: ScaleEnv,
  url: URL
): Promise<Response | null> {
  const categoryPath = url.pathname === CATEGORY_PATH || url.pathname.startsWith(`${CATEGORY_PATH}/`);
  if (!categoryPath && url.pathname !== BASE_PATH && !url.pathname.startsWith(`${BASE_PATH}/`)) {
    return null;
  }
  if (request.method !== 'GET') requireSameOrigin(request);
  const user = await requireSession(request, env);
  const db = requireDatabase(env);
  const path = url.pathname;

  if (categoryPath) return await handleCategories(request, env, url, user, db);

  if (path === `${BASE_PATH}/search` && request.method === 'GET') {
    if (!can(user.role, 'stock.view')) throw new HttpError(403, 'action_not_allowed');
    return await searchCatalog(request, env, url, user, db);
  }
  if (path === `${BASE_PATH}/lookup` && request.method === 'GET') {
    if (!can(user.role, 'stock.view')) throw new HttpError(403, 'action_not_allowed');
    return await lookupCode(request, env, url, user, db);
  }
  if (path === `${BASE_PATH}/bulk` && request.method === 'POST') {
    return await bulkEdit(request, env, db, user);
  }
  if (path === `${BASE_PATH}/receiving` && request.method === 'POST') {
    return await recordReceiving(request, env, db, user);
  }
  if (path === `${BASE_PATH}/variance` && request.method === 'GET') {
    if (!can(user.role, 'stock.reports')) throw new HttpError(403, 'action_not_allowed');
    return await readVariance(request, env, url, db);
  }
  if (path === `${BASE_PATH}/variance` && request.method === 'POST') {
    return await recordVariance(request, env, db, user);
  }
  if (path === `${BASE_PATH}/batches` && request.method === 'GET') {
    if (!can(user.role, 'stock.view')) throw new HttpError(403, 'action_not_allowed');
    return await readBatches(request, env, url, db);
  }
  if (path === `${BASE_PATH}/price-history` && request.method === 'GET') {
    if (!can(user.role, 'stock.reports')) throw new HttpError(403, 'action_not_allowed');
    return await readPriceHistory(request, env, url, db);
  }
  throw new HttpError(404, 'inventory_scale_route_not_found');
}
