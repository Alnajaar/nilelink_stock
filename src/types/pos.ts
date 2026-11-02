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
