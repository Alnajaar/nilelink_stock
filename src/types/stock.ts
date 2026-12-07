import type { BusinessType } from '../businessTypes';

export type UserRole = 'superadmin' | 'admin' | 'manager' | 'teamlead' | 'cashier' | 'staff';

export interface Employee {
  id: string;
  name: string;
  pin: string;
  role: UserRole;
  active: boolean;
  payType?: 'hourly' | 'salary';
  payRateMinor?: number;
  payPeriod?: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
  currency?: string;
  permissions?: string[]; // e.g. ['take', 'stockin', 'waste', 'count', 'autoorder', 'team']
  lastLogin?: string;
  branchName?: string;
  /** Work email on the staff profile. Only Owner/Manager responses include it. */
  email?: string;
  emailVerified?: boolean;
  verificationSentAt?: string | null;
  verificationExpiresAt?: string | null;
  verificationError?: string | null;
}

export interface StockItem {
  id: string;
  name: string;
  nameEn?: string;
  nameAr?: string;
  category: string;
  brand?: string;
  unit: string;
  unitConversions?: Array<{ unit: string; baseQuantityMilli: number }>;
  openingStock: number;
  currentStock: number;
  minLevel: number;
  maxLevel: number;
  totalIn: number;
  totalOut: number;
  totalWaste: number;
  unitCost?: number;
  costMinor?: number;
  sellPriceMinor?: number;
  taxRateBps?: number;
  taxInclusive?: boolean;
  supplierId?: string;
  barcode?: string; // QR or Barcode value e.g. 'NL-MILK-01'
  barcodes?: string[];
  sku?: string;
  expiryTracked?: boolean;
  imageUrl?: string;
  archived?: boolean;
  lastUpdated: string;
}

export interface StockCategory {
  id: string;
  name: string;
  nameAr?: string;
  /** Normalised #RRGGBB accent used by the POS category filter and tiles. */
  color: string;
  imageUrl?: string;
  sortOrder: number;
  /** Category inferred from products until it is saved in the tenant category list. */
  legacy?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface StockOutLog {
  id: string;
  timestamp: string;
  itemName: string;
  category: string;
  qtyTaken: number;
  remainingAfter: number;
  takenBy: string;
  destination?: string; // 'Bar / Espresso Station' | 'Kitchen / Cook Line' | 'Bakery & Prep' | 'Dining Room'
  notes?: string;
}

export interface StockInLog {
  id: string;
  timestamp: string;
  itemName: string;
  category: string;
  qtyReceived: number;
  supplier: string;
  receivedBy: string;
  invoiceNo?: string;
  unitCost?: number;
}

export interface WasteLog {
  id: string;
  timestamp: string;
  itemName: string;
  category: string;
  qtyWasted: number;
  reason: string;
  recordedBy: string;
  estimatedLoss?: number;
  shift?: 'Morning' | 'Afternoon' | 'Night';
}

export interface BranchTransfer {
  id: string;
  transferNumber: string;
  timestamp: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  items: {
    itemId: string;
    itemName: string;
    category: string;
    unit: string;
    qtyTransferred: number;
    unitCost?: number;
  }[];
  totalUnits: number;
  totalValue: number;
  status: 'COMPLETED' | 'IN_TRANSIT' | 'CANCELLED';
  initiatedBy: string;
  receivedBy?: string;
  notes?: string;
}

export interface StockCountRecord {
  id: string;
  type: 'night' | 'week';
  date: string;
  itemName: string;
  systemQty: number;
  physicalQty: number;
  difference: number;
  countedBy: string;
  notes?: string;
}

export interface Supplier {
  id: string;
  name: string;
  category: string;
  contactPerson: string;
  phone: string;
  email: string;
  paymentTerms: string;
  deliveryDays: string;
  minimumOrder?: string;
}

export interface ShiftSchedule {
  id: string;
  name: string;
  startTime: string; // "HH:MM" 24h
  endTime: string; // "HH:MM" 24h
  days: string[]; // ['Mon','Tue',...]
  color?: string;
  active: boolean;
  employeeId?: string;
  employeeName?: string;
}

export type PurchaseOrderStatus =
  | 'Draft'
  | 'Sent'
  | 'Confirmed'
  | 'Partially received'
  | 'Received'
  | 'Cancelled';

export interface PurchaseOrderLine {
  itemId?: string;
  name: string;
  unit: string;
  qty: number;
  unitCost: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  subtotal: number;
  taxRate: number; // percentage, e.g. 5 for 5%
  taxAmount: number;
  total: number;
  currency?: string;
  createdAt: string;
  sentAt?: string;
  updatedAt: string;
  createdBy?: string;
  notes?: string;
}

export interface SupermarketCustomer {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  loyaltyNumber?: string | null;
  pointsBalance: number;
  creditBalanceMinor: number;
  notes?: string | null;
  active: number | boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupermarketPromotion {
  id: string;
  name: string;
  couponCode?: string | null;
  type: 'percentage' | 'fixed';
  valueMinor: number;
  startsAt?: string | null;
  endsAt?: string | null;
  active: number | boolean;
  usageLimit?: number | null;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupermarketExpense {
  id: string;
  category: string;
  description?: string | null;
  amountMinor: number;
  expenseDate: string;
  paymentMethod?: string | null;
  supplierId?: string | null;
  branchId?: string | null;
  recordedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupermarketSupplier {
  id: string;
  name: string;
  category: string;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  paymentTerms?: string | null;
  deliveryDays?: string | null;
  minimumOrder?: string | null;
  active: number | boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupermarketPurchaseOrderLine {
  id?: string;
  productId?: string | null;
  name: string;
  unit: string;
  quantity: number;
  unitCostMinor: number;
  receivedQuantity?: number;
}

export interface SupermarketPurchaseOrder {
  id: string;
  poNumber: string;
  supplierId?: string | null;
  branchId?: string | null;
  status: 'draft' | 'sent' | 'confirmed' | 'partially_received' | 'received' | 'cancelled';
  notes?: string | null;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  orderedAt?: string | null;
  expectedAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  lines?: SupermarketPurchaseOrderLine[];
}

export interface SupermarketBranchTransfer {
  id: string;
  transferNumber: string;
  fromBranchId: string;
  toBranchId: string;
  status: 'draft' | 'in_transit' | 'completed' | 'cancelled';
  notes?: string | null;
  initiatedBy?: string | null;
  receivedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  lines?: Array<{ id?: string; productId: string; quantity: number }>;
}

export interface SupermarketReportSummary {
  periodStart: string | null;
  periodEnd: string | null;
  salesMinor: number;
  saleCount: number;
  expenseMinor: number;
  expenseCount: number;
  customerCount: number;
  purchaseOrderCount: number;
  purchaseMinor: number;
}

export interface Entitlements {
  features: Record<string, boolean>;
  limits: Record<string, number>;
}

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';
export type AccessMode = 'full' | 'readonly';

export interface SubscriptionPlan {
  id: string;
  name: string;
  price: number;
  currency?: string;
  billingPeriod: 'monthly' | 'quarterly' | 'annual' | 'lifetime';
  maxTerminals: number;
  maxItems: number;
  maxBranches: number; // 1 for Solo, 2 for Pro, 10+ for Enterprise
  maxEmployees?: number;
  features: string[];
  entitlements?: Entitlements;
  description: string;
  popular?: boolean;
  badge?: string;
  idealFor?: string;
  termDiscounts?: Record<string, number>;
}

export interface BillingInvoice {
  id: string;
  amountMinor: number;
  currency: string;
  planId: string | null;
  termMonths: number | null;
  status: 'paid' | 'pending' | 'void';
  issuedAt: string;
  paidAt: string | null;
  note: string | null;
}

export interface LicenseCodeRecord {
  id: string;
  planId: string;
  termMonths: number;
  amountMinor: number;
  currency: string;
  codeHint?: string;
  issuedAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  tenantId?: string;
  tenantName?: string;
  planName?: string;
  emailedTo?: string | null;
}

export interface RenewalRequestRecord {
  id: string;
  planId: string;
  planName?: string;
  termMonths: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
  tenantId?: string;
  tenantName?: string;
  adminEmail?: string;
}

export interface TenantBilling {
  invoices: BillingInvoice[];
  codes: LicenseCodeRecord[];
  renewalRequests: RenewalRequestRecord[];
}

export interface SupportReply {
  id: string;
  authorRole: 'user' | 'platform';
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  category: string;
  subject: string;
  message: string;
  status: 'open' | 'replied' | 'closed';
  createdAt: string;
  updatedAt: string;
  replies: SupportReply[];
  tenantId?: string | null;
  tenantName?: string | null;
  name?: string;
  email?: string;
  locale?: string;
  appVersion?: string | null;
  role?: string | null;
  branch?: string | null;
}

export interface TenantEntitlements {
  tenantId: string;
  planId: string;
  planName: string;
  status: CafeTenant['status'];
  billingStatus: BillingStatus;
  mode: AccessMode;
  trialStart: string | null;
  trialEnd: string | null;
  paidUntil: string | null;
  daysLeft: number;
  grandfathered: boolean;
  entitlements: Entitlements;
  usage: { items: number; employees: number };
}

export interface EmployeeInvite {
  id: string;
  employeeId?: string | null;
  name: string;
  role: UserRole;
  expiresAt: string;
  requiresSetup: boolean;
  usedAt?: string | null;
  revoked: boolean;
  createdAt: string;
}

export interface AdminAuditEntry {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface TenantWelcome {
  title?: string;
  body?: string;
  imageUrl?: string;
  highlights?: string[];
}

export interface CafeTenant {
  id: string;
  name: string;
  adminEmail: string;
  adminPhone?: string;
  city?: string;
  businessType?: BusinessType;
  branchTypeOverrides?: Record<string, BusinessType>;
  plan: string;
  planId: string;
  accessCode?: string; // Development/demo access codes are not used by the production tenant API.
  specialLink?: string;
  paidUntil: string; // YYYY-MM-DD
  /** Empty string when the payload was redacted because the caller is not the business owner. */
  status: 'ACTIVE' | 'EXPIRED' | 'TRIAL' | 'SUSPENDED' | '';
  currency: string; // ISO 4217 code in production; demo data may use a display symbol.
  created: string;
  organizationId?: string; // Grouping for multi-branch organizations
  isMultiBranch?: boolean; // When true, owner can switch between branches in their group
  welcome?: TenantWelcome;
  trialStart?: string;
  trialEnd?: string;
  locationLat?: number | null;
  locationLng?: number | null;
  geofenceRadiusMeters?: number;
  requireLocationForShift?: boolean;
}

export interface LicenseInfo {
  cafeId: string;
  cafeName: string;
  ownerEmail: string;
  tier: 'Starter' | 'Pro' | 'Enterprise' | 'Lifetime';
  status: 'active' | 'warning' | 'expired' | 'revoked';
  expiryDate: string; // ISO date string
  daysLeft: number;
  warnDays: number;
  contact: string;
  signature?: string;
  features: {
    liveDashboard: boolean;
    autoOrder: boolean;
    wasteAnalytics: boolean;
    multiTerminal: boolean;
    barcodeScanner: boolean;
    whatsappOrders: boolean;
    excelImportExport: boolean;
  };
}

export type SyncActionType =
  | 'STOCK_OUT'
  | 'STOCK_IN'
  | 'WASTE'
  | 'STOCK_COUNT'
  | 'UPDATE_ITEM'
  | 'ADD_ITEM'
  | 'IMPORT_ITEMS'
  | 'BRANCH_TRANSFER';

export interface PendingSyncAction {
  id: string;
  cafeId: string;
  actionType: SyncActionType;
  payload: any;
  summary: string; // Human readable summary e.g. "Take to Bar: 4x Full Fat Fresh Milk"
  timestamp: string; // ISO string
  offlineTimestamp: number;
  retryCount: number;
  status: 'pending' | 'syncing' | 'synced' | 'failed';
  error?: string;
}

export type RiskLevel =
  | 'CRITICAL_DEPLETION' // Will hit 0 in < 48 hours
  | 'PREDICTED_LOW_SOON' // Above minLevel now, but ML predicts breach before next delivery
  | 'AT_MINIMUM' // Already at or below minLevel
  | 'OPTIMAL' // Sufficient runway
  | 'OVERSTOCKED'; // In excess

export interface StockPrediction {
  itemId: string;
  itemName: string;
  category: string;
  unit: string;
  currentStock: number;
  minLevel: number;
  maxLevel: number;
  dailyBurnRate: number; // Consumption velocity (units/day)
  burnRateTrend: 'rising' | 'steady' | 'declining';
  trendPercentage: number; // e.g. +14%
  daysUntilZero: number; // Days until complete stockout
  daysUntilMinThreshold: number; // Days until reaching minLevel
  isPredictedLowBeforeMin: boolean; // Flag for early warning
  suggestedRestockQty: number; // Smart ML suggested order qty
  supplierLeadTimeDays: number;
  confidenceScore: number; // 0 - 100%
  riskLevel: RiskLevel;
  reorderUrgency: 'immediate' | 'soon' | 'normal' | 'low';
  forecasted7DayConsumption: number[];
  recommendationReason: string;
}

export type ShrinkageSeverity = 'critical' | 'warning' | 'overage' | 'normal';

export interface ShrinkageAuditItem {
  itemId: string;
  itemName: string;
  category: string;
  unit: string;
  unitCost: number;
  expectedStock: number; // Theoretical stock from logs (opening + in - out - waste)
  currentStock: number;  // Current system / physical recorded count
  varianceUnits: number; // currentStock - expectedStock (negative means missing/theft)
  variancePercent: number; // % deviation
  dollarImpact: number;  // Financial loss or surplus ($)
  severity: ShrinkageSeverity;
  suspectedTheft: boolean;
  unrecordedTakeAlert: boolean;
  probableCause: string;
  recommendedAction: string;
  lastCountDate?: string;
  historicalDailyBurn: number;
}

export interface InventoryAuditSummary {
  totalItemsAudited: number;
  flaggedItemsCount: number;
  criticalTheftRiskCount: number;
  warningDiscrepancyCount: number;
  reconciledCount: number;
  totalShrinkageLoss: number; // $ lost to negative variance
  totalSurplusValue: number; // $ gained from positive variance
  inventoryAccuracyRate: number; // % e.g. 94.2%
  overallRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  auditTimestamp: string;
}

export interface PushNotificationSettings {
  enabled: boolean;
  alertOnMinLevel: boolean;
  alertOnZeroStock: boolean;
  alertOnTheftFlag: boolean;
  browserPermission: NotificationPermission | 'unsupported';
  soundAlerts: boolean;
  quietHoursEnabled: boolean;
}

export interface PushNotificationLog {
  id: string;
  timestamp: string;
  title: string;
  body: string;
  type: 'CRITICAL_STOCK' | 'THEFT_ALERT' | 'EXPIRY_ALERT' | 'SYSTEM';
  itemId?: string;
  read: boolean;
}

export interface PDFReportOptions {
  reportType: 'INVENTORY_AUDIT' | 'STOCK_VALUATION' | 'PAYROLL_USAGE';
  cafeName: string;
  businessType?: BusinessType;
  branchName?: string;
  currency: string;
  taxRegistrationNumber?: string;
  startDate?: string;
  endDate?: string;
  auditorName: string;
  auditorRole: string;
  includeSignatures: boolean;
}
