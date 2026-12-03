import type { PosSalePostInput, PosSettings } from '../services/apiService';

export type ReceiptPaper = '58mm' | '80mm' | 'a4';

export interface ReceiptLine {
  name: string;
  quantityMilli: number;
  totalMinor: number;
  taxMinor: number;
  taxRateBps: number;
}

export interface ReceiptDiscount {
  kind: 'percent' | 'amount';
  reason: string;
  approvedByName?: string;
}

export interface ReceiptPayment {
  method: string;
  amountMinor: number;
  changeMinor: number;
}

export interface ReceiptVoidedLine {
  itemName: string;
  reason: string;
  by: string;
  at: string;
}

export interface ReceiptSnapshot {
  saleId: string;
  createdAt: string;
  currency: string;
  lines: ReceiptLine[];
  subtotalMinor: number;
  taxMinor: number;
  discountMinor: number;
  totalMinor: number;
  discount: ReceiptDiscount | null;
  payments: ReceiptPayment[];
  changeMinor: number;
  voidedLines: ReceiptVoidedLine[];
}

export interface ReceiptRefund {
  id: string;
  amountMinor: number;
  taxMinor: number;
}

/** A receipt captured before a sale leaves the device, online or offline. */
export interface PosLocalReceipt {
  schemaVersion: 1;
  /** The client sale id; replay-safe even before the server assigns an id. */
  id: string;
  scope: string;
  status: 'pending' | 'synced';
  createdAt: string;
  canonicalSaleId?: string;
  receipt: ReceiptSnapshot;
}

export type PosPaymentMethod = 'cash' | 'card' | 'other' | 'store_credit';

export interface PosHeldCartLine {
  id: string;
  itemId: string;
  quantityMilli: number;
  priceOverrideMinor: number | null;
  note: string | null;
}

export interface PosHeldCartPayment {
  id: string;
  method: PosPaymentMethod;
  amount: string;
}

export interface PosHeldCartDiscount {
  kind: 'percent' | 'amount';
  /** Percent discounts are stored as basis points. */
  rateBps: number | null;
  /** Amount discounts are stored as integer minor units. */
  amountMinor: number | null;
  reason: string;
  /** Short-lived manager approval evidence; never persisted with a held cart. */
  overrideToken?: string;
  approvedByName?: string;
}

/** Durable till cart. Manager override tokens are stripped before storage. */
export interface PosHeldCart {
  schemaVersion: 1;
  id: string;
  createdAt: string;
  itemCount: number;
  totalMinor: number;
  lines: PosHeldCartLine[];
  payments: PosHeldCartPayment[];
  discount: PosHeldCartDiscount | null;
}

export type ZReportPaper = 'a4' | '80mm';

export interface ZReportMovement {
  type: 'pay_in' | 'pay_out';
  amountMinor: number;
  reason: string;
  createdAt: string;
  actorName: string;
}

export interface ZReportApproval {
  permission: string;
  reason: string;
  createdAt: string;
  approverName: string;
}

export interface ZReportTaxRate {
  rateBps: number;
  netMinor: number;
  taxMinor: number;
}

/** Everything printed on the closing report, in integer minor units. */
export interface ZReport {
  registerSessionId: string;
  branchName: string;
  registerName: string;
  openedByName: string;
  closedByName: string;
  openedAt: string;
  closedAt: string | null;
  blindCount: boolean;
  saleCount: number;
  salesTotalMinor: number;
  salesTaxMinor: number;
  discountMinor: number;
  refundCount: number;
  refundTotalMinor: number;
  refundTaxMinor: number;
  netSalesMinor: number;
  cashSalesMinor: number;
  cardSalesMinor: number;
  otherSalesMinor: number;
  cashRefundsMinor: number;
  openingFloatMinor: number;
  payInTotalMinor: number;
  payOutTotalMinor: number;
  expectedCashMinor: number | null;
  countedCashMinor: number;
  overShortMinor: number;
  taxByRate: ZReportTaxRate[];
  movements: ZReportMovement[];
  approvals: ZReportApproval[];
}

export interface PosDashboardSeller {
  itemId: string;
  name: string;
  quantityMilli: number;
  totalMinor: number;
}

export interface PosDashboardHour {
  hour: number;
  saleCount: number;
  totalMinor: number;
}

export interface PosDashboardOpenRegister {
  registerId: string;
  registerName: string;
  openedBy: string;
  openedAt: string;
}

export interface PosDashboardCashierPerformance {
  cashierId: string;
  cashierName: string;
  saleCount: number;
  totalMinor: number;
}

export interface PosDashboardInventoryAlert {
  itemId: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  stock: number;
  minLevel: number | null;
  expiryDate: string | null;
}

/** Operational dashboard payload. All money fields are integer minor units. */
export interface PosDashboardOperational {
  kind: 'operational' | 'manager';
  date: string;
  timeZone: string;
  generatedAt: string;
  revenueTodayMinor: number;
  revenueYesterdayMinor: number;
  transactionCountToday: number;
  averageBasketMinor: number;
  taxCollectedTodayMinor: number;
  refundCountToday: number;
  refundTotalTodayMinor: number;
  voidCountToday: number;
  voidTotalTodayMinor: number;
  cashInTodayMinor: number;
  cashOutTodayMinor: number;
  lowStockItems: number;
  lowStockAlerts: PosDashboardInventoryAlert[];
  expiringSoonAlerts: PosDashboardInventoryAlert[];
  sellerWindowDays: number;
  /** Present only when real expiry data exists. */
  expiringSoonItems?: number;
  openRegisters: PosDashboardOpenRegister[];
  topSellers: PosDashboardSeller[];
  slowSellers: PosDashboardSeller[];
  salesByHour: PosDashboardHour[];
  /** Present only when the ledger has needs-review rows (TASK 7 is not built yet). */
  pendingReviewCount?: number;
}

/** Owner/admin/manager payload: everything operational plus cashier performance. */
export interface PosDashboardManager extends PosDashboardOperational {
  kind: 'manager';
  cashierPerformance: PosDashboardCashierPerformance[];
}

/** Cashier payload deliberately contains no shop revenue, cost or profit fields. */
export interface PosDashboardCashier {
  kind: 'cashier';
  date: string;
  timeZone: string;
  generatedAt: string;
  mySaleCount: number;
  mySaleTotalMinor: number;
}

export type PosDashboardData =
  | PosDashboardManager
  | PosDashboardOperational
  | PosDashboardCashier;

export interface PosSalesHistoryFilters {
  from?: string;
  to?: string;
  search?: string;
  cashierId?: string;
  registerId?: string;
  paymentMethod?: string;
  refunded?: boolean;
  voided?: boolean;
  page?: number;
  pageSize?: number;
}

export interface PosSalesHistoryRow {
  id: string;
  receiptNo: string;
  createdAt: string;
  customer: string | null;
  cashierId: string;
  cashierName: string | null;
  registerId: string;
  registerName: string | null;
  itemCount: number;
  totalMinor: number;
  currency: string;
  refundedMinor: number;
  voided: number;
  paymentMethods: string | null;
}

export interface PosSalesHistoryData {
  rows: PosSalesHistoryRow[];
  total: number;
  totalMinor: number;
  page: number;
  pageSize: number;
  pages: number;
}

export interface PosSalesHistoryOptions {
  registers: Array<{ id: string; name: string }>;
  cashiers: Array<{ id: string; name: string }>;
}

export interface PosSalesHistoryReceiptView extends ReceiptSnapshot {
  customer: string | null;
  cashierName: string | null;
  registerName: string | null;
  refundedMinor: number;
  refundedTaxMinor: number;
  voidedLines: ReceiptVoidedLine[];
}

export interface PosSalesHistoryDetail {
  id: string;
  receiptNo: string;
  createdAt: string;
  customer: string | null;
  cashierId: string;
  cashierName: string | null;
  registerId: string;
  registerName: string | null;
  refundedMinor: number;
  refundedTaxMinor: number;
  reprintCount: number;
  receipt: PosSalesHistoryReceiptView;
}

export interface PosSalesHistoryExport {
  rows: PosSalesHistoryRow[];
  total: number;
  totalMinor: number;
  generatedAt: string;
}

/** Durable till outbox. Never persist a bearer token in this record. */
export type PosOutboxStatus =
  | 'pending'
  | 'syncing'
  | 'failed'
  | 'needs_review'
  | 'needs_reauth';

export interface PosOutboxAuthMeta {
  cashierId: string;
  cashierName: string;
  role: string;
  tokenExpiresAt: string;
}

export interface PosOutboxApprovalMeta {
  permission: 'pos.discount' | 'pos.price.override';
  reason: string;
  approvedByName?: string;
  /** The server approval token is short-lived and is deliberately not stored. */
  requiresReapprovalOnReconnect: true;
}

export interface PosOutboxPriceSnapshot {
  itemId: string;
  sellPriceMinor: number | null;
  taxRateBps: number;
  taxInclusive: boolean;
}

export interface PosOutboxEntry {
  schemaVersion: 1;
  /** Local outbox id. The canonical sale id is `clientSaleId`. */
  id: string;
  clientSaleId: string;
  tenantId: string;
  branchId: string;
  registerId: string;
  registerSessionId: string;
  deviceId: string;
  deviceSequence: number;
  /** Immutable after the first submit attempt; changing it breaks replay safety. */
  input: PosSalePostInput;
  createdAt: string;
  status: PosOutboxStatus;
  error?: string;
  errorCode?: string;
  retryCount: number;
  auth: PosOutboxAuthMeta;
  approval?: PosOutboxApprovalMeta;
  pricing: PosOutboxPriceSnapshot[];
}

export interface PosOfflineCache {
  registerSessionId: string;
  catalog: Array<{
    id: string;
    name: string;
    nameEn?: string;
    nameAr?: string;
    brand?: string;
    category: string;
    unit: string;
    currentStock: number;
    sku?: string;
    barcode?: string;
    barcodes?: string[];
    sellPriceMinor: number | null;
    taxRateBps: number;
    taxInclusive: boolean;
  }>;
  settings: PosSettings | null;
  capturedAt: string;
}
