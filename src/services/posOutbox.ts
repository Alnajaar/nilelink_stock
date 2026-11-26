import { LocalizedError } from '../i18n/errors';
import type { PosCashierSession } from './apiService';
import type { PosOutboxAuthMeta, PosOutboxEntry } from '../types/pos';
import { IndexedDBService } from './indexedDBService';

export const POS_OUTBOX_TAG = 'sync-pos-queue';
export const POS_SYNC_MESSAGE = 'TRIGGER_POS_SYNC';
export const LEGACY_POS_QUEUE_KEY = 'nilelink.pos.offline_queue';

const OUTBOX_STORAGE_PREFIX = 'nilelink.pos.outbox.';
const SCHEMA_VERSION = 1;

export interface PosSyncFailure {
  code: string;
  status: PosOutboxEntry['status'];
  retryable: boolean;
}

/** One till/device queue scope. Register sessions are kept as separate entries. */
export function posOutboxScope(
  tenantId: string,
  branchId: string,
  deviceId: string
): string {
  return `${tenantId}|${branchId}|${deviceId}`;
}

export function posOutboxStoragePrefix(
  tenantId: string,
  branchId: string,
  deviceId: string
): string {
  return `${OUTBOX_STORAGE_PREFIX}${tenantId}.${branchId}.${deviceId}.`;
}

export function sortPosOutboxEntries(entries: PosOutboxEntry[]): PosOutboxEntry[] {
  return [...entries].sort((a, b) => {
    if (a.deviceSequence !== b.deviceSequence) return a.deviceSequence - b.deviceSequence;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function normalizeEntry(value: unknown): PosOutboxEntry | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<PosOutboxEntry>;
  if (
    candidate.schemaVersion !== SCHEMA_VERSION ||
    typeof candidate.id !== 'string' ||
    typeof candidate.clientSaleId !== 'string' ||
    typeof candidate.tenantId !== 'string' ||
    typeof candidate.branchId !== 'string' ||
    typeof candidate.registerSessionId !== 'string' ||
    typeof candidate.deviceId !== 'string' ||
    typeof candidate.deviceSequence !== 'number' ||
    !candidate.input ||
    typeof candidate.input !== 'object'
  ) {
    return null;
  }
  return {
    ...candidate,
    status: candidate.status ?? 'pending',
    retryCount: candidate.retryCount ?? 0,
    createdAt: candidate.createdAt ?? new Date().toISOString(),
    pricing: candidate.pricing ?? [],
    auth: candidate.auth ?? {
      cashierId: '',
      cashierName: '',
      role: '',
      tokenExpiresAt: ''
    }
  } as PosOutboxEntry;
}

/**
 * Maps the old global localStorage queue into the scoped, durable outbox.
 * The old queue is removed only after its entries have been returned to the
 * caller, which then persists them.
 */
export function migrateLegacyPosOutbox(
  auth: PosOutboxAuthMeta | null,
  deviceId: string
): PosOutboxEntry[] {
  if (typeof window === 'undefined') return [];
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(LEGACY_POS_QUEUE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const migrated: PosOutboxEntry[] = [];
  for (const value of parsed) {
    const old = value as Record<string, unknown>;
    if (!old || typeof old.clientSaleId !== 'string' || typeof old.input !== 'object') continue;
    migrated.push({
      schemaVersion: SCHEMA_VERSION,
      id: typeof old.id === 'string' ? old.id : crypto.randomUUID(),
      clientSaleId: old.clientSaleId,
      tenantId: typeof old.tenantId === 'string' ? old.tenantId : '',
      branchId: typeof old.branchId === 'string' ? old.branchId : '',
      registerId: typeof old.registerId === 'string' ? old.registerId : '',
      registerSessionId: typeof old.registerSessionId === 'string' ? old.registerSessionId : '',
      deviceId: typeof old.deviceId === 'string' ? old.deviceId : deviceId,
      deviceSequence: typeof old.deviceSequence === 'number' ? old.deviceSequence : 0,
      input: old.input as PosOutboxEntry['input'],
      createdAt: typeof old.timestamp === 'string' ? old.timestamp : new Date().toISOString(),
      status: old.status === 'failed' ? 'failed' : 'pending',
      error: typeof old.error === 'string' ? old.error : undefined,
      retryCount: typeof old.retryCount === 'number' ? old.retryCount : 0,
      auth: auth ?? {
        cashierId: '',
        cashierName: '',
        role: '',
        tokenExpiresAt: ''
      },
      pricing: []
    });
  }

  try {
    window.localStorage.removeItem(LEGACY_POS_QUEUE_KEY);
  } catch {
    // Keep the old copy if storage is unavailable; the durable copy is canonical.
  }
  return sortPosOutboxEntries(migrated);
}

export function readPosOutboxFromStorage(storagePrefix: string): PosOutboxEntry[] {
  if (typeof window === 'undefined') return [];
  const entries: PosOutboxEntry[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key || !key.startsWith(storagePrefix)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      try {
        const entry = normalizeEntry(JSON.parse(raw));
        if (entry) entries.push(entry);
      } catch {
        // Ignore a corrupted mirror; IndexedDB remains the source of truth.
      }
    }
  } catch {
    return entries;
  }
  return sortPosOutboxEntries(entries);
}

export function writePosOutboxToStorage(
  storagePrefix: string,
  entries: PosOutboxEntry[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const wanted = new Set<string>();
    for (const entry of entries) {
      const key = `${storagePrefix}${entry.id}`;
      wanted.add(key);
      window.localStorage.setItem(key, JSON.stringify(entry));
    }
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(storagePrefix) && !wanted.has(key)) stale.push(key);
    }
    for (const key of stale) window.localStorage.removeItem(key);
  } catch {
    // Storage is unavailable (private mode/quota); IndexedDB is still attempted.
  }
}

/** IndexedDB is canonical; localStorage is a mirrored UI fallback. */
export async function loadPosOutbox(
  scopePrefix: string,
  storagePrefix: string
): Promise<PosOutboxEntry[]> {
  const durable = await IndexedDBService.getPosOutbox(scopePrefix);
  if (durable.length > 0) return sortPosOutboxEntries(durable);
  return readPosOutboxFromStorage(storagePrefix);
}

export async function savePosOutbox(
  scope: string,
  storagePrefix: string,
  entries: PosOutboxEntry[]
): Promise<void> {
  const sorted = sortPosOutboxEntries(entries);
  await IndexedDBService.replacePosOutbox(scope, sorted);
  writePosOutboxToStorage(storagePrefix, sorted);
}

const REAUTH_CODES = new Set([
  'pos_session_expired',
  'pos_session_invalid',
  'unauthorized',
  'authentication_required',
  'session_expired'
]);

const REVIEW_CODES = new Set([
  'pos_device_sequence_replayed',
  'pos_sale_replay_mismatch',
  'pos_total_mismatch',
  'pos_insufficient_stock',
  'pos_register_session_not_open',
  'pos_manager_approval_required',
  'pos_manager_approval_invalid',
  'pos_action_not_allowed'
]);

/** Classifies a failed post so one bad sale cannot silently block or skip the queue. */
export function classifyPosSyncError(error: unknown): PosSyncFailure {
  if (error instanceof LocalizedError) {
    const httpStatus = Number(error.values?.status ?? 0);
    if (REAUTH_CODES.has(error.code)) {
      return { code: error.code, status: 'needs_reauth', retryable: false };
    }
    if (REVIEW_CODES.has(error.code)) {
      return { code: error.code, status: 'needs_review', retryable: false };
    }
    if (error.code === 'request_failed_status') {
      if (httpStatus === 401) {
        return { code: 'pos_session_invalid', status: 'needs_reauth', retryable: false };
      }
      if (httpStatus >= 400 && httpStatus < 500) {
        return { code: error.code, status: 'needs_review', retryable: false };
      }
    }
    return { code: error.code, status: 'failed', retryable: httpStatus >= 500 };
  }

  const message = error instanceof Error ? error.message : String(error ?? '');
  if (
    /failed to fetch|networkerror|network error|load failed|timeout|timed out|fetch failed/i.test(message) ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return { code: 'pos_network_error', status: 'failed', retryable: true };
  }
  return { code: 'pos_sync_unknown', status: 'failed', retryable: true };
}

/** Queued sales are only posted by the cashier and register that created them. */
export function isSessionUsableForOutbox(
  session: PosCashierSession | null,
  registerSessionId: string,
  entry: PosOutboxEntry,
  now = Date.now()
): boolean {
  if (!session || !registerSessionId) return false;
  if (!entry.auth.cashierId || session.user.id !== entry.auth.cashierId) return false;
  if (session.user.branchId !== entry.branchId) return false;
  if (!entry.registerSessionId || registerSessionId !== entry.registerSessionId) return false;
  const expiresAt = Date.parse(session.expiresAt);
  if (Number.isFinite(expiresAt) && expiresAt <= now) return false;
  return true;
}

/** No bearer token may ever be written to the durable outbox. */
export function outboxContainsToken(entry: PosOutboxEntry): boolean {
  return JSON.stringify(entry).includes('"token"') || JSON.stringify(entry).includes('Bearer ');
}
