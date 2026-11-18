import type { ReceiptPaper } from '../types/pos';

const STORAGE_KEY = 'nilelink.pos.receipt_paper';

const PAPERS: ReceiptPaper[] = ['58mm', '80mm', 'a4'];

/**
 * The paper this device prints on, when an operator has overridden the store
 * setting. `null` means "follow the tenant setting".
 */
export function loadReceiptPaper(): ReceiptPaper | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored && PAPERS.includes(stored as ReceiptPaper)) return stored as ReceiptPaper;
  } catch {
    // Private mode: fall through to the store default.
  }
  return null;
}

export function saveReceiptPaper(paper: ReceiptPaper): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, paper);
  } catch {
    // The choice stays in memory for this session.
  }
}

/** Drops the device override so the till follows the store setting again. */
export function clearReceiptPaper(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing persisted; the in-memory override is cleared by the caller.
  }
}

export { PAPERS as RECEIPT_PAPER_OPTIONS };
