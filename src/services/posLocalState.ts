/**
 * Durable local-only till state: held carts and receipt snapshots.
 *
 * These records never reach D1. IndexedDB is canonical and localStorage is a
 * fallback mirror for private/restricted browser modes where IndexedDB opens
 * but writes may be rolled back. Manager override tokens are stripped before
 * anything is written.
 */
import type {
  PosHeldCart,
  PosHeldCartDiscount,
  PosLocalReceipt
} from '../types/pos';
import { IndexedDBService } from './indexedDBService';

export const MAX_HELD_CARTS = 20;
export const MAX_LOCAL_RECEIPTS = 50;

const HELD_PREFIX = 'nilelink.pos.held.';
const RECEIPT_PREFIX = 'nilelink.pos.receipts.';
const SCHEMA_VERSION = 1 as const;

function heldKey(scope: string): string {
  return `${HELD_PREFIX}${scope}`;
}

function receiptKey(scope: string): string {
  return `${RECEIPT_PREFIX}${scope}`;
}

function readStorage<T>(key: string): unknown {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStorage<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be disabled; IndexedDB remains the durable copy.
  }
}

function safeDiscount(value: unknown): PosHeldCartDiscount | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<PosHeldCartDiscount>;
  if (candidate.kind !== 'percent' && candidate.kind !== 'amount') return null;
  const discount: PosHeldCartDiscount = {
    kind: candidate.kind,
    rateBps: typeof candidate.rateBps === 'number' ? candidate.rateBps : null,
    amountMinor: typeof candidate.amountMinor === 'number' ? candidate.amountMinor : null,
    reason: typeof candidate.reason === 'string' ? candidate.reason : ''
  };
  if (typeof candidate.approvedByName === 'string') {
    discount.approvedByName = candidate.approvedByName;
  }
  return discount;
}

/** Removes short-lived manager approval evidence before persistence. */
export function sanitizeHeldCarts(value: unknown): PosHeldCart[] {
  if (!Array.isArray(value)) return [];
  const carts: PosHeldCart[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<PosHeldCart>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.createdAt !== 'string' ||
      !Array.isArray(candidate.lines) ||
      !Array.isArray(candidate.payments)
    ) {
      continue;
    }
    carts.push({
      schemaVersion: SCHEMA_VERSION,
      id: candidate.id,
      createdAt: candidate.createdAt,
      itemCount: typeof candidate.itemCount === 'number'
        ? candidate.itemCount
        : candidate.lines.length,
      totalMinor: typeof candidate.totalMinor === 'number' ? candidate.totalMinor : 0,
      lines: candidate.lines as PosHeldCart['lines'],
      payments: candidate.payments as PosHeldCart['payments'],
      discount: safeDiscount(candidate.discount)
    });
  }
  return carts.slice(0, MAX_HELD_CARTS);
}

export function heldCartContainsOverrideToken(cart: PosHeldCart): boolean {
  return JSON.stringify(cart).includes('overrideToken');
}

export function sortLocalReceipts(receipts: PosLocalReceipt[]): PosLocalReceipt[] {
  return [...receipts].sort((a, b) => {
    const byDate = b.createdAt.localeCompare(a.createdAt);
    return byDate !== 0 ? byDate : b.id.localeCompare(a.id);
  });
}

export function sanitizeLocalReceipts(value: unknown, scope?: string): PosLocalReceipt[] {
  if (!Array.isArray(value)) return [];
  const receipts: PosLocalReceipt[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<PosLocalReceipt>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.createdAt !== 'string' ||
      !candidate.receipt ||
      typeof candidate.receipt !== 'object'
    ) {
      continue;
    }
    const record: PosLocalReceipt = {
      schemaVersion: SCHEMA_VERSION,
      id: candidate.id,
      scope: typeof candidate.scope === 'string' ? candidate.scope : scope ?? '',
      status: candidate.status === 'synced' ? 'synced' : 'pending',
      createdAt: candidate.createdAt,
      receipt: candidate.receipt
    };
    if (typeof candidate.canonicalSaleId === 'string') {
      record.canonicalSaleId = candidate.canonicalSaleId;
    }
    receipts.push(record);
  }
  return sortLocalReceipts(receipts).slice(0, MAX_LOCAL_RECEIPTS);
}

export async function loadHeldCarts(scope: string): Promise<PosHeldCart[]> {
  const key = heldKey(scope);
  const durable = await IndexedDBService.getPosCache<unknown>(key);
  const source = Array.isArray(durable) && durable.length > 0
    ? durable
    : readStorage<unknown>(key);
  const carts = sanitizeHeldCarts(source);
  if (carts.length > 0) await IndexedDBService.savePosCache(key, carts);
  return carts;
}

export async function saveHeldCarts(scope: string, carts: PosHeldCart[]): Promise<void> {
  const normalized = sanitizeHeldCarts(carts);
  const key = heldKey(scope);
  writeStorage(key, normalized);
  await IndexedDBService.savePosCache(key, normalized);
}

export async function loadLocalReceipts(scope: string): Promise<PosLocalReceipt[]> {
  const key = receiptKey(scope);
  const durable = await IndexedDBService.getPosCache<unknown>(key);
  const source = Array.isArray(durable) && durable.length > 0
    ? durable
    : readStorage<unknown>(key);
  const receipts = sanitizeLocalReceipts(source, scope);
  if (receipts.length > 0) await IndexedDBService.savePosCache(key, receipts);
  return receipts;
}

async function persistLocalReceipts(
  scope: string,
  receipts: PosLocalReceipt[]
): Promise<void> {
  const normalized = sanitizeLocalReceipts(receipts, scope);
  const key = receiptKey(scope);
  writeStorage(key, normalized);
  await IndexedDBService.savePosCache(key, normalized);
}

export async function saveLocalReceipt(
  scope: string,
  record: PosLocalReceipt
): Promise<void> {
  const existing = await loadLocalReceipts(scope);
  await persistLocalReceipts(scope, [
    { ...record, scope },
    ...existing.filter(entry => entry.id !== record.id)
  ]);
}

export async function markLocalReceiptSynced(
  scope: string,
  clientSaleId: string,
  canonicalSaleId: string,
  createdAt?: string
): Promise<void> {
  const existing = await loadLocalReceipts(scope);
  await persistLocalReceipts(scope, existing.map(entry => entry.id === clientSaleId ? {
    ...entry,
    status: 'synced' as const,
    canonicalSaleId,
    receipt: {
      ...entry.receipt,
      ...(createdAt ? { createdAt } : {})
    }
  } : entry));
}
