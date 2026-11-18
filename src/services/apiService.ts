import {
  AdminAuditEntry,
  CafeTenant,
  Employee,
  EmployeeInvite,
  StockItem,
  SubscriptionPlan,
  TenantEntitlements,
  UserRole,
  TenantBilling,
  LicenseCodeRecord,
  RenewalRequestRecord,
  SupportTicket
} from '../types/stock';
import type { BusinessType } from '../businessTypes';
import { StorageService } from './storageService';
import { PublicSiteContent } from '../types/content';
import type { ReceiptPaper, ZReport } from '../types/pos';
import { LocalizedError, errorCodeFromBody } from '../i18n/errors';
import { TranslationValues } from '../i18n/types';

export interface CreatedInvite {
  id: string;
  token: string;
  url: string;
  employeeId: string | null;
  name: string;
  role: UserRole;
  expiresAt: string;
  requiresSetup: boolean;
}

export interface PublicInviteInfo {
  tenantName: string;
  employeeName: string;
  role: UserRole;
  requiresPinSetup: boolean;
  expiresAt: string;
}

export interface WorkforceTimeEntry {
  id: string;
  employeeId?: string;
  employeeName?: string;
  clockIn: string;
  clockOut?: string | null;
  breakMinutes: number;
  breakStartedAt?: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected';
  hours?: number | null;
  regularHours?: number | null;
  overtimeHours?: number | null;
  overtimeMinutes?: number;
  overtimeStatus?: 'none' | 'requested' | 'approved' | 'rejected';
  overtimeRequestedAt?: string | null;
  overtimeReviewedBy?: string | null;
  overtimeReviewedAt?: string | null;
  grossPayMinor?: number | null;
  clockInLat?: number | null;
  clockInLng?: number | null;
  clockInDistanceMeters?: number | null;
  currency?: string;
  clockInLat?: number | null;
  clockInLng?: number | null;
  clockInDistanceMeters?: number | null;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
  emailVerified?: boolean;
}

export interface EmployeeVerification {
  employeeId: string;
  email: string;
  emailVerified: boolean;
  verifiedAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  sendCount: number;
  lastError: string | null;
}

export interface PosCashierSession {
  token: string;
  expiresAt: string;
  user: { id: string; name: string; role: string; branchId: string };
}

export interface PosRegisterSummary {
  id: string;
  name: string;
  open: boolean;
  registerSessionId: string | null;
  openingFloatMinor?: number;
  openedAt?: string | null;
}

/** Live cash position of the open register session. */
export interface PosRegisterCashSummary {
  registerSessionId: string;
  registerId: string;
  openingFloatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  payInTotalMinor: number;
  payOutTotalMinor: number;
  expectedCashMinor: number;
}

export interface PosCashMovement {
  id: string;
  type: 'pay_in' | 'pay_out';
  amountMinor: number;
  reason: string;
  createdAt: string;
}

export interface PosCatalogItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  sku?: string;
  barcode?: string;
  barcodes?: string[];
  sellPriceMinor: number | null;
  taxRateBps: number;
  taxInclusive: boolean;
}

export interface PosSaleDiscountInput {
  kind: 'percent' | 'amount';
  /** Percent discounts in basis points (12.5% -> 1_250). */
  rateBps?: number;
  /** Fixed discounts in integer minor units. */
  amountMinor?: number;
  reason: string;
}

export interface PosVoidedLineInput {
  itemId: string;
  itemName: string;
  quantityMilli: number;
  reason: string;
}

export interface PosSalePostInput {
  tenantId: string;
  branchId: string;
  registerSessionId: string;
  saleId: string;
  deviceId: string;
  deviceSequence: number;
  expectedTotalMinor: number;
  lines: Array<{ itemId: string; quantityMilli: number }>;
  payments: Array<{
    method: 'cash' | 'card' | 'other' | 'store_credit';
    amountMinor: number;
    tenderedMinor?: number;
    reference?: string;
  }>;
  discount?: PosSaleDiscountInput;
  voidedLines?: PosVoidedLineInput[];
}

export interface PosSaleResult {
  id: string;
  totalMinor: number;
  subtotalMinor?: number;
  taxMinor?: number;
  discountMinor?: number;
  currency: string;
  createdAt: string;
  itemCount?: number;
}

export interface PosSettings {
  maxDiscountBps: number;
  refundManagerLimitMinor: number;
  /** When true (default) tax is recomputed on the discounted line base. */
  taxOnDiscountedBase: boolean;
  /** false blocks a sale that would take stock below zero; true allows it. */
  allowNegativeStock: boolean;
  /** Paper the store's receipt is printed on; the till may override per device. */
  receiptPaper: ReceiptPaper;
  receiptFooter: string;
  /** Shown on the receipt as the tax invoice number; empty hides the heading. */
  taxNumber: string;
  /** Who last changed the settings and when, from the audit log. */
  lastChange?: { at: string; by: string; byId: string } | null;
}

export interface PosSettingsUpdate {
  tenantId: string;
  branchId: string;
  maxDiscountBps?: number;
  refundManagerLimitMinor?: number;
  taxOnDiscountedBase?: boolean;
  allowNegativeStock?: boolean;
  receiptPaper?: ReceiptPaper;
  receiptFooter?: string;
  taxNumber?: string;
}

export interface PosSaleDetail {
  id: string;
  cashierId: string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  createdAt: string;
  lines: Array<{
    id: string;
    itemId: string;
    itemName: string;
    sku: string | null;
    quantityMilli: number;
    unitPriceMinor: number;
    taxRateBps: number;
    taxInclusive: boolean;
    subtotalMinor: number;
    taxMinor: number;
    totalMinor: number;
  }>;
  payments: Array<{
    method: string;
    amountMinor: number;
    changeMinor: number;
    reference: string | null;
  }>;
  refundedMinor: number;
}

export interface PosRefundInput {
  tenantId: string;
  branchId: string;
  registerSessionId: string;
  saleId: string;
  reason: string;
  paymentMethod?: 'cash' | 'card' | 'other' | 'store_credit';
  lines: Array<{
    saleItemId: string;
    quantityMilli: number;
    restock: boolean;
  }>;
}

export interface PosRefundResult {
  id: string;
  saleId: string;
  amountMinor: number;
  /** Tax contained in the refunded amount, recomputed for discounted sales. */
  taxMinor?: number;
  approvedBy: string | null;
}

export interface PosCashMovementInput {
  tenantId: string;
  branchId: string;
  registerSessionId: string;
  movementId: string;
  type: 'pay_in' | 'pay_out';
  amountMinor: number;
  reason: string;
}

export interface PosCashMovementResult {
  success: boolean;
  replayed: boolean;
}

export interface PosManagerOverrideInput {
  tenantId: string;
  branchId: string;
  registerSessionId: string;
  pin: string;
  permission: 'pos.refund' | 'pos.price.override' | 'pos.discount' | 'pos.cash.manage' | 'pos.register.manage';
  reason: string;
}

export interface PosManagerOverrideResult {
  success: true;
  overrideToken: string;
  expiresInSeconds: number;
  approver: { id: string; name: string };
}

export interface PosCloseRegisterInput {
  tenantId: string;
  branchId: string;
  countedCashMinor: number;
  blindCount?: boolean;
}

export interface PosCloseRegisterResult {
  success: true;
  zReport: ZReport;
}

export class ApiService {
  private static baseUrl = '/api';

  public static async createPosSession(input: {
    tenantId: string; branchId: string; pin: string;
  }): Promise<PosCashierSession> {
    const response = await fetch(`${this.baseUrl}/pos/pin-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<PosCashierSession>(response);
  }

  public static async listPosRegisters(
    token: string,
    tenantId: string,
    branchId: string
  ): Promise<PosRegisterSummary[]> {
    const query = new URLSearchParams({ tenantId, branchId });
    const response = await fetch(`${this.baseUrl}/pos/registers?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin'
    });
    const data = await this.readResponse<{ registers: PosRegisterSummary[] }>(response);
    return data.registers;
  }

  public static async createPosRegister(
    token: string,
    input: { tenantId: string; branchId: string; name: string }
  ): Promise<{ id: string; name: string }> {
    const response = await fetch(`${this.baseUrl}/pos/registers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ register: { id: string; name: string } }>(response);
    return data.register;
  }

  public static async openPosRegister(
    token: string,
    registerId: string,
    input: { tenantId: string; branchId: string; openingFloatMinor: number }
  ): Promise<{ id: string; registerId: string; branchId: string; openingFloatMinor: number }> {
    const response = await fetch(`${this.baseUrl}/pos/registers/${encodeURIComponent(registerId)}/open`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ registerSession: {
      id: string; registerId: string; branchId: string; openingFloatMinor: number;
    } }>(response);
    return data.registerSession;
  }

  public static async getPosCatalog(
    token: string,
    tenantId: string,
    branchId: string,
    registerSessionId: string
  ): Promise<PosCatalogItem[]> {
    const query = new URLSearchParams({ tenantId, branchId, registerSessionId });
    const response = await fetch(`${this.baseUrl}/pos/catalog?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin'
    });
    const data = await this.readResponse<{ items: PosCatalogItem[] }>(response);
    return data.items;
  }

  public static async getPosSettings(
    token: string,
    tenantId: string,
    branchId: string
  ): Promise<PosSettings> {
    const query = new URLSearchParams({ tenantId, branchId });
    const response = await fetch(`${this.baseUrl}/pos/settings?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin'
    });
    const data = await this.readResponse<{ settings: PosSettings }>(response);
    return data.settings;
  }

  /** Owner/admin only; the server re-checks the PIN session role. */
  public static async updatePosSettings(
    token: string,
    input: PosSettingsUpdate
  ): Promise<PosSettings> {
    const response = await fetch(`${this.baseUrl}/pos/settings`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ settings: PosSettings }>(response);
    return data.settings;
  }

  public static async getPosRegisterCashSummary(
    token: string,
    registerSessionId: string,
    tenantId: string,
    branchId: string
  ): Promise<{ summary: PosRegisterCashSummary; movements: PosCashMovement[] }> {
    const query = new URLSearchParams({ tenantId, branchId });
    const response = await fetch(
      `${this.baseUrl}/pos/register-sessions/${encodeURIComponent(registerSessionId)}/summary?${query}`,
      { headers: { Authorization: `Bearer ${token}` }, credentials: 'same-origin' }
    );
    return this.readResponse<{ summary: PosRegisterCashSummary; movements: PosCashMovement[] }>(response);
  }

  public static async postPosSale(
    token: string,
    input: PosSalePostInput,
    overrideToken?: string
  ): Promise<{ replayed: boolean; sale: PosSaleResult }> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    if (overrideToken) headers['x-pos-manager-override'] = overrideToken;
    const response = await fetch(`${this.baseUrl}/pos/sales`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<{ replayed: boolean; sale: PosSaleResult }>(response);
  }

  public static async getPosSale(
    token: string,
    saleId: string,
    tenantId: string,
    branchId: string,
    registerSessionId: string
  ): Promise<PosSaleDetail> {
    const query = new URLSearchParams({ tenantId, branchId, registerSessionId });
    const response = await fetch(`${this.baseUrl}/pos/sales/${encodeURIComponent(saleId)}?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin'
    });
    return this.readResponse<{ sale: PosSaleDetail }>(response).then(data => data.sale);
  }

  public static async postPosRefund(
    token: string,
    input: PosRefundInput,
    overrideToken?: string
  ): Promise<PosRefundResult> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    if (overrideToken) headers['x-pos-manager-override'] = overrideToken;
    const response = await fetch(`${this.baseUrl}/pos/refunds`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<{ refund: PosRefundResult }>(response).then(data => data.refund);
  }

  public static async postPosCashMovement(token: string, input: PosCashMovementInput): Promise<PosCashMovementResult> {
    const response = await fetch(`${this.baseUrl}/pos/cash-movements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<PosCashMovementResult>(response);
  }

  public static async createPosManagerOverride(token: string, input: PosManagerOverrideInput): Promise<PosManagerOverrideResult> {
    const response = await fetch(`${this.baseUrl}/pos/manager-override`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<PosManagerOverrideResult>(response);
  }

  public static async closePosRegister(token: string, sessionId: string, input: PosCloseRegisterInput): Promise<PosCloseRegisterResult> {
    const response = await fetch(`${this.baseUrl}/pos/register-sessions/${encodeURIComponent(sessionId)}/close`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    return this.readResponse<PosCloseRegisterResult>(response);
  }

  public static async getEmployees(tenantId: string): Promise<Employee[]> {
    const response = await fetch(`${this.baseUrl}/workforce/employees?tenantId=${encodeURIComponent(tenantId)}`, {
      credentials: 'same-origin'
    });
    const data = await this.readResponse<{ employees: Array<Employee & {
      payType?: 'hourly' | 'salary';
      payRateMinor?: number;
      payPeriod?: string;
      currency?: string;
    }> }>(response);
    return data.employees.map(employee => ({ ...employee, pin: '' }));
  }

  public static async createEmployee(input: {
    tenantId: string;
    name: string;
    role: Exclude<UserRole, 'admin' | 'superadmin'>;
    pin: string;
    payType: 'hourly' | 'salary';
    payRateMinor: number;
    payPeriod: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
    currency: string;
    email?: string;
  }): Promise<Employee> {
    const response = await fetch(`${this.baseUrl}/workforce/employees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ employee: Employee }>(response);
    return { ...data.employee, pin: '' };
  }

  /**
   * Requests (or re-requests) the work-email verification link for a team
   * member. Owner and Manager only â€” the API answers 403 for employees.
   */
  public static async sendEmployeeVerification(
    tenantId: string,
    employeeId: string,
    email?: string
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, ...(email ? { email } : {}) })
    });
    await this.readResponse(response);
  }

  public static async getEmployeeVerification(
    tenantId: string,
    employeeId: string
  ): Promise<EmployeeVerification | null> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(
      `${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/verification?${query}`,
      { credentials: 'same-origin' }
    );
    const data = await this.readResponse<{ verification: EmployeeVerification | null }>(response);
    return data.verification;
  }

  public static async updateEmployee(
    tenantId: string,
    employeeId: string,
    updates: {
      name?: string;
      active?: boolean;
      payType?: 'hourly' | 'salary';
      payRateMinor?: number;
      payPeriod?: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
      currency?: string;
    }
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...updates, tenantId })
    });
    await this.readResponse(response);
  }

  public static async getMyTime(): Promise<WorkforceTimeEntry | null> {
    const response = await fetch(`${this.baseUrl}/workforce/my-time`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entry: WorkforceTimeEntry | null }>(response);
    return data.entry;
  }

  public static async recordClockAction(input: {
    tenantId: string;
    action: 'clock_in' | 'clock_out' | 'start_break' | 'end_break';
    lat?: number;
    lng?: number;
  }): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/clock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    await this.readResponse(response);
  }

  public static async getTimeEntries(tenantId: string, from: string, to: string): Promise<WorkforceTimeEntry[]> {
    const query = new URLSearchParams({ tenantId, from, to });
    const response = await fetch(`${this.baseUrl}/workforce/time-entries?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entries: WorkforceTimeEntry[] }>(response);
    return data.entries;
  }

  public static async approveTimeEntry(
    tenantId: string,
    entryId: string,
    decision: 'approved' | 'rejected'
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/timesheets/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, entryId, decision })
    });
    await this.readResponse(response);
  }

  public static async requestOvertime(tenantId: string, minutes: number): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/overtime/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, minutes })
    });
    await this.readResponse(response);
  }

  public static async reviewOvertime(
    tenantId: string,
    entryId: string,
    decision: 'approved' | 'rejected'
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/overtime/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, entryId, decision })
    });
    await this.readResponse(response);
  }

  public static async correctTimeEntry(input: {
    tenantId: string;
    entryId: string;
    clockIn: string;
    clockOut: string;
    breakMinutes: number;
    reason: string;
  }): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/time-entries/${encodeURIComponent(input.entryId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    await this.readResponse(response);
  }

  public static async exportPayroll(tenantId: string, from: string, to: string): Promise<string> {
    const query = new URLSearchParams({ tenantId, from, to });
    const response = await fetch(`${this.baseUrl}/workforce/payroll/export?${query}`, {
      credentials: 'same-origin'
    });
    if (!response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      throw this.toError(body, response.status);
    }
    return response.text();
  }

  public static async getEntitlements(tenantId: string): Promise<TenantEntitlements> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/tenant/entitlements?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entitlements: TenantEntitlements }>(response);
    return data.entitlements;
  }

  public static async getTenantBilling(tenantId: string): Promise<TenantBilling> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/tenant/billing?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ billing: TenantBilling }>(response);
    return data.billing;
  }

  public static async activateLicenseCode(code: string): Promise<{ planId: string; paidUntil: string }> {
    const response = await fetch(`${this.baseUrl}/tenant/activate-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ code })
    });
    return this.readResponse<{ planId: string; paidUntil: string }>(response);
  }

  public static async requestRenewal(planId: string, termMonths: number, note?: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/tenant/renewal-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ planId, termMonths, note })
    });
    await this.readResponse<{ success: boolean }>(response);
  }

  public static async submitSupportTicket(input: {
    category: string;
    subject: string;
    message: string;
    locale: string;
    appVersion?: string;
    branch?: string;
  }): Promise<{ ticketNumber: string; emailSent: boolean }> {
    const response = await fetch(`${this.baseUrl}/support/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ ticket: { ticketNumber: string }; emailSent: boolean }>(response);
    return { ticketNumber: data.ticket.ticketNumber, emailSent: data.emailSent };
  }

  public static async getSupportTickets(): Promise<{ tickets: SupportTicket[]; supportEmail: string }> {
    const response = await fetch(`${this.baseUrl}/support/tickets`, { credentials: 'same-origin' });
    return this.readResponse<{ tickets: SupportTicket[]; supportEmail: string }>(response);
  }

  public static async replyToSupportTicket(ticketId: string, body: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/support/tickets/${encodeURIComponent(ticketId)}/replies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ body })
    });
    await this.readResponse<{ success: boolean }>(response);
  }

  public static async getLicenseCodes(): Promise<LicenseCodeRecord[]> {
    const response = await fetch(`${this.baseUrl}/superadmin/license-codes`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ codes: LicenseCodeRecord[] }>(response);
    return data.codes;
  }

  public static async createLicenseCode(input: {
    tenantId: string;
    planId: string;
    termMonths: number;
    expiresInDays: number;
    sendEmail: boolean;
    note?: string;
  }): Promise<{ code: string; hint: string; expiresAt: string; amountMinor: number; currency: string; emailSent: boolean }> {
    const response = await fetch(`${this.baseUrl}/superadmin/license-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ code: { code: string; hint: string; expiresAt: string; amountMinor: number; currency: string; emailSent: boolean } }>(response);
    return data.code;
  }

  public static async revokeLicenseCode(codeId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/superadmin/license-codes/${encodeURIComponent(codeId)}/revoke`, {
      method: 'POST',
      credentials: 'same-origin'
    });
    await this.readResponse<{ success: boolean }>(response);
  }

  public static async getRenewalRequests(): Promise<RenewalRequestRecord[]> {
    const response = await fetch(`${this.baseUrl}/superadmin/renewal-requests`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ requests: RenewalRequestRecord[] }>(response);
    return data.requests;
  }

  public static async resolveRenewalRequest(
    requestId: string,
    status: 'approved' | 'rejected'
  ): Promise<{ code?: string; emailSent?: boolean }> {
    const response = await fetch(`${this.baseUrl}/superadmin/renewal-requests/${encodeURIComponent(requestId)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ status })
    });
    return this.readResponse<{ code?: string; emailSent?: boolean }>(response);
  }

  public static async getSupportInbox(): Promise<SupportTicket[]> {
    const response = await fetch(`${this.baseUrl}/superadmin/support-tickets`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ tickets: SupportTicket[] }>(response);
    return data.tickets;
  }

  public static async replySupportTicket(ticketId: string, body: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/superadmin/support-tickets/${encodeURIComponent(ticketId)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ body })
    });
    await this.readResponse<{ success: boolean }>(response);
  }

  public static async setSupportTicketStatus(ticketId: string, status: 'open' | 'replied' | 'closed'): Promise<void> {
    const response = await fetch(`${this.baseUrl}/superadmin/support-tickets/${encodeURIComponent(ticketId)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ status })
    });
    await this.readResponse<{ success: boolean }>(response);
  }

  public static async getInvites(tenantId: string): Promise<EmployeeInvite[]> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/workforce/invites?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ invites: EmployeeInvite[] }>(response);
    return data.invites;
  }

  public static async createInvite(input: {
    tenantId: string;
    employeeId?: string;
    name?: string;
    role?: Exclude<UserRole, 'superadmin'>;
    pin?: string;
  }): Promise<CreatedInvite> {
    const response = await fetch(`${this.baseUrl}/workforce/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ invite: CreatedInvite }>(response);
    return data.invite;
  }

  public static async revokeInvite(tenantId: string, inviteId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    await this.readResponse(response);
  }

  public static async regenerateInvite(tenantId: string, inviteId: string): Promise<CreatedInvite> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    const data = await this.readResponse<{ invite: CreatedInvite }>(response);
    return data.invite;
  }

  public static async deleteInvite(tenantId: string, inviteId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    await this.readResponse(response);
  }

  public static async resetEmployeePin(tenantId: string, employeeId: string, pin: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, pin })
    });
    await this.readResponse(response);
  }

  public static async disableEmployeePin(tenantId: string, employeeId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, disable: true })
    });
    await this.readResponse(response);
  }

  public static async getInviteInfo(token: string): Promise<PublicInviteInfo> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}`);
    const data = await this.readResponse<{ invite: PublicInviteInfo }>(response);
    return data.invite;
  }

  public static async acceptInvite(token: string, pin: string): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async signInWithInvite(token: string, pin: string): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async getAuditLog(limit = 100): Promise<AdminAuditEntry[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    const response = await fetch(`${this.baseUrl}/superadmin/audit?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entries: AdminAuditEntry[] }>(response);
    return data.entries;
  }

  public static async signIn(
    email: string,
    password: string,
    pin?: string
  ): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password, pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async signInWithPin(
    tenantId: string,
    pin: string
  ): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/auth/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async getSession(): Promise<SessionUser | null> {
    const response = await fetch(`${this.baseUrl}/auth/me`, { credentials: 'same-origin' });
    if (response.status === 401) return null;
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async verifyEmail(token: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ token })
    });
    await this.readResponse(response);
  }

  public static async resendVerification(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}'
    });
    await this.readResponse(response);
  }

  public static async signOut(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}'
    });
    await this.readResponse(response);
  }

  public static async changePassword(currentPassword: string, newPassword: string, pin: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password: currentPassword, newPassword, pin })
    });
    await this.readResponse(response);
  }

  public static async getTurnstileSiteKey(): Promise<string | null> {
    const response = await fetch(`${this.baseUrl}/auth/config`);
    const data = await this.readResponse<{ turnstileSiteKey: string | null }>(response);
    return data.turnstileSiteKey;
  }

  public static async getAuthConfig(): Promise<{ turnstileSiteKey: string | null; googleClientId: string | null }> {
    const response = await fetch(`${this.baseUrl}/auth/config`);
    return this.readResponse<{ turnstileSiteKey: string | null; googleClientId: string | null }>(response);
  }

  public static async forgotPassword(email: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email })
    });
    await this.readResponse(response);
  }

  public static async resetPassword(token: string, newPassword: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ token, newPassword })
    });
    await this.readResponse(response);
  }

  public static async signInWithGoogle(credential: string): Promise<
    SessionUser | { needsRegistration: true; email: string; name: string; googleId: string }
  > {
    const response = await fetch(`${this.baseUrl}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ credential })
    });
    const data = await this.readResponse<
      { user: SessionUser; needsRegistration?: false } |
      { needsRegistration: true; email: string; name: string; googleId: string }
    >(response);
    if ('needsRegistration' in data && data.needsRegistration) {
      return { needsRegistration: true, email: data.email, name: data.name, googleId: data.googleId };
    }
    return (data as { user: SessionUser }).user;
  }

  public static async getPlans(): Promise<SubscriptionPlan[]> {
    const response = await fetch(`${this.baseUrl}/plans`);
    const data = await this.readResponse<{ plans: SubscriptionPlan[] }>(response);
    if (!Array.isArray(data.plans)) throw new LocalizedError('invalid_plan_list');
    return data.plans;
  }

  public static async getPublicContent(): Promise<PublicSiteContent> {
    const response = await fetch(`${this.baseUrl}/content`);
    const data = await this.readResponse<{ content: PublicSiteContent }>(response);
    return this.validatePublicSiteContent(data.content);
  }

  public static async getAdminContentDraft(): Promise<PublicSiteContent> {
    const response = await fetch(`${this.baseUrl}/content/draft`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ content: PublicSiteContent }>(response);
    return this.validatePublicSiteContent(data.content);
  }

  private static validatePublicSiteContent(content: PublicSiteContent): PublicSiteContent {
    if (!content || typeof content.brandName !== 'string' || typeof content.logoUrl !== 'string' ||
        typeof content.tagline !== 'string' || typeof content.heroEyebrow !== 'string' ||
        typeof content.headline !== 'string' || typeof content.description !== 'string' ||
        !Array.isArray(content.features) || !content.features.every(feature => typeof feature === 'string') ||
        typeof content.primaryCta !== 'string' || typeof content.pricingEyebrow !== 'string' ||
        typeof content.pricingHeadline !== 'string' || typeof content.pricingDescription !== 'string' ||
        typeof content.multiBranchEyebrow !== 'string' || typeof content.multiBranchHeadline !== 'string' ||
        typeof content.multiBranchDescription !== 'string' || typeof content.featuresEyebrow !== 'string' ||
        typeof content.featuresHeadline !== 'string' || typeof content.featuresDescription !== 'string' ||
        !Array.isArray(content.featureCards) ||
        !content.featureCards.every(card => card && typeof card.title === 'string' && typeof card.description === 'string') ||
        !Array.isArray(content.marketingMetrics) ||
        !content.marketingMetrics.every(metric => metric && typeof metric.value === 'string' && typeof metric.label === 'string') ||
        !Array.isArray(content.multiBranchBenefits) ||
        !content.multiBranchBenefits.every(benefit => benefit && typeof benefit.title === 'string' && typeof benefit.description === 'string') ||
        !content.branchPreview || typeof content.branchPreview !== 'object' ||
        !Object.values(content.branchPreview).every(value => typeof value === 'string') ||
        !content.pageLabels || typeof content.pageLabels !== 'object' ||
        !Object.values(content.pageLabels).every(value => typeof value === 'string') ||
        typeof content.footerTagline !== 'string' || typeof content.trustBadge !== 'string') {
      throw new LocalizedError('invalid_public_content');
    }
    return content;
  }

  public static async getInventory(tenantId: string): Promise<StockItem[]> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/inventory?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ items: StockItem[] }>(response);
    if (!Array.isArray(data.items)) throw new LocalizedError('invalid_inventory_list');
    return data.items;
  }

  public static async saveInventory(
    tenantId: string,
    items: StockItem[],
    includedOperationIds: string[] = []
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/inventory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, items, operationIds: includedOperationIds })
    });
    await this.readResponse(response);
  }

  public static async updatePlan(plan: SubscriptionPlan, published = true): Promise<SubscriptionPlan> {
    const response = await fetch(`${this.baseUrl}/plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...plan, published })
    });
    const data = await this.readResponse<{ plan: SubscriptionPlan }>(response);
    return data.plan;
  }

  public static async createPlan(plan: SubscriptionPlan): Promise<SubscriptionPlan> {
    const response = await fetch(`${this.baseUrl}/plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(plan)
    });
    const data = await this.readResponse<{ plan: SubscriptionPlan }>(response);
    return data.plan;
  }

  public static async savePublicContent(content: PublicSiteContent, publish: boolean): Promise<void> {
    const response = await fetch(`${this.baseUrl}/content`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ content, publish })
    });
    await this.readResponse(response);
  }

  private static async readResponse<T = unknown>(response: Response): Promise<T> {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new LocalizedError('invalid_response');
    }
    if (!response.ok) throw this.toError(body, response.status);
    return body as T;
  }

  /**
   * Turns an API failure into a translatable error. The server sends a stable
   * code plus the values needed to render it, so the message follows the
   * reader's language.
   */
  private static toError(body: unknown, status: number): LocalizedError {
    const code = errorCodeFromBody(body);
    if (code) {
      const values = (body as { values?: TranslationValues } | null)?.values;
      return new LocalizedError(code, values);
    }
    return new LocalizedError('request_failed_status', { status });
  }

  public static async getTenants(): Promise<CafeTenant[]> {
    const response = await fetch(`${this.baseUrl}/tenants`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ tenants: CafeTenant[] }>(response);
    if (!Array.isArray(data.tenants)) throw new LocalizedError('invalid_tenant_list');
    StorageService.saveTenants(data.tenants);
    return data.tenants;
  }

  public static async lookupTenant(tenantId: string): Promise<CafeTenant> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/tenant/lookup?${query}`);
    const data = await this.readResponse<{ tenant: Omit<CafeTenant, 'adminEmail' | 'accessCode'> }>(response);
    return { ...data.tenant, adminEmail: '', accessCode: '' };
  }

  public static async registerTenant(payload: {
    name: string;
    ownerName: string;
    adminEmail: string;
    password: string;
    pin: string;
    turnstileToken: string;
    adminPhone?: string;
    city?: string;
    businessType?: BusinessType;
    planId: string;
    currency?: string;
    googleId?: string;
  }): Promise<{
    success: true;
    requiresVerification: boolean;
    tenant: CafeTenant;
    user?: { id: string; email: string; name: string; role: string; tenantId: string };
  }> {
    const response = await fetch(`${this.baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...payload, email: payload.adminEmail })
    });
    const data = await this.readResponse<{
      tenant: CafeTenant;
      user?: { id: string; email: string; name: string; role: string; tenantId: string };
      requiresVerification?: boolean;
    }>(response);
    if (!data.tenant) throw new LocalizedError('incomplete_registration');
    StorageService.saveTenants([data.tenant]);
    const requiresVerification = Boolean(data.requiresVerification);
    if (!requiresVerification && !data.user) {
      throw new LocalizedError('incomplete_registration');
    }
    return { success: true, requiresVerification, tenant: data.tenant, user: data.user };
  }

  public static async updateTenant(
    id: string,
    updates: Partial<CafeTenant>
  ): Promise<CafeTenant | null> {
    try {
      const res = await fetch(`${this.baseUrl}/tenants/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(updates)
      });
      if (res.ok) {
        const data = await res.json();
        if (data.tenant) {
          const tenants = StorageService.getTenants().map(t => (t.id === id ? data.tenant : t));
          StorageService.saveTenants(tenants);
          return data.tenant;
        }
        await this.readResponse(res);
      }
    } catch (error) {
      if (!import.meta.env.DEV) throw error;
    }

    if (!import.meta.env.DEV) throw new LocalizedError('tenant_updates_disabled');

    // Development-only preview update.
    const tenants = StorageService.getTenants().map(t => {
      if (t.id === id) {
        return { ...t, ...updates };
      }
      return t;
    });
    StorageService.saveTenants(tenants);
    return tenants.find(t => t.id === id) || null;
  }
}

