export type PosReceiptSource = 'online-sale-created' | 'offline-sale-queued' | 'historical-receipt';

export interface PosAutoPrintRequest {
  enabled: boolean;
  source: PosReceiptSource;
  receiptId: string;
  requestedSaleId: string;
  alreadyPrinted?: boolean;
}

/**
 * Restrict automatic printing to the exact receipt created by an online sale.
 * The caller still waits for the receipt DOM and guards duplicate effects.
 */
export function shouldAutoPrintReceipt(request: PosAutoPrintRequest): boolean {
  return request.enabled
    && request.source === 'online-sale-created'
    && request.alreadyPrinted !== true
    && request.receiptId.length > 0
    && request.receiptId === request.requestedSaleId;
}
