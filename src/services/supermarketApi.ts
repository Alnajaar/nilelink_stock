import type {
  SupermarketCustomer,
  SupermarketPromotion,
  SupermarketExpense,
  SupermarketSupplier,
  SupermarketPurchaseOrder,
  SupermarketBranchTransfer,
  SupermarketReportSummary
} from '../types/stock';

export class SupermarketApi {
  private static async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) }
    });
    let body: unknown;
    try { body = await response.json(); } catch { throw new Error('invalid_response'); }
    if (!response.ok) {
      const code = typeof (body as { error?: unknown })?.error === 'string'
        ? (body as { error: string }).error
        : 'request_failed';
      throw new Error(code);
    }
    return body as T;
  }

  static async listCustomers(tenantId: string, q = '', active = ''): Promise<SupermarketCustomer[]> {
    const params = new URLSearchParams({ tenantId });
    if (q) params.set('q', q);
    if (active) params.set('active', active);
    const data = await this.request<{ customers: SupermarketCustomer[] }>(`/api/supermarket/customers?${params}`);
    return data.customers;
  }
  static async saveCustomer(tenantId: string, input: Partial<SupermarketCustomer>): Promise<SupermarketCustomer> {
    const data = await this.request<{ customer: SupermarketCustomer }>(`/api/supermarket/customers`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.customer;
  }
  static async deleteCustomer(tenantId: string, id: string): Promise<void> {
    await this.request(`/api/supermarket/customers/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`, { method: 'DELETE' });
  }

  static async listPromotions(tenantId: string, q = '', active = ''): Promise<SupermarketPromotion[]> {
    const params = new URLSearchParams({ tenantId }); if (q) params.set('q', q); if (active) params.set('active', active);
    const data = await this.request<{ promotions: SupermarketPromotion[] }>(`/api/supermarket/promotions?${params}`);
    return data.promotions;
  }
  static async savePromotion(tenantId: string, input: Partial<SupermarketPromotion>): Promise<SupermarketPromotion> {
    const data = await this.request<{ promotion: SupermarketPromotion }>(`/api/supermarket/promotions`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.promotion;
  }
  static async deletePromotion(tenantId: string, id: string): Promise<void> {
    await this.request(`/api/supermarket/promotions/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`, { method: 'DELETE' });
  }

  static async listExpenses(tenantId: string, category = '', from = '', to = ''): Promise<SupermarketExpense[]> {
    const params = new URLSearchParams({ tenantId }); if (category) params.set('category', category); if (from) params.set('from', from); if (to) params.set('to', to);
    const data = await this.request<{ expenses: SupermarketExpense[] }>(`/api/supermarket/expenses?${params}`);
    return data.expenses;
  }
  static async saveExpense(tenantId: string, input: Partial<SupermarketExpense>): Promise<SupermarketExpense> {
    const data = await this.request<{ expense: SupermarketExpense }>(`/api/supermarket/expenses`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.expense;
  }
  static async deleteExpense(tenantId: string, id: string): Promise<void> {
    await this.request(`/api/supermarket/expenses/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`, { method: 'DELETE' });
  }

  static async listSuppliers(tenantId: string): Promise<SupermarketSupplier[]> {
    const data = await this.request<{ suppliers: SupermarketSupplier[] }>(`/api/supermarket/suppliers?tenantId=${encodeURIComponent(tenantId)}`);
    return data.suppliers;
  }
  static async saveSupplier(tenantId: string, input: Partial<SupermarketSupplier>): Promise<SupermarketSupplier> {
    const data = await this.request<{ supplier: SupermarketSupplier }>(`/api/supermarket/suppliers`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.supplier;
  }

  static async listPurchaseOrders(tenantId: string, status = ''): Promise<SupermarketPurchaseOrder[]> {
    const params = new URLSearchParams({ tenantId }); if (status) params.set('status', status);
    const data = await this.request<{ purchaseOrders: SupermarketPurchaseOrder[] }>(`/api/supermarket/purchase-orders?${params}`);
    return data.purchaseOrders;
  }
  static async getPurchaseOrder(tenantId: string, id: string): Promise<SupermarketPurchaseOrder> {
    const data = await this.request<{ purchaseOrder: SupermarketPurchaseOrder }>(`/api/supermarket/purchase-orders/${encodeURIComponent(id)}?tenantId=${encodeURIComponent(tenantId)}`);
    return data.purchaseOrder;
  }
  static async savePurchaseOrder(tenantId: string, input: Partial<SupermarketPurchaseOrder>): Promise<SupermarketPurchaseOrder> {
    const data = await this.request<{ purchaseOrder: SupermarketPurchaseOrder }>(`/api/supermarket/purchase-orders`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.purchaseOrder;
  }

  static async listBranchTransfers(tenantId: string): Promise<SupermarketBranchTransfer[]> {
    const data = await this.request<{ transfers: SupermarketBranchTransfer[] }>(`/api/supermarket/branch-transfers?tenantId=${encodeURIComponent(tenantId)}`);
    return data.transfers;
  }
  static async saveBranchTransfer(tenantId: string, input: Partial<SupermarketBranchTransfer>): Promise<SupermarketBranchTransfer> {
    const data = await this.request<{ transfer: SupermarketBranchTransfer }>(`/api/supermarket/branch-transfers`, { method: 'POST', body: JSON.stringify({ ...input, tenantId }) });
    return data.transfer;
  }

  static async getReportSummary(tenantId: string, from = '', to = ''): Promise<SupermarketReportSummary> {
    const params = new URLSearchParams({ tenantId }); if (from) params.set('from', from); if (to) params.set('to', to);
    const data = await this.request<{ report: SupermarketReportSummary }>(`/api/supermarket/reports/summary?${params}`);
    return data.report;
  }
  static async createReportSnapshot(tenantId: string, snapshotType: string, periodStart: string | null, periodEnd: string | null, payload: unknown): Promise<void> {
    await this.request(`/api/supermarket/reports/snapshot`, { method: 'POST', body: JSON.stringify({ tenantId, snapshotType, periodStart, periodEnd, payload }) });
  }
}
