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

interface ManagementEnv extends AuthEnv {}

const PREFIX = '/api/supermarket';

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return value.trim();
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return text(value, field, 1, max);
}

function minor(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 1_000_000_000) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return Number(value);
}

function intValue(value: unknown, field: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) {
    throw new HttpError(400, 'invalid_field', { field });
  }
  return Number(value);
}

function tenantIdFor(url: URL, body?: Record<string, unknown>): string {
  const tenantId = url.searchParams.get('tenantId') || (typeof body?.tenantId === 'string' ? body.tenantId : '');
  if (!tenantId) throw new HttpError(400, 'invalid_field', { field: 'tenantId' });
  return tenantId;
}

async function assertSupermarket(db: D1Database, tenantId: string): Promise<void> {
  const row = await db.prepare('SELECT business_type AS businessType FROM tenants WHERE id = ?')
    .bind(tenantId).first<{ businessType: string | null }>();
  if (!row) throw new HttpError(404, 'tenant_not_found');
  if (row.businessType !== 'supermarket') throw new HttpError(404, 'supermarket_module_not_supported');
}

async function assertWritableTenant(db: D1Database, tenantId: string): Promise<void> {
  assertWritable(await loadTenantAccess(db, tenantId));
}

async function audit(db: D1Database, user: AuthenticatedUser, tenantId: string, action: string, entityType: string, entityId: string, details: unknown): Promise<void> {
  await db.prepare(
    `INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id(), tenantId, user.id, action, entityType, entityId, JSON.stringify(details ?? {}), new Date().toISOString()).run();
}

async function customers(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const path = url.pathname;
  const match = path.match(/^\/api\/supermarket\/customers(?:\/([^/]+))?$/);
  if (!match) throw new HttpError(404, 'route_not_found');
  const body = request.method === 'GET' ? null : await readJson<Record<string, unknown>>(request, 450_000);
  const tenantId = tenantIdFor(url, body ?? undefined);
  await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: request.method === 'GET' });
  await assertSupermarket(db, tenantId);
  if (!can(user.role, request.method === 'GET' ? 'stock.reports' : 'stock.catalog')) throw new HttpError(403, 'action_not_allowed');
  if (request.method === 'GET') {
    const customerId = match[1];
    if (customerId) {
      const row = await db.prepare(
        `SELECT id, name, phone, email, loyalty_number AS loyaltyNumber,
                points_balance AS pointsBalance, credit_balance_minor AS creditBalanceMinor,
                notes, active, created_at AS createdAt, updated_at AS updatedAt
         FROM supermarket_customers WHERE tenant_id = ? AND id = ?`
      ).bind(tenantId, customerId).first<Record<string, unknown>>();
      if (!row) throw new HttpError(404, 'customer_not_found');
      return json({ success: true, customer: row });
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const active = url.searchParams.get('active');
    const clauses = ['tenant_id = ?'];
    const binds: string[] = [tenantId];
    if (q) { clauses.push('(lower(name) LIKE ? OR lower(phone) LIKE ? OR lower(email) LIKE ? OR lower(coalesce(loyalty_number, \'\')) LIKE ?)'); binds.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    if (active === '1' || active === '0') { clauses.push('active = ?'); binds.push(active); }
    const { results } = await db.prepare(
      `SELECT id, name, phone, email, loyalty_number AS loyaltyNumber,
              points_balance AS pointsBalance, credit_balance_minor AS creditBalanceMinor,
              notes, active, created_at AS createdAt, updated_at AS updatedAt
       FROM supermarket_customers WHERE ${clauses.join(' AND ')}
       ORDER BY name COLLATE NOCASE ASC LIMIT 500`
    ).bind(...binds).all<Record<string, unknown>>();
    return json({ success: true, customers: results });
  }

  await assertWritableTenant(db, tenantId);
  if (request.method === 'DELETE' && match[1]) {
    const existing = await db.prepare('SELECT id FROM supermarket_customers WHERE tenant_id = ? AND id = ?')
      .bind(tenantId, match[1]).first<{ id: string }>();
    if (!existing) throw new HttpError(404, 'customer_not_found');
    await db.prepare('DELETE FROM supermarket_customers WHERE tenant_id = ? AND id = ?').bind(tenantId, match[1]).run();
    await audit(db, user, tenantId, 'customer.deleted', 'customer', match[1], {});
    return json({ success: true, deleted: true });
  }
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'PATCH') throw new HttpError(405, 'method_not_allowed');

  const customerId = match[1] || (typeof body?.id === 'string' ? body.id : id());
  const name = text(body?.name, 'name', 1, 120);
  const phone = optionalText(body?.phone, 'phone', 40);
  const email = optionalText(body?.email, 'email', 160);
  const loyaltyNumber = optionalText(body?.loyaltyNumber, 'loyaltyNumber', 64);
  const pointsBalance = body?.pointsBalance === undefined ? 0 : intValue(body.pointsBalance, 'pointsBalance', 0, 2_147_483_647);
  const creditBalanceMinor = body?.creditBalanceMinor === undefined ? 0 : Number.isSafeInteger(body.creditBalanceMinor) ? Number(body.creditBalanceMinor) : minor(body?.creditBalanceMinor, 'creditBalanceMinor');
  const notes = optionalText(body?.notes, 'notes', 1000);
  const active = body?.active === false ? 0 : 1;
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO supermarket_customers
       (tenant_id, id, name, phone, email, loyalty_number, points_balance, credit_balance_minor, notes, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, id) DO UPDATE SET name=excluded.name, phone=excluded.phone, email=excluded.email,
       loyalty_number=excluded.loyalty_number, points_balance=excluded.points_balance,
       credit_balance_minor=excluded.credit_balance_minor, notes=excluded.notes, active=excluded.active, updated_at=excluded.updated_at`
  ).bind(tenantId, customerId, name, phone, email, loyaltyNumber, pointsBalance, creditBalanceMinor, notes, active, now, now).run();
  await audit(db, user, tenantId, 'customer.saved', 'customer', customerId, { name });
  return json({ success: true, customer: { id: customerId, name, phone, email, loyaltyNumber, pointsBalance, creditBalanceMinor, notes, active, createdAt: now, updatedAt: now } });
}

async function promotions(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match = url.pathname.match(/^\/api\/supermarket\/promotions(?:\/([^/]+))?$/);
  if (!match) throw new HttpError(404, 'route_not_found');
  const body = request.method === 'GET' ? null : await readJson<Record<string, unknown>>(request, 450_000);
  const tenantId = tenantIdFor(url, body ?? undefined);
  await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: request.method === 'GET' });
  await assertSupermarket(db, tenantId);
  if (!can(user.role, request.method === 'GET' ? 'pos.discount' : 'pos.price.override')) throw new HttpError(403, 'action_not_allowed');
  if (request.method === 'GET') {
    if (match[1]) {
      const row = await db.prepare(`SELECT id, name, coupon_code AS couponCode, type, value_minor AS valueMinor,
        starts_at AS startsAt, ends_at AS endsAt, active, usage_limit AS usageLimit, usage_count AS usageCount,
        created_at AS createdAt, updated_at AS updatedAt FROM supermarket_promotions WHERE tenant_id=? AND id=?`)
        .bind(tenantId, match[1]).first<Record<string, unknown>>();
      if (!row) throw new HttpError(404, 'promotion_not_found');
      return json({ success: true, promotion: row });
    }
    const active = url.searchParams.get('active');
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const clauses = ['tenant_id = ?']; const binds: string[] = [tenantId];
    if (active === '1' || active === '0') { clauses.push('active = ?'); binds.push(active); }
    if (q) { clauses.push('(lower(name) LIKE ? OR lower(coalesce(coupon_code, \'\')) LIKE ?)'); binds.push(`%${q}%`, `%${q}%`); }
    const { results } = await db.prepare(`SELECT id, name, coupon_code AS couponCode, type, value_minor AS valueMinor,
      starts_at AS startsAt, ends_at AS endsAt, active, usage_limit AS usageLimit, usage_count AS usageCount,
      created_at AS createdAt, updated_at AS updatedAt FROM supermarket_promotions
      WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 500`).bind(...binds).all<Record<string, unknown>>();
    return json({ success: true, promotions: results });
  }
  await assertWritableTenant(db, tenantId);
  if (request.method === 'DELETE' && match[1]) {
    await db.prepare('DELETE FROM supermarket_promotions WHERE tenant_id=? AND id=?').bind(tenantId, match[1]).run();
    await audit(db, user, tenantId, 'promotion.deleted', 'promotion', match[1], {});
    return json({ success: true, deleted: true });
  }
  if (request.method !== 'POST' && request.method !== 'PUT' && request.method !== 'PATCH') throw new HttpError(405, 'method_not_allowed');
  const promotionId = match[1] || (typeof body?.id === 'string' ? body.id : id());
  const name = text(body?.name, 'name', 1, 120);
  const couponCode = optionalText(body?.couponCode, 'couponCode', 64)?.toUpperCase() || null;
  const type = body?.type === 'fixed' ? 'fixed' : 'percentage';
  const valueMinor = minor(body?.valueMinor, 'valueMinor');
  const startsAt = optionalText(body?.startsAt, 'startsAt', 40);
  const endsAt = optionalText(body?.endsAt, 'endsAt', 40);
  const usageLimit = body?.usageLimit === undefined || body?.usageLimit === null ? null : intValue(body.usageLimit, 'usageLimit', 1, 2_147_483_647);
  const usageCount = body?.usageCount === undefined ? 0 : intValue(body.usageCount, 'usageCount', 0, 2_147_483_647);
  const active = body?.active === false ? 0 : 1;
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO supermarket_promotions
    (tenant_id,id,name,coupon_code,type,value_minor,starts_at,ends_at,active,usage_limit,usage_count,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,id) DO UPDATE SET name=excluded.name,coupon_code=excluded.coupon_code,type=excluded.type,
      value_minor=excluded.value_minor,starts_at=excluded.starts_at,ends_at=excluded.ends_at,active=excluded.active,
      usage_limit=excluded.usage_limit,usage_count=excluded.usage_count,updated_at=excluded.updated_at`)
    .bind(tenantId,promotionId,name,couponCode,type,valueMinor,startsAt,endsAt,active,usageLimit,usageCount,now,now).run();
  await audit(db,user,tenantId,'promotion.saved','promotion',promotionId,{name,couponCode});
  return json({ success:true,promotion:{id:promotionId,name,couponCode,type,valueMinor,startsAt,endsAt,active,usageLimit,usageCount,createdAt:now,updatedAt:now} });
}

async function expenses(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match = url.pathname.match(/^\/api\/supermarket\/expenses(?:\/([^/]+))?$/);
  if (!match) throw new HttpError(404, 'route_not_found');
  const body = request.method === 'GET' ? null : await readJson<Record<string, unknown>>(request, 450_000);
  const tenantId = tenantIdFor(url, body ?? undefined);
  await requireTenantAccess(request, env, tenantId, ['owner', 'admin', 'manager'], { allowReadOnly: request.method === 'GET' });
  await assertSupermarket(db, tenantId);
  if (!can(user.role, request.method === 'GET' ? 'stock.reports' : 'stock.audit')) throw new HttpError(403, 'action_not_allowed');
  if (request.method === 'GET') {
    if (match[1]) {
      const row = await db.prepare(`SELECT id, category, description, amount_minor AS amountMinor, expense_date AS expenseDate,
        payment_method AS paymentMethod, supplier_id AS supplierId, branch_id AS branchId, recorded_by AS recordedBy,
        created_at AS createdAt, updated_at AS updatedAt FROM supermarket_expenses WHERE tenant_id=? AND id=?`)
        .bind(tenantId, match[1]).first<Record<string, unknown>>();
      if (!row) throw new HttpError(404, 'expense_not_found');
      return json({ success: true, expense: row });
    }
    const clauses = ['tenant_id = ?']; const binds: string[] = [tenantId];
    const category = url.searchParams.get('category'); const from = url.searchParams.get('from'); const to = url.searchParams.get('to');
    if (category) { clauses.push('category=?'); binds.push(category); }
    if (from) { clauses.push('expense_date>=?'); binds.push(from); }
    if (to) { clauses.push('expense_date<=?'); binds.push(to); }
    const { results } = await db.prepare(`SELECT id, category, description, amount_minor AS amountMinor, expense_date AS expenseDate,
      payment_method AS paymentMethod, supplier_id AS supplierId, branch_id AS branchId, recorded_by AS recordedBy,
      created_at AS createdAt, updated_at AS updatedAt FROM supermarket_expenses
      WHERE ${clauses.join(' AND ')} ORDER BY expense_date DESC, created_at DESC LIMIT 500`).bind(...binds).all<Record<string, unknown>>();
    return json({ success: true, expenses: results });
  }
  await assertWritableTenant(db, tenantId);
  if (request.method === 'DELETE' && match[1]) {
    await db.prepare('DELETE FROM supermarket_expenses WHERE tenant_id=? AND id=?').bind(tenantId, match[1]).run();
    await audit(db,user,tenantId,'expense.deleted','expense',match[1],{});
    return json({ success:true, deleted:true });
  }
  if (!['POST','PUT','PATCH'].includes(request.method)) throw new HttpError(405,'method_not_allowed');
  const expenseId = match[1] || (typeof body?.id === 'string' ? body.id : id());
  const category = text(body?.category,'category',1,80);
  const description = optionalText(body?.description,'description',500);
  const amountMinor = minor(body?.amountMinor,'amountMinor');
  const expenseDate = text(body?.expenseDate,'expenseDate',10,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) throw new HttpError(400,'invalid_field',{field:'expenseDate'});
  const paymentMethod = optionalText(body?.paymentMethod,'paymentMethod',40);
  const supplierId = optionalText(body?.supplierId,'supplierId',100);
  const branchId = optionalText(body?.branchId,'branchId',100);
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO supermarket_expenses
    (tenant_id,id,category,description,amount_minor,expense_date,payment_method,supplier_id,branch_id,recorded_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET category=excluded.category,description=excluded.description,
    amount_minor=excluded.amount_minor,expense_date=excluded.expense_date,payment_method=excluded.payment_method,
    supplier_id=excluded.supplier_id,branch_id=excluded.branch_id,updated_at=excluded.updated_at`)
    .bind(tenantId,expenseId,category,description,amountMinor,expenseDate,paymentMethod,supplierId,branchId,user.id,now,now).run();
  await audit(db,user,tenantId,'expense.saved','expense',expenseId,{category,amountMinor});
  return json({success:true,expense:{id:expenseId,category,description,amountMinor,expenseDate,paymentMethod,supplierId,branchId,recordedBy:user.id,createdAt:now,updatedAt:now}});
}

async function suppliers(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match = url.pathname.match(/^\/api\/supermarket\/suppliers(?:\/([^/]+))?$/);
  if (!match) throw new HttpError(404,'route_not_found');
  const body=request.method==='GET'?null:await readJson<Record<string,unknown>>(request,450_000);
  const tenantId=tenantIdFor(url,body??undefined);
  await requireTenantAccess(request,env,tenantId,['owner','admin','manager'],{allowReadOnly:request.method==='GET'});
  await assertSupermarket(db,tenantId);
  if(!can(user.role,request.method==='GET'?'stock.suppliers':'stock.suppliers')) throw new HttpError(403,'action_not_allowed');
  if(request.method==='GET'){
    if(match[1]){const row=await db.prepare(`SELECT id,name,category,contact_name AS contactName,phone,email,payment_terms AS paymentTerms,
      delivery_days AS deliveryDays,minimum_order AS minimumOrder,active,created_at AS createdAt,updated_at AS updatedAt
      FROM supermarket_suppliers WHERE tenant_id=? AND id=?`).bind(tenantId,match[1]).first<Record<string,unknown>>();
      if(!row)throw new HttpError(404,'supplier_not_found');return json({success:true,supplier:row});}
    const {results}=await db.prepare(`SELECT id,name,category,contact_name AS contactName,phone,email,payment_terms AS paymentTerms,
      delivery_days AS deliveryDays,minimum_order AS minimumOrder,active,created_at AS createdAt,updated_at AS updatedAt
      FROM supermarket_suppliers WHERE tenant_id=? ORDER BY name COLLATE NOCASE ASC LIMIT 500`).bind(tenantId).all<Record<string,unknown>>();
    return json({success:true,suppliers:results});
  }
  await assertWritableTenant(db,tenantId);
  if(request.method==='DELETE'&&match[1]){await db.prepare('DELETE FROM supermarket_suppliers WHERE tenant_id=? AND id=?').bind(tenantId,match[1]).run();await audit(db,user,tenantId,'supplier.deleted','supplier',match[1],{});return json({success:true,deleted:true});}
  if(!['POST','PUT','PATCH'].includes(request.method))throw new HttpError(405,'method_not_allowed');
  const supplierId=match[1]||(typeof body?.id==='string'?body.id:id());
  const name=text(body?.name,'name',1,120);const category=optionalText(body?.category,'category',80)||'General';
  const contactName=optionalText(body?.contactName,'contactName',120);const phone=optionalText(body?.phone,'phone',40);const email=optionalText(body?.email,'email',160);
  const paymentTerms=optionalText(body?.paymentTerms,'paymentTerms',120);const deliveryDays=optionalText(body?.deliveryDays,'deliveryDays',120);const minimumOrder=optionalText(body?.minimumOrder,'minimumOrder',120);
  const active=body?.active===false?0:1;const now=new Date().toISOString();
  await db.prepare(`INSERT INTO supermarket_suppliers (tenant_id,id,name,category,contact_name,phone,email,payment_terms,delivery_days,minimum_order,active,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET name=excluded.name,category=excluded.category,contact_name=excluded.contact_name,
    phone=excluded.phone,email=excluded.email,payment_terms=excluded.payment_terms,delivery_days=excluded.delivery_days,
    minimum_order=excluded.minimum_order,active=excluded.active,updated_at=excluded.updated_at`)
    .bind(tenantId,supplierId,name,category,contactName,phone,email,paymentTerms,deliveryDays,minimumOrder,active,now,now).run();
  await audit(db,user,tenantId,'supplier.saved','supplier',supplierId,{name});
  return json({success:true,supplier:{id:supplierId,name,category,contactName,phone,email,paymentTerms,deliveryDays,minimumOrder,active,createdAt:now,updatedAt:now}});
}

async function purchaseOrders(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match=url.pathname.match(/^\/api\/supermarket\/purchase-orders(?:\/([^/]+))?$/);if(!match)throw new HttpError(404,'route_not_found');
  const body=request.method==='GET'?null:await readJson<Record<string,unknown>>(request,450_000);const tenantId=tenantIdFor(url,body??undefined);
  await requireTenantAccess(request,env,tenantId,['owner','admin','manager'],{allowReadOnly:request.method==='GET'});await assertSupermarket(db,tenantId);
  if(!can(user.role,request.method==='GET'?'stock.orders':'stock.orders'))throw new HttpError(403,'action_not_allowed');
  if(request.method==='GET'){
    if(match[1]){const order=await db.prepare(`SELECT id,po_number AS poNumber,supplier_id AS supplierId,branch_id AS branchId,status,notes,
      subtotal_minor AS subtotalMinor,tax_minor AS taxMinor,total_minor AS totalMinor,ordered_at AS orderedAt,expected_at AS expectedAt,
      created_by AS createdBy,created_at AS createdAt,updated_at AS updatedAt FROM supermarket_purchase_orders WHERE tenant_id=? AND id=?`)
      .bind(tenantId,match[1]).first<Record<string,unknown>>();if(!order)throw new HttpError(404,'purchase_order_not_found');
      const {results}=await db.prepare(`SELECT id,product_id AS productId,name,unit,quantity,unit_cost_minor AS unitCostMinor,received_quantity AS receivedQuantity
        FROM supermarket_purchase_order_lines WHERE tenant_id=? AND purchase_order_id=? ORDER BY name COLLATE NOCASE`).bind(tenantId,match[1]).all<Record<string,unknown>>();
      return json({success:true,purchaseOrder:{...order,lines:results}});}
    const status=url.searchParams.get('status');const clauses=['tenant_id=?'];const binds:string[]=[tenantId];if(status){clauses.push('status=?');binds.push(status);}
    const {results}=await db.prepare(`SELECT id,po_number AS poNumber,supplier_id AS supplierId,branch_id AS branchId,status,notes,
      subtotal_minor AS subtotalMinor,tax_minor AS taxMinor,total_minor AS totalMinor,ordered_at AS orderedAt,expected_at AS expectedAt,
      created_by AS createdBy,created_at AS createdAt,updated_at AS updatedAt FROM supermarket_purchase_orders
      WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 500`).bind(...binds).all<Record<string,unknown>>();
    return json({success:true,purchaseOrders:results});
  }
  await assertWritableTenant(db,tenantId);
  if(request.method==='DELETE'&&match[1]){await db.prepare('DELETE FROM supermarket_purchase_orders WHERE tenant_id=? AND id=?').bind(tenantId,match[1]).run();await audit(db,user,tenantId,'purchase_order.deleted','purchase_order',match[1],{});return json({success:true,deleted:true});}
  if(!['POST','PUT','PATCH'].includes(request.method))throw new HttpError(405,'method_not_allowed');
  const orderId=match[1]||(typeof body?.id==='string'?body.id:id());
  const poNumber=text(body?.poNumber,'poNumber',1,40);const supplierId=optionalText(body?.supplierId,'supplierId',100);const branchId=optionalText(body?.branchId,'branchId',100);
  const status=typeof body?.status==='string'&&['draft','sent','confirmed','partially_received','received','cancelled'].includes(body.status)?body.status:'draft';
  const notes=optionalText(body?.notes,'notes',1000);const subtotalMinor=minor(body?.subtotalMinor,'subtotalMinor');const taxMinor=minor(body?.taxMinor,'taxMinor');
  const totalMinor=minor(body?.totalMinor,'totalMinor');const orderedAt=optionalText(body?.orderedAt,'orderedAt',40);const expectedAt=optionalText(body?.expectedAt,'expectedAt',40);const now=new Date().toISOString();
  await db.prepare(`INSERT INTO supermarket_purchase_orders
    (tenant_id,id,po_number,supplier_id,branch_id,status,notes,subtotal_minor,tax_minor,total_minor,ordered_at,expected_at,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET supplier_id=excluded.supplier_id,branch_id=excluded.branch_id,status=excluded.status,
    notes=excluded.notes,subtotal_minor=excluded.subtotal_minor,tax_minor=excluded.tax_minor,total_minor=excluded.total_minor,
    ordered_at=excluded.ordered_at,expected_at=excluded.expected_at,updated_at=excluded.updated_at`)
    .bind(tenantId,orderId,poNumber,supplierId,branchId,status,notes,subtotalMinor,taxMinor,totalMinor,orderedAt,expectedAt,user.id,now,now).run();
  const lines=Array.isArray(body?.lines)?body.lines:[];
  await db.prepare('DELETE FROM supermarket_purchase_order_lines WHERE tenant_id=? AND purchase_order_id=?').bind(tenantId,orderId).run();
  for(const raw of lines){if(!raw||typeof raw!=='object')continue;const line=raw as Record<string,unknown>;const lineId=typeof line.id==='string'?line.id:id();
    await db.prepare(`INSERT INTO supermarket_purchase_order_lines (tenant_id,purchase_order_id,id,product_id,name,unit,quantity,unit_cost_minor,received_quantity)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(tenantId,orderId,lineId,optionalText(line.productId,'productId',100),text(line.name,'name',1,120),text(line.unit,'unit',1,30),intValue(line.quantity,'quantity',1,100000),minor(line.unitCostMinor,'unitCostMinor'),intValue(line.receivedQuantity??0,'receivedQuantity',0,100000)).run();}
  await audit(db,user,tenantId,'purchase_order.saved','purchase_order',orderId,{poNumber,status});
  return json({success:true,purchaseOrder:{id:orderId,poNumber,supplierId,branchId,status,notes,subtotalMinor,taxMinor,totalMinor,orderedAt,expectedAt,createdBy:user.id,createdAt:now,updatedAt:now,lines}});
}

async function branchTransfers(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match=url.pathname.match(/^\/api\/supermarket\/branch-transfers(?:\/([^/]+))?$/);if(!match)throw new HttpError(404,'route_not_found');
  const body=request.method==='GET'?null:await readJson<Record<string,unknown>>(request,450_000);const tenantId=tenantIdFor(url,body??undefined);
  await requireTenantAccess(request,env,tenantId,['owner','admin'],{allowReadOnly:request.method==='GET'});await assertSupermarket(db,tenantId);
  if(!can(user.role,'stock.transfer'))throw new HttpError(403,'action_not_allowed');
  if(request.method==='GET'){
    if(match[1]){const transfer=await db.prepare(`SELECT id,transfer_number AS transferNumber,from_branch_id AS fromBranchId,to_branch_id AS toBranchId,status,notes,
      initiated_by AS initiatedBy,received_by AS receivedBy,created_at AS createdAt,updated_at AS updatedAt FROM supermarket_branch_transfers WHERE tenant_id=? AND id=?`)
      .bind(tenantId,match[1]).first<Record<string,unknown>>();if(!transfer)throw new HttpError(404,'branch_transfer_not_found');const {results}=await db.prepare(`SELECT id,product_id AS productId,quantity FROM supermarket_branch_transfer_lines WHERE tenant_id=? AND transfer_id=?`)
      .bind(tenantId,match[1]).all<Record<string,unknown>>();return json({success:true,transfer:{...transfer,lines:results}});}
    const {results}=await db.prepare(`SELECT id,transfer_number AS transferNumber,from_branch_id AS fromBranchId,to_branch_id AS toBranchId,status,notes,
      initiated_by AS initiatedBy,received_by AS receivedBy,created_at AS createdAt,updated_at AS updatedAt FROM supermarket_branch_transfers
      WHERE tenant_id=? ORDER BY created_at DESC LIMIT 500`).bind(tenantId).all<Record<string,unknown>>();return json({success:true,transfers:results});
  }
  await assertWritableTenant(db,tenantId);if(!['POST','PUT','PATCH'].includes(request.method))throw new HttpError(405,'method_not_allowed');
  const transferId=match[1]||(typeof body?.id==='string'?body.id:id());const transferNumber=text(body?.transferNumber,'transferNumber',1,40);
  const fromBranchId=text(body?.fromBranchId,'fromBranchId',1,100);const toBranchId=text(body?.toBranchId,'toBranchId',1,100);
  if(fromBranchId===toBranchId)throw new HttpError(400,'invalid_field',{field:'toBranchId'});
  const status=typeof body?.status==='string'&&['draft','in_transit','completed','cancelled'].includes(body.status)?body.status:'draft';const notes=optionalText(body?.notes,'notes',1000);const now=new Date().toISOString();
  await db.prepare(`INSERT INTO supermarket_branch_transfers (tenant_id,id,transfer_number,from_branch_id,to_branch_id,status,notes,initiated_by,received_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET from_branch_id=excluded.from_branch_id,to_branch_id=excluded.to_branch_id,status=excluded.status,
    notes=excluded.notes,received_by=excluded.received_by,updated_at=excluded.updated_at`).bind(tenantId,transferId,transferNumber,fromBranchId,toBranchId,status,notes,user.id,status==='completed'?user.id:null,now,now).run();
  await db.prepare('DELETE FROM supermarket_branch_transfer_lines WHERE tenant_id=? AND transfer_id=?').bind(tenantId,transferId).run();
  for(const raw of Array.isArray(body?.lines)?body.lines:[]){if(!raw||typeof raw!=='object')continue;const line=raw as Record<string,unknown>;await db.prepare(`INSERT INTO supermarket_branch_transfer_lines (tenant_id,transfer_id,id,product_id,quantity) VALUES (?,?,?,?,?)`)
    .bind(tenantId,transferId,typeof line.id==='string'?line.id:id(),text(line.productId,'productId',1,100),intValue(line.quantity,'quantity',1,100000)).run();}
  await audit(db,user,tenantId,'branch_transfer.saved','branch_transfer',transferId,{transferNumber,status});return json({success:true,transfer:{id:transferId,transferNumber,fromBranchId,toBranchId,status,notes,initiatedBy:user.id,receivedBy:status==='completed'?user.id:null,createdAt:now,updatedAt:now}});
}

async function reports(request: Request, env: ManagementEnv, url: URL, user: AuthenticatedUser, db: D1Database): Promise<Response> {
  const match=url.pathname.match(/^\/api\/supermarket\/reports(?:\/([^/]+))?$/);if(!match)throw new HttpError(404,'route_not_found');
  const body=request.method==='GET'?null:await readJson<Record<string,unknown>>(request,450_000);
  const tenantId=tenantIdFor(url, body??undefined);
  await requireTenantAccess(request,env,tenantId,['owner','admin','manager'],{allowReadOnly:request.method==='GET'});await assertSupermarket(db,tenantId);if(!can(user.role,'stock.reports'))throw new HttpError(403,'action_not_allowed');
  if(request.method==='POST'&&url.pathname===`${PREFIX}/reports/snapshot`){await assertWritableTenant(db,tenantId);const snapshotId=id();const snapshotType=text(body?.snapshotType,'snapshotType',1,80);const payload=body?.payload&&typeof body.payload==='object'?body.payload:{};const now=new Date().toISOString();
    await db.prepare(`INSERT INTO supermarket_report_snapshots (tenant_id,id,snapshot_type,period_start,period_end,payload_json,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).bind(tenantId,snapshotId,snapshotType,optionalText(body?.periodStart,'periodStart',40),optionalText(body?.periodEnd,'periodEnd',40),JSON.stringify(payload),user.id,now).run();await audit(db,user,tenantId,'report.snapshot_created','report_snapshot',snapshotId,{snapshotType});return json({success:true,snapshot:{id:snapshotId,snapshotType,periodStart:body?.periodStart??null,periodEnd:body?.periodEnd??null,payload,createdBy:user.id,createdAt:now}});}
  if(request.method==='GET'&&url.pathname===`${PREFIX}/reports/summary`){const periodStart=url.searchParams.get('from');const periodEnd=url.searchParams.get('to');const salesWhere=['tenant_id=?'];const saleBinds:string[]=[tenantId];if(periodStart){salesWhere.push('created_at>=?');saleBinds.push(periodStart);}if(periodEnd){salesWhere.push('created_at<=?');saleBinds.push(periodEnd+'T23:59:59.999Z');}
    const sales=await db.prepare(`SELECT COALESCE(SUM(total_minor),0) AS salesMinor,COUNT(*) AS saleCount FROM pos_sales WHERE ${salesWhere.join(' AND ')}`).bind(...saleBinds).first<{salesMinor:number;saleCount:number}>();
    const expenseClauses=['tenant_id=?'];const expenseBinds:string[]=[tenantId];if(periodStart){expenseClauses.push('expense_date>=?');expenseBinds.push(periodStart);}if(periodEnd){expenseClauses.push('expense_date<=?');expenseBinds.push(periodEnd);}const expenses=await db.prepare(`SELECT COALESCE(SUM(amount_minor),0) AS expenseMinor,COUNT(*) AS expenseCount FROM supermarket_expenses WHERE ${expenseClauses.join(' AND ')}`).bind(...expenseBinds).first<{expenseMinor:number;expenseCount:number}>();
    const customers=await db.prepare('SELECT COUNT(*) AS customerCount FROM supermarket_customers WHERE tenant_id=?').bind(tenantId).first<{customerCount:number}>();const purchaseOrders=await db.prepare(`SELECT COUNT(*) AS purchaseOrderCount,COALESCE(SUM(total_minor),0) AS purchaseMinor FROM supermarket_purchase_orders WHERE tenant_id=?`).bind(tenantId).first<{purchaseOrderCount:number;purchaseMinor:number}>();
    return json({success:true,report:{periodStart,periodEnd,salesMinor:Number(sales?.salesMinor||0),saleCount:Number(sales?.saleCount||0),expenseMinor:Number(expenses?.expenseMinor||0),expenseCount:Number(expenses?.expenseCount||0),customerCount:Number(customers?.customerCount||0),purchaseOrderCount:Number(purchaseOrders?.purchaseOrderCount||0),purchaseMinor:Number(purchaseOrders?.purchaseMinor||0)}});}
  throw new HttpError(404,'route_not_found');
}

export async function handleSupermarketManagementRequest(request: Request, env: ManagementEnv, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith(PREFIX)) return null;
  if (request.method !== 'GET') requireSameOrigin(request);
  const user = await requireSession(request, env);
  const db = requireDatabase(env);

  if (url.pathname === `${PREFIX}/customers` || /^\/api\/supermarket\/customers\/[^/]+$/.test(url.pathname)) return customers(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/promotions` || /^\/api\/supermarket\/promotions\/[^/]+$/.test(url.pathname)) return promotions(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/expenses` || /^\/api\/supermarket\/expenses\/[^/]+$/.test(url.pathname)) return expenses(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/suppliers` || /^\/api\/supermarket\/suppliers\/[^/]+$/.test(url.pathname)) return suppliers(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/purchase-orders` || /^\/api\/supermarket\/purchase-orders\/[^/]+$/.test(url.pathname)) return purchaseOrders(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/branch-transfers` || /^\/api\/supermarket\/branch-transfers\/[^/]+$/.test(url.pathname)) return branchTransfers(request, env, url, user, db);
  if (url.pathname === `${PREFIX}/reports/summary` || url.pathname === `${PREFIX}/reports/snapshot`) return reports(request, env, url, user, db);
  throw new HttpError(404, 'route_not_found');
}
