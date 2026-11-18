import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban, Barcode, BellMinus, Camera, CreditCard, DollarSign, Factory, FolderKanban,
  History, Home, Lock, LogIn, Maximize2, Minimize2, Minus, Plus, Printer,
  ReceiptText, RotateCcw, ScanLine, Search, ShoppingCart,
  Trash2, X, Eye, EyeOff, Ticket, ShieldAlert, ArrowLeft, PlusCircle,
  PhoneCall, Mail, MessageCircle, ArrowRight, Clock, User, Wallet, Settings2
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { ProductSearchIndex } from '../services/productSearch';
import { StorageService } from '../services/storageService';
import {
  ApiService,
  PosCashierSession,
  PosCatalogItem,
  PosRegisterSummary,
  PosSaleDetail,
  PosSalePostInput,
  PosSaleResult,
  PosRefundInput,
  PosRefundResult,
  PosCashMovementInput,
  PosManagerOverrideInput,
  PosManagerOverrideResult,
  PosCloseRegisterInput,
  PosCloseRegisterResult,
  PosSettings,
  PosRegisterCashSummary,
  PosCashMovement
} from '../services/apiService';
import {
  calculateCartTotals,
  calculateRefundBreakdownMinor,
  calculateSaleLineTotals,
  discountExceedsLimit,
  formatMinorAmount,
  parseMinorAmount,
  parsePercentToBps
} from '../../shared/posMath';
import { CameraScannerModal } from './CameraScannerModal';
import { PosReceipt } from './PosReceipt';
import { PosSettingsPanel, type PosSettingsDraft } from './PosSettingsPanel';
import { PosCashDrawerPanel } from './PosCashDrawerPanel';
import { PosZReport } from './PosZReport';
import type { ReceiptPaper, ReceiptSnapshot, ZReport, ZReportPaper } from '../types/pos';
import { clearReceiptPaper, loadReceiptPaper, saveReceiptPaper } from '../services/receiptSettings';
import { normalizeRole } from '../services/permissions';
import { localizedProductName, translateCategory, translateUnit } from '../i18n/lookup';

type PaymentMethod = 'cash' | 'card' | 'other' | 'store_credit';

interface PaymentDraftLine {
  id: string;
  method: PaymentMethod;
  amount: string;
}

interface CartLine {
  id: string;
  itemId: string;
  quantityMilli: number;
  priceOverrideMinor: number | null;
  note: string | null;
}

interface HeldSale {
  id: string;
  createdAt: string;
  itemCount: number;
  totalMinor: number;
  lines: CartLine[];
  payments: PaymentDraftLine[];
  discount: AppliedCartDiscount | null;
}

interface AppliedCartDiscount {
  kind: 'percent' | 'amount';
  /** Percent discounts are stored as basis points. */
  rateBps: number | null;
  /** Amount discounts are stored as integer minor units. */
  amountMinor: number | null;
  reason: string;
  overrideToken?: string;
  approvedByName?: string;
}

interface DiscountDraft {
  kind: 'percent' | 'amount';
  value: string;
  reason: string;
  managerPin: string;
}

interface VoidDraft {
  lineId: string;
  reason: string;
}

interface VoidedLine {
  id: string;
  itemId: string;
  itemName: string;
  quantityMilli: number;
  reason: string;
  by: string;
  at: string;
}

interface PendingPosSale {
  id: string;
  clientSaleId: string;
  deviceId: string;
  deviceSequence: number;
  tenantId: string;
  branchId: string;
  registerSessionId: string;
  input: PosSalePostInput;
  timestamp: string;
  status: 'pending' | 'syncing' | 'failed';
  error?: string;
  retryCount: number;
}

const OFFLINE_QUEUE_KEY = 'nilelink.pos.offline_queue';

/** Parses "1", "0.5" or "0,25" into integer milli-quantities without floats. */
function parseQuantityMilli(value: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!match) return null;
  const milli = Number(match[1]) * 1_000 + Number((match[2] ?? '').padEnd(3, '0'));
  return Number.isSafeInteger(milli) && milli > 0 ? milli : null;
}

/** 1_500 -> "1.5", 2_000 -> "2". Quantities are milli-units, not money. */
function displayQuantity(milli: number): string {
  const whole = Math.trunc(milli / 1_000);
  const fraction = milli % 1_000;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(3, '0').replace(/0+$/, '')}`;
}

/** Client-side estimate of a refund, matching the server's breakdown maths. */
function estimateRefundMinor(lines: ReadonlyArray<{
  lineTotalMinor: number; lineTaxMinor: number; availableMilli: number; quantityMilli: number;
}>): number {
  let total = 0;
  for (const line of lines) {
    if (line.quantityMilli <= 0 || line.availableMilli <= 0) continue;
    const quantity = Math.min(line.quantityMilli, line.availableMilli);
    total += calculateRefundBreakdownMinor(
      line.lineTotalMinor, line.lineTaxMinor, line.availableMilli, 0, quantity
    ).amountMinor;
  }
  return total;
}

/** 1_250 -> "12.5", 1_000 -> "10". Used for the limit hint, not for money. */
function percentFromBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = bps % 100;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}`;
}

function getDeviceId(tenantId: string, branchId: string): string {
  const key = `nilelink.pos.device.${tenantId}.${branchId}`;
  try {
    const stored = window.localStorage.getItem(key);
    if (stored) return stored;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

export interface PosScreenProps {
  cafeName: string;
  tenantId: string;
  branchId: string;
  currency?: string;
  onExit?: () => void;
  canCreateProduct?: boolean;
  onCreateProduct?: (barcode: string) => void;
  onShowToast?: (message: string, type?: 'ok' | 'err') => void;
  userRole?: string | null;
  /** Reports the active PIN session so the shell can lock to that cashier. */
  onSessionRoleChange?: (role: string | null) => void;
}

export const PosScreen: React.FC<PosScreenProps> = ({
  cafeName,
  tenantId,
  branchId,
  currency = 'USD',
  onExit,
  canCreateProduct = false,
  onCreateProduct,
  onShowToast,
  userRole,
  onSessionRoleChange
}) => {
  const { t, language, formatCurrencyMinor } = useI18n();
  const searchRef = useRef<HTMLInputElement>(null);
  const scannerInputRef = useRef<HTMLInputElement>(null);

  // Auth / session state
  const [pin, setPin] = useState('');
  const [session, setSession] = useState<PosCashierSession | null>(null);
  const [registers, setRegisters] = useState<PosRegisterSummary[]>([]);
  const [registerSessionId, setRegisterSessionId] = useState('');

  // Catalog & cart
  const [catalog, setCatalog] = useState<PosCatalogItem[]>([]);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [heldSales, setHeldSales] = useState<HeldSale[]>([]);
  const [unknownBarcode, setUnknownBarcode] = useState('');

  // Register open/close (counting happens in the cash drawer panel)
  const [registerName, setRegisterName] = useState('Front Register');
  const [openingFloat, setOpeningFloat] = useState('0.00');

  // Payments
  const [paymentLines, setPaymentLines] = useState<PaymentDraftLine[]>([
    { id: crypto.randomUUID(), method: 'cash', amount: '' }
  ]);
  const [cardConfirmed, setCardConfirmed] = useState(false);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);

  // Refund
  const [isRefundOpen, setIsRefundOpen] = useState(false);
  const [refundSaleId, setRefundSaleId] = useState('');
  const [refundLines, setRefundLines] = useState<Array<{
    saleItemId: string; itemName: string; availableMilli: number;
    quantityMilli: number; restock: boolean;
    lineTotalMinor: number; lineTaxMinor: number;
  }>>([]);
  const [refundReason, setRefundReason] = useState('');

  // Manager override
  const [overridePin, setOverridePin] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  // Cart discount / void / receipt evidence
  // The store paper comes from the tenant settings; this is a per-device override.
  const [devicePaper, setDevicePaper] = useState<ReceiptPaper | null>(() => loadReceiptPaper());
  const setReceiptPaper = (paper: ReceiptPaper) => {
    setDevicePaper(paper);
    saveReceiptPaper(paper);
  };
  const [cartDiscount, setCartDiscount] = useState<AppliedCartDiscount | null>(null);
  const [discountDraft, setDiscountDraft] = useState<DiscountDraft | null>(null);
  const [voidDraft, setVoidDraft] = useState<VoidDraft | null>(null);
  const [voidedLines, setVoidedLines] = useState<VoidedLine[]>([]);
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null);
  const [lastRefund, setLastRefund] = useState<{ id: string; amountMinor: number; taxMinor: number } | null>(null);

  // Tenant POS settings (limits, receipt presentation) and the owner settings sheet
  const [settings, setSettings] = useState<PosSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const maxDiscountBps = settings?.maxDiscountBps ?? 1_000;
  const taxOnDiscountedBase = settings?.taxOnDiscountedBase !== false;
  const refundManagerLimitMinor = settings?.refundManagerLimitMinor ?? 0;

  // Cash drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSummary, setDrawerSummary] = useState<PosRegisterCashSummary | null>(null);
  const [drawerMovements, setDrawerMovements] = useState<PosCashMovement[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState('');
  const [drawerBusy, setDrawerBusy] = useState(false);

  // UI state
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastSale, setLastSale] = useState<PosSaleResult | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [deviceId] = useState(() => getDeviceId(tenantId, branchId));
  const [deviceSequence, setDeviceSequence] = useState(0);
  const [qtyModal, setQtyModal] = useState<{ open: boolean; item: PosCatalogItem | null; qty: string }>({ open: false, item: null, qty: '1' });
  const [weightModal, setWeightModal] = useState<{ open: boolean; item: PosCatalogItem | null; weight: string }>({ open: false, item: null, weight: '' });

  const openQtyModal = (item: PosCatalogItem) => {
    setQtyModal({ open: true, item, qty: '1' });
  };

  const confirmQty = () => {
    if (!qtyModal.item) return;
    const quantityMilli = parseQuantityMilli(qtyModal.qty);
    if (quantityMilli === null) return;
    addItemWithQty(qtyModal.item, quantityMilli);
    setQtyModal({ open: false, item: null, qty: '1' });
  };

  const openWeightModal = (item: PosCatalogItem) => {
    setWeightModal({ open: true, item, weight: '' });
  };

  const confirmWeight = () => {
    if (!weightModal.item) return;
    const quantityMilli = parseQuantityMilli(weightModal.weight);
    if (quantityMilli === null) return;
    addItemWithQty(weightModal.item, quantityMilli);
    setWeightModal({ open: false, item: null, weight: '' });
  };

  const [scannerOpen, setScannerOpen] = useState(false);
  const [isRefundLookupOpen, setRefundLookupOpen] = useState(false);
  const [showZReport, setShowZReport] = useState(false);
  const [zReport, setZReport] = useState<ZReport | null>(null);
  const [zReportPaper, setZReportPaper] = useState<ZReportPaper>('a4');

  // Offline queue state
  const [offlineSales, setOfflineSales] = useState<PendingPosSale[]>([]);
  const [isOffline, setIsOffline] = useState(!StorageService.isOnline());
  const [syncingOffline, setSyncingOffline] = useState(false);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!session || !registerSessionId) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        if (event.key === 'F1') {
          event.preventDefault();
          searchRef.current?.focus();
        }
        return;
      }
      switch (event.key) {
        case 'F2':
          event.preventDefault();
          if (cart.length > 0) holdSale();
          break;
        case 'F3':
          event.preventDefault();
          break;
        case 'F4':
          event.preventDefault();
          if (cart.length > 0) startCartDiscount();
          break;
        case 'F8':
          event.preventDefault();
          if (cart.length > 0 && !isPaymentOpen) openPayment();
          break;
        case 'F9':
          event.preventDefault();
          if (isManagerOrAbove()) openRefund();
          break;
        case 'F10':
          event.preventDefault();
          void toggleFullscreen();
          break;
        case 'Escape':
          if (isPaymentOpen) setIsPaymentOpen(false);
          else if (isRefundOpen) setIsRefundOpen(false);
          else if (scannerOpen) setScannerOpen(false);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [session, registerSessionId, cart, isPaymentOpen, isRefundOpen, scannerOpen]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      void syncOfflineSales();
    };
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const loadQueue = () => {
      try {
        const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
        if (raw) setOfflineSales(JSON.parse(raw));
        else setOfflineSales([]);
      } catch {
        setOfflineSales([]);
      }
    };
    loadQueue();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const readOfflineQueue = (): PendingPosSale[] => {
    try {
      const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!raw) return [];
      return JSON.parse(raw);
    } catch {
      return [];
    }
  };

  const writeOfflineQueue = (queue: PendingPosSale[]): void => {
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
    } catch {
      // Storage is unavailable (private mode or quota); keep the queue in memory.
    }
    setOfflineSales(queue);
  };

  const syncOfflineSales = async (): Promise<void> => {
    if (!session || !registerSessionId) return;
    if (syncingOffline) return;
    setSyncingOffline(true);
    try {
      let queue = readOfflineQueue();
      const pending = queue.filter(s => s.status === 'pending' || s.status === 'failed');
      if (pending.length === 0) return;

      for (const sale of pending) {
        queue = readOfflineQueue();
        const current = queue.find(s => s.id === sale.id);
        if (!current || (current.status !== 'pending' && current.status !== 'failed')) continue;

        const updating: PendingPosSale = { ...current, status: 'syncing', error: undefined };
        writeOfflineQueue(queue.map(s => s.id === current.id ? updating : s));

        try {
          await ApiService.postPosSale(session.token, {
            ...current.input,
            saleId: current.clientSaleId,
            deviceSequence: current.deviceSequence
          });
          queue = readOfflineQueue();
          writeOfflineQueue(queue.filter(s => s.id !== current.id));
          onShowToast?.(t('app:pos.saleSynced'), 'ok');
        } catch (reason) {
          const msg = reason instanceof Error ? reason.message : t('app:pos.syncFailed');
          queue = readOfflineQueue();
          writeOfflineQueue(queue.map(s => s.id === current.id
            ? { ...s, status: 'failed', error: msg, retryCount: (s.retryCount || 0) + 1 }
            : s));
        }
      }
    } finally {
      setSyncingOffline(false);
    }
  };

  const retryOfflineSale = (saleId: string) => {
    void syncOfflineSales();
  };

  const discardOfflineSale = (saleId: string) => {
    const queue = readOfflineQueue();
    writeOfflineQueue(queue.filter(s => s.id !== saleId));
  };

  const searchIndex = useMemo(() => new ProductSearchIndex(catalog), [catalog]);
  const filteredItems = useMemo(
    () => searchIndex.search(query, 60).map(result => result.item).filter(item => !activeCategory || item.category === activeCategory),
    [query, searchIndex, activeCategory]
  );

  // Cart math (server computes authoritative totals; client shows draft only)
  const cartLines = useMemo(() => cart.map(line => {
    const item = catalog.find(product => product.id === line.itemId);
    if (!item || item.sellPriceMinor == null || !Number.isSafeInteger(item.sellPriceMinor)) return null;
    const basePrice = line.priceOverrideMinor ?? item.sellPriceMinor;
    return { item, line, basePrice };
  }).filter((x): x is { item: PosCatalogItem; line: CartLine; basePrice: number } => x !== null), [cart, catalog]);

  const lineTotals = useMemo(() => cartLines.map(entry => ({
    ...calculateSaleLineTotals(
      entry.basePrice, entry.line.quantityMilli, entry.item.taxRateBps, entry.item.taxInclusive
    ),
    taxRateBps: entry.item.taxRateBps
  })), [cartLines]);

  // Everything is integer minor units: line totals, then one cart discount.
  // With taxOnDiscountedBase the discount reduces each line's tax base.
  const grossTotals = useMemo(
    () => calculateCartTotals(lineTotals, undefined, { taxOnDiscountedBase }),
    [lineTotals, taxOnDiscountedBase]
  );
  const totals = useMemo(() => calculateCartTotals(
    lineTotals,
    cartDiscount === null
      ? undefined
      : cartDiscount.kind === 'percent' && cartDiscount.rateBps !== null
        ? { rateBps: cartDiscount.rateBps }
        : cartDiscount.amountMinor !== null
          ? { amountMinor: cartDiscount.amountMinor }
          : undefined,
    { taxOnDiscountedBase }
  ), [lineTotals, cartDiscount, taxOnDiscountedBase]);

  // Live preview for the discount dialog, computed the same way the server will.
  const discountPreview = useMemo(() => {
    if (!discountDraft) return null;
    const rateBps = discountDraft.kind === 'percent' ? parsePercentToBps(discountDraft.value) : null;
    const amountMinor = discountDraft.kind === 'amount' ? parseMinorAmount(discountDraft.value) : null;
    if (rateBps === null && amountMinor === null) return null;
    try {
      const applied = calculateCartTotals(
        lineTotals,
        rateBps !== null ? { rateBps } : { amountMinor: amountMinor as number },
        { taxOnDiscountedBase }
      );
      return {
        discountMinor: applied.discountMinor,
        totalMinor: applied.totalMinor,
        // Percent requests are compared by their rate, amounts by their value.
        needsApproval: rateBps !== null
          ? rateBps > maxDiscountBps
          : discountExceedsLimit(applied.discountMinor, grossTotals.subtotalMinor, maxDiscountBps)
      };
    } catch {
      return null;
    }
  }, [discountDraft, lineTotals, grossTotals.subtotalMinor, maxDiscountBps, taxOnDiscountedBase]);

  const paymentDraft = useMemo(() => {
    let remainingMinor = totals.totalMinor;
    let cashChangeMinor = 0;
    const payments: Array<{
      method: PaymentMethod; amountMinor: number; tenderedMinor?: number;
    }> = [];
    let valid = paymentLines.length > 0;
    for (const line of paymentLines) {
      const enteredMinor = parseMinorAmount(line.amount);
      if (enteredMinor === null || enteredMinor <= 0 || remainingMinor <= 0) {
        valid = false;
        continue;
      }
      const amountMinor = line.method === 'cash'
        ? Math.min(enteredMinor, remainingMinor)
        : enteredMinor;
      if (amountMinor > remainingMinor) valid = false;
      if (line.method === 'cash') {
        cashChangeMinor += enteredMinor - amountMinor;
        payments.push({ method: line.method, amountMinor, tenderedMinor: enteredMinor });
      } else {
        payments.push({ method: line.method, amountMinor });
      }
      remainingMinor -= amountMinor;
    }
    return { payments, remainingMinor, cashChangeMinor, valid: valid && remainingMinor === 0 };
  }, [paymentLines, totals.totalMinor]);

  const money = (minor: number) => formatCurrencyMinor(minor, currency);

  // Permissions follow the POS cashier session, not the owner signed in to the
  // back office: an owner can hand the till to a cashier with a PIN.
  const isManagerOrAbove = () => {
    const role = normalizeRole(session?.user.role ?? userRole);
    return role === 'owner' || role === 'admin' || role === 'manager';
  };

  /** POS settings are owner-level: the server rejects manager/cashier writes too. */
  const canEditSettings = () => {
    const role = normalizeRole(session?.user.role);
    return role === 'owner' || role === 'admin';
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setError(t('app:pos.fullscreenUnavailable'));
    }
  };

  // ---- Session / register ----

  const loadPosSettings = async (token: string) => {
    try {
      setSettings(await ApiService.getPosSettings(token, tenantId, branchId));
    } catch {
      // Keep the built-in 10% ceiling when the settings call is unavailable.
    }
  };

  const loadRegisters = async (activeSession: PosCashierSession) => {
    setError('');
    try {
      const available = await ApiService.listPosRegisters(activeSession.token, tenantId, branchId);
      setRegisters(available);
      const active = available.find(register => register.open && register.registerSessionId);
      if (active?.registerSessionId) {
        setRegisterSessionId(active.registerSessionId);
        const products = await ApiService.getPosCatalog(
          activeSession.token, tenantId, branchId, active.registerSessionId
        );
        setCatalog(products);
        await loadPosSettings(activeSession.token);
      } else {
        setRegisterSessionId('');
        setCatalog([]);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.loadFailed'));
    }
  };

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\d{6,8}$/.test(pin)) return;
    setIsBusy(true);
    setError('');
    try {
      const activeSession = await ApiService.createPosSession({ tenantId, branchId, pin });
      setSession(activeSession);
      onSessionRoleChange?.(activeSession.user.role);
      setPin('');
      await loadRegisters(activeSession);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.loginFailed'));
    } finally {
      setIsBusy(false);
    }
  };

  const createAndOpenRegister = async () => {
    if (!session) return;
    const openingFloatMinor = parseMinorAmount(openingFloat);
    if (openingFloatMinor === null || !registerName.trim()) {
      setError(t('app:pos.registerDetailsInvalid'));
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const register = await ApiService.createPosRegister(session.token, {
        tenantId, branchId, name: registerName.trim()
      });
      const opened = await ApiService.openPosRegister(session.token, register.id, {
        tenantId, branchId, openingFloatMinor
      });
      setRegisterSessionId(opened.id);
      setRegisters(await ApiService.listPosRegisters(session.token, tenantId, branchId));
      setCatalog(await ApiService.getPosCatalog(session.token, tenantId, branchId, opened.id));
      await loadPosSettings(session.token);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.registerOpenFailed'));
    } finally {
      setIsBusy(false);
    }
  };

  const closeRegisterSession = async (
    countedCashMinor: number,
    blindCount: boolean
  ): Promise<boolean> => {
    if (!session) return false;
    setDrawerBusy(true);
    setDrawerError('');
    try {
      const result = await ApiService.closePosRegister(session.token, registerSessionId, {
        tenantId, branchId, countedCashMinor, blindCount
      });
      setZReport(result.zReport);
      setDrawerOpen(false);
      setShowZReport(true);
      setCart([]);
      // The till stays mounted behind the Z-report; dismissing it drops the
      // session so the next cashier sees the register setup screen.
      setRegisters(await ApiService.listPosRegisters(session.token, tenantId, branchId));
      onShowToast?.(t('app:pos.registerClosedToast'), 'ok');
      return true;
    } catch (reason) {
      setDrawerError(reason instanceof Error ? reason.message : t('app:pos.registerCloseFailed'));
      return false;
    } finally {
      setDrawerBusy(false);
    }
  };

  const refreshDrawer = useCallback(async () => {
    if (!session || !registerSessionId) return;
    setDrawerLoading(true);
    try {
      const data = await ApiService.getPosRegisterCashSummary(
        session.token, registerSessionId, tenantId, branchId
      );
      setDrawerSummary(data.summary);
      setDrawerMovements(data.movements);
      setDrawerError('');
    } catch (reason) {
      setDrawerError(reason instanceof Error ? reason.message : t('app:pos.cashSummaryFailed'));
    } finally {
      setDrawerLoading(false);
    }
  }, [branchId, registerSessionId, session, t, tenantId]);

  const saveSettings = async (draft: PosSettingsDraft): Promise<void> => {
    if (!session) return;
    try {
      const updated = await ApiService.updatePosSettings(session.token, {
        ...draft, tenantId, branchId
      });
      setSettings(updated);
      onShowToast?.(t('app:pos.settingsSaved'), 'ok');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t('app:pos.settingsSaveFailed');
      onShowToast?.(message, 'err');
      throw reason;
    }
  };

  // ---- Cart actions ----

  const addItem = (item: PosCatalogItem) => {
    const sellableWithoutStock = settings?.allowNegativeStock === true;
    if (item.sellPriceMinor == null || !Number.isSafeInteger(item.sellPriceMinor) ||
        (item.currentStock <= 0 && !sellableWithoutStock)) {
      setError(t('app:pos.productUnavailable'));
      return;
    }
    if (item.currentStock <= 0) {
      onShowToast?.(t('app:pos.negativeStockWarning', { item: localizedProductName(item, language) }), 'err');
    }
    setError('');
    const existing = cart.find(line => line.itemId === item.id);
    if (existing) {
      setCart(current => current.map(line =>
        line.itemId === item.id ? { ...line, quantityMilli: line.quantityMilli + 1_000 } : line
      ));
    } else {
      setCart([...cart, { id: crypto.randomUUID(), itemId: item.id, quantityMilli: 1_000, priceOverrideMinor: null, note: null }]);
    }
    setQuery('');
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const addItemWithQty = (item: PosCatalogItem, qtyMilli: number) => {
    if (item.sellPriceMinor == null || !Number.isSafeInteger(item.sellPriceMinor) || item.currentStock <= 0) {
      setError(t('app:pos.productUnavailable'));
      return;
    }
    if (qtyMilli <= 0) return;
    setError('');
    const existing = cart.find(line => line.itemId === item.id);
    if (existing) {
      setCart(current => current.map(line =>
        line.itemId === item.id ? { ...line, quantityMilli: line.quantityMilli + qtyMilli } : line
      ));
    } else {
      setCart([...cart, { id: crypto.randomUUID(), itemId: item.id, quantityMilli: qtyMilli, priceOverrideMinor: null, note: null }]);
    }
    setQuery('');
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const removeLine = (lineId: string) => {
    setCart(current => current.filter(line => line.id !== lineId));
  };

  const changeQuantity = (lineId: string, deltaMilli: number) => {
    setCart(current => current.map(line => {
      if (line.id !== lineId) return line;
      const next = line.quantityMilli + deltaMilli;
      if (next <= 0) return { ...line, quantityMilli: 0 };
      return { ...line, quantityMilli: next };
    }).filter(line => line.quantityMilli > 0));
  };

  const setLineNote = (lineId: string, note: string) => {
    setCart(current => current.map(line =>
      line.id === lineId ? { ...line, note } : line
    ));
  };

  const holdSale = () => {
    if (cart.length === 0) return;
    setHeldSales(current => [
      {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        itemCount: cart.length,
        totalMinor: totals.totalMinor,
        lines: [...cart],
        payments: [...paymentLines],
        discount: cartDiscount
      },
      ...current
    ]);
    setCart([]);
    setCartDiscount(null);
    setPaymentLines([{ id: crypto.randomUUID(), method: 'cash', amount: '' }]);
    setError('');
    onShowToast?.(t('app:pos.saleHeld'), 'ok');
  };

  const recallSale = (held: HeldSale) => {
    setCart(held.lines);
    setCartDiscount(held.discount ?? null);
    setPaymentLines(held.payments);
    setHeldSales(current => current.filter(h => h.id !== held.id));
    onShowToast?.(t('app:pos.saleRecalled'), 'ok');
  };

  const deleteHeldSale = (id: string) => {
    setHeldSales(current => current.filter(h => h.id !== id));
  };

  // ---- Cart discount ----
  // Percent or amount, always on the gross cart total, always with a reason.
  // Above the tenant limit a manager PIN issues a one-shot override token that
  // the server re-checks when the sale is posted.

  const startCartDiscount = () => {
    setDiscountDraft({ kind: 'percent', value: '', reason: '', managerPin: '' });
  };

  const removeCartDiscount = () => {
    setCartDiscount(null);
    setError('');
  };

  const applyCartDiscount = async () => {
    if (!discountDraft || !session) return;
    const reason = discountDraft.reason.trim();
    if (reason.length < 3) {
      setError(t('app:pos.discountReasonRequired'));
      return;
    }
    let rateBps: number | null = null;
    let amountMinor: number | null = null;
    if (discountDraft.kind === 'percent') {
      rateBps = parsePercentToBps(discountDraft.value);
      if (rateBps === null || rateBps === 0) {
        setError(t('app:pos.discountInvalid'));
        return;
      }
    } else {
      amountMinor = parseMinorAmount(discountDraft.value);
      if (amountMinor === null || amountMinor === 0) {
        setError(t('app:pos.discountAmountInvalid'));
        return;
      }
    }
    if (grossTotals.totalMinor <= 0) return;
    const preview = calculateCartTotals(
      lineTotals,
      rateBps !== null ? { rateBps } : { amountMinor: amountMinor as number },
      { taxOnDiscountedBase }
    );
    const needsApproval = rateBps !== null
      ? rateBps > maxDiscountBps
      : discountExceedsLimit(preview.discountMinor, grossTotals.subtotalMinor, maxDiscountBps);
    let overrideToken: string | undefined;
    let approvedByName: string | undefined;
    if (needsApproval) {
      if (!/^\d{6,8}$/.test(discountDraft.managerPin)) {
        setError(t('app:pos.managerPinRequired'));
        return;
      }
      setIsBusy(true);
      try {
        const override = await ApiService.createPosManagerOverride(session.token, {
          tenantId, branchId, registerSessionId,
          pin: discountDraft.managerPin,
          permission: 'pos.discount',
          reason
        });
        overrideToken = override.overrideToken;
        approvedByName = override.approver.name;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : t('app:pos.discountOverrideFailed'));
        setIsBusy(false);
        return;
      }
      setIsBusy(false);
    }
    setCartDiscount({
      kind: discountDraft.kind,
      rateBps,
      amountMinor,
      reason,
      overrideToken,
      approvedByName
    });
    setDiscountDraft(null);
    setError('');
  };

  // ---- Void line ----
  // Voiding is not deletion: the line leaves the cart but who voided it, when
  // and why is kept and posted with the sale for the audit log.

  const requestVoid = (lineId: string) => setVoidDraft({ lineId, reason: '' });

  const confirmVoid = () => {
    if (!voidDraft) return;
    const reason = voidDraft.reason.trim();
    if (reason.length < 3) {
      setError(t('app:pos.voidReasonRequired'));
      return;
    }
    const entry = cartLines.find(candidate => candidate.line.id === voidDraft.lineId);
    if (entry) {
      setVoidedLines(current => [{
        id: crypto.randomUUID(),
        itemId: entry.item.id,
        itemName: entry.item.name,
        quantityMilli: entry.line.quantityMilli,
        reason,
        by: session?.user.name ?? '',
        at: new Date().toISOString()
      }, ...current]);
      removeLine(voidDraft.lineId);
    }
    setVoidDraft(null);
    setError('');
  };

  // ---- Payments ----

  const addPaymentLine = () => {
    setPaymentLines(current => [...current, { id: crypto.randomUUID(), method: 'card', amount: '' }]);
  };

  const removePaymentLine = (id: string) => {
    setPaymentLines(current => current.filter(p => p.id !== id));
  };

  const openPayment = () => {
    setPaymentLines([{ id: crypto.randomUUID(), method: 'cash', amount: formatMinorAmount(totals.totalMinor) }]);
    setCardConfirmed(false);
    setIsPaymentOpen(true);
  };

  const quickCash = (minor: number) => {
    const last = paymentLines[paymentLines.length - 1];
    if (!last) return;
    setPaymentLines(current => current.map((p, i) =>
      i === paymentLines.length - 1 ? { ...p, amount: formatMinorAmount(minor) } : p
    ));
  };

  const submitSale = async () => {
    if (!session || !registerSessionId || cart.length === 0 || totals.totalMinor <= 0) return;
    setIsBusy(true);
    setError('');
    try {
      const seqKey = `nilelink.pos.sequence.${tenantId}.${branchId}.${deviceId}`;
      const sequence = Number(window.localStorage.getItem(seqKey) || 0) + 1;
      const clientSaleId = crypto.randomUUID();
      const input: PosSalePostInput = {
        tenantId, branchId, registerSessionId,
        saleId: clientSaleId,
        deviceId,
        deviceSequence: sequence,
        expectedTotalMinor: totals.totalMinor,
        lines: cart.map(line => ({ itemId: line.itemId, quantityMilli: line.quantityMilli })),
        payments: paymentDraft.payments,
        ...(cartDiscount ? {
          discount: {
            kind: cartDiscount.kind,
            ...(cartDiscount.rateBps !== null ? { rateBps: cartDiscount.rateBps } : {}),
            ...(cartDiscount.amountMinor !== null ? { amountMinor: cartDiscount.amountMinor } : {}),
            reason: cartDiscount.reason
          }
        } : {}),
        ...(voidedLines.length > 0 ? {
          voidedLines: voidedLines.map(voided => ({
            itemId: voided.itemId,
            itemName: voided.itemName,
            quantityMilli: voided.quantityMilli,
            reason: voided.reason
          }))
        } : {})
      };

      if (!StorageService.isOnline()) {
        window.localStorage.setItem(seqKey, String(sequence));
        const pending: PendingPosSale = {
          id: crypto.randomUUID(),
          clientSaleId,
          deviceId,
          deviceSequence: sequence,
          tenantId,
          branchId,
          registerSessionId,
          input,
          timestamp: new Date().toISOString(),
          status: 'pending',
          retryCount: 0
        };
        const queue = readOfflineQueue();
        writeOfflineQueue([...queue, pending]);
        setDeviceSequence(sequence);
        setCart([]);
        setPaymentLines([{ id: crypto.randomUUID(), method: 'cash', amount: '' }]);
        setCardConfirmed(false);
        setIsPaymentOpen(false);
        onShowToast?.(t('app:pos.saleSavedOffline'), 'ok');
        return;
      }

      const result = await ApiService.postPosSale(
        session.token, input, cartDiscount?.overrideToken
      );
      window.localStorage.setItem(seqKey, String(sequence));
      setDeviceSequence(sequence);
      setLastSale(result.sale);
      // Snapshot the ticket before the cart is cleared so the receipt preview
      // shows exactly what was charged, including the discount and change.
      setReceipt({
        saleId: result.sale.id,
        createdAt: result.sale.createdAt,
        currency,
        lines: cartLines.map((entry, index) => ({
          name: entry.item.name,
          quantityMilli: entry.line.quantityMilli,
          // Tax on the discounted base, per line.
          totalMinor: totals.lines[index].totalMinor,
          taxMinor: totals.lines[index].taxMinor,
          taxRateBps: entry.item.taxRateBps
        })),
        subtotalMinor: totals.subtotalMinor,
        taxMinor: totals.taxMinor,
        discountMinor: totals.discountMinor,
        totalMinor: result.sale.totalMinor,
        discount: cartDiscount,
        payments: paymentDraft.payments.map(payment => ({
          method: payment.method,
          amountMinor: payment.amountMinor,
          changeMinor: payment.method === 'cash'
            ? (payment.tenderedMinor ?? payment.amountMinor) - payment.amountMinor
            : 0
        })),
        changeMinor: paymentDraft.cashChangeMinor,
        voidedLines
      });
      setCart([]);
      setCartDiscount(null);
      setVoidedLines([]);
      setPaymentLines([{ id: crypto.randomUUID(), method: 'cash', amount: '' }]);
      setCardConfirmed(false);
      setIsPaymentOpen(false);
      const products = await ApiService.getPosCatalog(session.token, tenantId, branchId, registerSessionId);
      setCatalog(products);
      onShowToast?.(t('app:pos.saleComplete'), 'ok');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.saleFailed'));
    } finally {
      setIsBusy(false);
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };

  // ---- Refund flow ----

  const openRefund = () => {
    setRefundSaleId('');
    setRefundLines([]);
    setRefundReason('');
    setIsRefundOpen(true);
  };

  const lookupRefundSale = async () => {
    if (!session || !refundSaleId) return;
    setIsBusy(true);
    setError('');
    try {
      const sale = await ApiService.getPosSale(session.token, refundSaleId, tenantId, branchId, registerSessionId);
      setRefundLines(sale.lines.map(line => ({
        saleItemId: line.id,
        itemName: line.itemName,
        availableMilli: line.quantityMilli,
        quantityMilli: 0,
        restock: true,
        lineTotalMinor: line.totalMinor,
        lineTaxMinor: line.taxMinor
      })));
      setIsRefundOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.saleNotFound'));
    } finally {
      setIsBusy(false);
    }
  };

  const setRefundQuantity = (index: number, quantityMilli: number, restock: boolean) => {
    setRefundLines(current => current.map((line, i) =>
      i === index ? { ...line, quantityMilli, restock } : line
    ));
  };

  const submitRefund = async () => {
    if (!session) return;
    const validLines = refundLines.filter(l => l.quantityMilli > 0);
    if (validLines.length === 0 || !refundReason.trim()) {
      setError(t('app:pos.refundInvalid'));
      return;
    }
    // A cashier always needs approval; a manager needs it only above the
    // tenant refund limit. Both are enforced again by the server.
    const needsApproval = !isManagerOrAbove() ||
      estimateRefundMinor(validLines) > refundManagerLimitMinor;
    if (needsApproval && !overridePin) {
      setError(t('app:pos.managerPinRequired'));
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const input: PosRefundInput = {
        tenantId, branchId, registerSessionId, saleId: refundSaleId,
        reason: refundReason.trim(),
        paymentMethod: 'cash',
        lines: validLines.map(l => ({ saleItemId: l.saleItemId, quantityMilli: l.quantityMilli, restock: l.restock }))
      };
      let overrideToken: string | undefined;
      if (needsApproval) {
        const override = await ApiService.createPosManagerOverride(session.token, {
          tenantId, branchId, registerSessionId,
          pin: overridePin, permission: 'pos.refund',
          // The server checks that the override reason matches the refund reason,
          // so both must be the same string.
          reason: input.reason
        });
        overrideToken = override.overrideToken;
      }
      const refundResult = await ApiService.postPosRefund(session.token, input, overrideToken);
      setLastRefund({
        id: refundResult.id,
        amountMinor: refundResult.amountMinor,
        taxMinor: refundResult.taxMinor ?? 0
      });
      setRefundSaleId('');
      setRefundLines([]);
      setRefundReason('');
      setOverridePin('');
      setIsRefundOpen(false);
      const products = await ApiService.getPosCatalog(session.token, tenantId, branchId, registerSessionId);
      setCatalog(products);
      onShowToast?.(t('app:pos.refundComplete'), 'ok');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('app:pos.refundFailed'));
    } finally {
      setIsBusy(false);
    }
  };

  // ---- Cash movements ----

  const recordCashMovement = async (
    type: 'pay_in' | 'pay_out',
    amountMinor: number,
    reason: string
  ): Promise<boolean> => {
    if (!session || !registerSessionId) return false;
    setDrawerBusy(true);
    setDrawerError('');
    try {
      await ApiService.postPosCashMovement(session.token, {
        tenantId, branchId, registerSessionId,
        movementId: crypto.randomUUID(), type, amountMinor, reason
      });
      onShowToast?.(type === 'pay_in' ? t('app:pos.payInRecorded') : t('app:pos.payOutRecorded'), 'ok');
      await refreshDrawer();
      return true;
    } catch (failure) {
      setDrawerError(failure instanceof Error ? failure.message : t('app:pos.movementFailed'));
      return false;
    } finally {
      setDrawerBusy(false);
    }
  };

  // ---- Scanner ----

  const handleScanItem = (item: PosCatalogItem) => {
    addItem(item);
    setScannerOpen(false);
  };

  const handleUnknownBarcode = (code: string) => {
    setScannerOpen(false);
    setUnknownBarcode(code);
    setError(t('app:pos.unknownBarcode'));
  };

  // ---- Render ----

  const percentPerDiscountLimit = percentFromBps(maxDiscountBps);
  const refundEstimateMinor = estimateRefundMinor(refundLines);
  const refundNeedsPin = !isManagerOrAbove() || refundEstimateMinor > refundManagerLimitMinor;

  /** Closing the Z-report ends the register session on this till. */
  const dismissZReport = () => {
    setShowZReport(false);
    setRegisterSessionId('');
    setCatalog([]);
  };

  if (!session) {
    return (
      <div className="min-h-[70vh] grid place-items-center px-4">
        <form onSubmit={signIn} className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">{t('app:pos.title')}</p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">{cafeName}</h1>
          </div>
          <label className="block text-sm font-semibold text-slate-700" htmlFor="pos-pin">{t('app:pos.pinLabel')}</label>
          <input
            id="pos-pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
            className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-center font-mono text-xl tracking-[0.4em]"
            ref={scannerInputRef}
          />
          <button disabled={isBusy || pin.length < 6} className="h-12 w-full rounded-xl bg-slate-900 font-semibold text-white disabled:opacity-50">
            {isBusy ? t('app:pos.signingIn') : t('app:pos.signIn')}
          </button>
          {onExit && <button type="button" onClick={onExit} className="w-full py-2 text-sm text-slate-500">{t('app:pos.exit')}</button>}
        </form>
      </div>
    );
  }

  if (!registerSessionId) {
    const canOpenRegister = isManagerOrAbove();
    return (
      <div className="min-h-[70vh] grid place-items-center px-4">
        <section className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">{t('app:pos.registerSetup')}</p>
            <h1 className="mt-1 text-xl font-bold text-slate-900">{cafeName}</h1>
          </div>
          {canOpenRegister ? <>
            <label className="block text-sm font-semibold text-slate-700">
              {t('app:pos.registerName')}
              <input data-testid="register-name" value={registerName} onChange={event => setRegisterName(event.target.value)} className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 font-normal" />
            </label>
            <label className="block text-sm font-semibold text-slate-700">
              {t('app:pos.openingFloat')}
              <input data-testid="opening-float" value={openingFloat} inputMode="decimal" onChange={event => setOpeningFloat(event.target.value)} className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 font-normal" />
              <span className="mt-1 block text-xs font-normal text-slate-500">{t('app:pos.openRegisterFloatHint')}</span>
            </label>
            <button data-testid="create-and-open-register" disabled={isBusy} onClick={() => void createAndOpenRegister()} className="h-12 w-full rounded-xl bg-amber-500 font-bold text-amber-950 disabled:opacity-50">
              {isBusy ? t('app:pos.openingRegister') : t('app:pos.createAndOpen')}
            </button>
          </> : <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{t('app:pos.managerRequired')}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button onClick={() => { setSession(null); setCart([]); onSessionRoleChange?.(null); }} className="w-full py-2 text-sm text-slate-500">{t('app:pos.switchCashier')}</button>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-0 min-h-screen overflow-x-hidden bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white sticky top-0 z-20 px-4 py-3 flex flex-wrap items-center justify-between gap-3 sm:px-6">
        <div>
          <p className="text-xs font-semibold uppercase text-slate-500">{t('app:pos.title')}</p>
          <h1 className="text-xl font-bold text-slate-900">{cafeName}</h1>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
            {registers.find(register => register.registerSessionId === registerSessionId)?.name || t('app:pos.registerOpen')}
          </span>
          {isOffline && (
            <span className="rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800" title={t('app:pos.offline')}>
              <span className="mr-1">â—</span>{t('app:pos.offline')}
            </span>
          )}
          {syncingOffline && (
            <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800" title={t('app:pos.syncing')}>
              {t('app:pos.syncing')}
            </span>
          )}
          {isManagerOrAbove() && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              data-testid="open-cash-drawer"
              title={t('app:pos.cashDrawer')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700"
            >
              <Wallet className="h-4 w-4" />
              <span className="hidden sm:inline">{t('app:pos.cashDrawer')}</span>
            </button>
          )}
          {canEditSettings() && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              data-testid="open-pos-settings"
              title={t('app:pos.settings')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden sm:inline">{t('app:pos.settings')}</span>
            </button>
          )}
          <button type="button" onClick={() => { setSession(null); setCart([]); onSessionRoleChange?.(null); }} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700">
            {session.user.name} Â· {t('app:pos.switchCashier')}
          </button>
          <button type="button" onClick={() => void toggleFullscreen()} title={t(isFullscreen ? 'app:pos.exitFullscreen' : 'app:pos.enterFullscreen')} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-300 text-slate-700">
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          {onExit && <button type="button" onClick={onExit} data-testid="exit-pos" title={t('app:pos.exit')} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700">
            {t('app:pos.exit')}
          </button>}
        </div>
      </header>

      <div className="grid gap-0 md:grid-cols-[minmax(0,1fr)_420px] md:pb-0 pb-[56vh]">
        {/* LEFT: search + catalog */}
        <section className="space-y-3 p-4 sm:p-5">
          <div className="relative">
            <ScanLine className="absolute left-3 top-3 h-5 w-5 text-amber-600" />
            <input
              ref={searchRef}
              autoFocus
              value={query}
              onChange={event => { setQuery(event.target.value); setUnknownBarcode(''); }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const scanned = query.trim();
                  if (!scanned) return;
                  const normalized = scanned.toLocaleLowerCase();
                  const barcodeMatch = catalog.find(item =>
                    item.barcode?.toLocaleLowerCase() === normalized ||
                    item.barcodes?.some(code => code.toLocaleLowerCase() === normalized) ||
                    item.sku?.toLocaleLowerCase() === normalized
                  );
                  const match = barcodeMatch || filteredItems[0];
                  if (match) addItem(match);
                  else { setUnknownBarcode(scanned); setError(t('app:pos.unknownBarcode')); }
                }
              }}
              placeholder={t('app:pos.search')}
              className="h-12 w-full rounded-xl border border-slate-300 bg-white ps-11 pe-3 text-base outline-none focus:border-slate-700"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button type="button" onClick={() => setActiveCategory(null)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${activeCategory === null ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{t('app:pos.allCategories')}</button>
            {Array.from(new Set(catalog.map(p => p.category).filter(Boolean))).map(cat => (
              <button key={cat} type="button" onClick={() => setActiveCategory(cat)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${activeCategory === cat ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{translateCategory(t, cat)}</button>
            ))}
          </div>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          {unknownBarcode && canCreateProduct && (
            <button onClick={() => onCreateProduct?.(unknownBarcode)} className="text-sm font-semibold text-amber-800 underline">
              {t('app:pos.createProduct', { barcode: unknownBarcode })}
            </button>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {filteredItems.length === 0 && (
              <p className="col-span-full text-center text-sm text-slate-500 py-8">{t('app:pos.noResults')}</p>
            )}
            {filteredItems.map(item => {
              const inStock = item.currentStock > 5;
              const lowStock = item.currentStock > 0 && item.currentStock <= 5;
              const outOfStock = item.currentStock <= 0;
              const displayName = localizedProductName(item, language);
              const initials = displayName.split(' ').slice(0, 2).map(w => w.charAt(0)).join('').toUpperCase();
              return (
              <button
                key={item.id}
                type="button"
                disabled={item.sellPriceMinor == null || !Number.isSafeInteger(item.sellPriceMinor) ||
                  (outOfStock && settings?.allowNegativeStock !== true)}
                onClick={() => {
                  if (item.unit === 'kg' || item.unit === 'g' || item.unit === 'lb') {
                    openWeightModal(item);
                  } else {
                    addItem(item);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!outOfStock && item.sellPriceMinor != null) openQtyModal(item);
                }}
                className="min-h-[160px] rounded-2xl border border-slate-200 bg-white p-3 text-start shadow-sm transition hover:border-slate-400 disabled:opacity-55 flex flex-col gap-2 relative"
              >
                <div className="flex items-center gap-2">
                  <div className="grid h-10 w-10 place-items-center rounded-xl bg-amber-100 text-amber-800 font-bold text-sm">{initials || '?'}</div>
                  <span className={`ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full ${outOfStock ? 'bg-red-100 text-red-700' : lowStock ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                    {outOfStock ? t('app:pos.outOfStock') : lowStock ? t('app:pos.lowStock') : t('app:pos.inStock')}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-500 truncate">{translateCategory(t, item.category)} Â· {translateUnit(t, item.unit)}</span>
                <span className="block line-clamp-2 text-sm font-semibold text-slate-900">{displayName}</span>
                <span className="mt-auto text-2xl font-bold text-slate-900 tabular-nums">
                  {item.sellPriceMinor != null && Number.isSafeInteger(item.sellPriceMinor)
                    ? money(item.sellPriceMinor)
                    : t('app:pos.priceMissing')}
                </span>
              </button>
              );
            })}
          </div>
          <div className="flex gap-2 mt-4">
            <button type="button" onClick={() => setScannerOpen(true)} className="flex-1 h-11 rounded-xl border border-slate-300 flex items-center justify-center gap-2 text-sm font-semibold text-slate-700">
              <ScanLine className="h-4 w-4" /> {t('app:pos.scan')}
            </button>
            <button type="button" onClick={holdSale} disabled={cart.length === 0} className="h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700">
              {t('app:pos.hold')}
            </button>
          </div>
        </section>

        {/* RIGHT: cart + actions */}
        <aside className="border-l border-slate-200 bg-white p-4 sm:p-5 flex flex-col h-full md:static md:h-auto md:border-l md:rounded-xl md:shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-bold text-slate-900">{t('app:pos.currentTicket')}</h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
              {t('app:pos.itemCount', { count: cart.reduce((s, l) => s + l.quantityMilli, 0) / 1_000 })}
            </span>
          </div>

          <div className="max-h-[30vh] overflow-y-auto space-y-2 md:max-h-[45vh]">
            {cartLines.length === 0 ? (
              <p data-testid="empty-ticket" className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">{t('app:pos.emptyTicket')}</p>
            ) : (
              cartLines.map((entry, index) => {
                const { item, line } = entry;
                const lineTotal = lineTotals[index];
                return (
                  <div key={line.id} className="border-b border-slate-100 pb-2 mb-2 last:border-0 last:mb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">{item.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">{money(lineTotal.totalMinor)}</p>
                        {line.note && <p className="text-[10px] text-slate-400 italic">{line.note}</p>}
                      </div>
                      <button
                        type="button"
                        title={t('app:pos.voidLine')}
                        onClick={() => requestVoid(line.id)}
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-500 hover:bg-red-50 hover:text-red-700"
                      >
                        <Ban className="h-4 w-4" />
                        <span className="hidden sm:inline">{t('app:pos.voidLine')}</span>
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <button type="button" title={t('app:pos.decreaseQuantity')} onClick={() => changeQuantity(line.id, -1_000)} className="grid h-10 w-10 place-items-center rounded-lg border border-slate-300">
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-10 text-center text-sm font-bold tabular-nums">{displayQuantity(line.quantityMilli)}</span>
                      <button type="button" title={t('app:pos.increaseQuantity')} onClick={() => changeQuantity(line.id, 1_000)} className="grid h-10 w-10 place-items-center rounded-lg border border-slate-300">
                        <Plus className="h-4 w-4" />
                      </button>
                      <input
                        aria-label={t('app:pos.note')}
                        value={line.note ?? ''}
                        onChange={event => setLineNote(line.id, event.target.value)}
                        placeholder={t('app:pos.note')}
                        className="ms-auto h-9 min-w-0 flex-1 rounded-lg border border-slate-300 px-2 text-xs outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {voidedLines.length > 0 && (
            <section data-testid="voided-lines" aria-label={t('app:pos.voidedLines')} className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-2">
              <h3 className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{t('app:pos.voidedLines')}</h3>
              <ul className="mt-1 space-y-1">
                {voidedLines.map(voided => (
                  <li key={voided.id} className="text-[11px] text-slate-600">
                    <span className="line-through">{voided.itemName}</span>
                    <span className="block text-slate-500">
                      {t('app:pos.voidedLineRecord', {
                        reason: voided.reason,
                        name: voided.by,
                        time: new Date(voided.at).toLocaleTimeString()
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <dl className="space-y-2 border-t border-slate-200 pt-3 text-sm mb-3">
            <div className="flex justify-between"><dt>{t('app:pos.subtotal')}</dt><dd>{money(totals.subtotalMinor)}</dd></div>
            {cartDiscount && (
              <div className="flex items-start justify-between gap-2 text-emerald-800">
                <dt className="min-w-0">
                  <span className="block font-semibold">{t('app:pos.cartDiscount')}</span>
                  <span className="block text-[10px] text-slate-500">{cartDiscount.reason}</span>
                  {cartDiscount.approvedByName && (
                    <span className="block text-[10px] text-slate-500">
                      {t('app:pos.approvedBy', { name: cartDiscount.approvedByName })}
                    </span>
                  )}
                </dt>
                <dd className="flex shrink-0 items-center gap-1 font-semibold">
                  <span className="tabular-nums" dir="ltr">-{money(totals.discountMinor)}</span>
                  <button
                    type="button"
                    aria-label={t('app:pos.removeDiscount')}
                    onClick={removeCartDiscount}
                    className="grid h-6 w-6 place-items-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </dd>
              </div>
            )}
            <div className="flex justify-between"><dt>{t('app:pos.tax')}</dt><dd>{money(totals.taxMinor)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-3 text-xl font-bold"><dt>{t('app:pos.total')}</dt><dd data-testid="cart-total">{money(totals.totalMinor)}</dd></div>
          </dl>

          {cartLines.length > 0 && (
            <div className="space-y-2 mb-3">
              {!cartDiscount && (
                <button
                  type="button"
                  onClick={startCartDiscount}
                  disabled={isBusy}
                  data-testid="cart-discount"
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 text-sm font-semibold text-amber-900 disabled:opacity-50"
                >
                  <Ticket className="h-4 w-4" /> {t('app:pos.cartDiscount')}
                </button>
              )}
              <button type="button" onClick={openPayment} disabled={isBusy} className="sticky bottom-0 w-full flex min-h-12 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-base font-bold text-amber-950 shadow-sm disabled:opacity-50">
                <ShoppingCart className="h-5 w-5" />{t('app:pos.charge')}
              </button>
              <button type="button" onClick={holdSale} data-testid="hold-cart" className="w-full h-11 rounded-xl border border-slate-300 flex items-center justify-center gap-2 text-sm font-semibold text-slate-700">
                <FolderKanban className="h-4 w-4" /> {t('app:pos.hold')}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={openRefund}
            data-testid="open-refund"
            className="mb-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
          >
            <RotateCcw className="h-4 w-4" /> {t('app:pos.refund')}
          </button>

          {/* Held sales */}
          {heldSales.length > 0 && (
            <section className="mt-4 border-t border-slate-200 pt-3 space-y-2">
              <h3 className="text-xs font-semibold text-slate-500 uppercase mb-2">{t('app:pos.heldSales')}</h3>
              {heldSales.map(held => (
                <div key={held.id} className="border border-slate-200 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-slate-900">{held.itemCount} {t('app:pos.items')}</span>
                    <button type="button" onClick={() => deleteHeldSale(held.id)} className="h-7 w-7 rounded text-slate-400 hover:text-red-600"><X className="h-3.5 w-3.5" /></button>
                  </div>
                  <div className="text-xs text-slate-500 mb-2">{new Date(held.createdAt).toLocaleTimeString()}</div>
                  <div className="flex justify-between text-sm font-bold text-slate-900 mb-2">
                    <span>{t('app:pos.total')}</span>
                    <span>{money(held.totalMinor)}</span>
                  </div>
                  <button type="button" onClick={() => recallSale(held)} data-testid="recall-held" className="w-full h-9 rounded-lg border border-slate-300 text-xs font-semibold text-amber-700 hover:bg-amber-50">
                    {t('app:pos.recall')}
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* Pending offline sales */}
          {offlineSales.length > 0 && (
            <section className="mt-4 border-t border-amber-200 pt-3 space-y-2">
              <h3 className="text-xs font-semibold text-amber-700 uppercase mb-2">{t('app:pos.pendingSales')}</h3>
              {offlineSales.map(sale => (
                <div key={sale.id} className="border border-amber-200 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-slate-900">{t('app:pos.pendingSale')}</span>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => retryOfflineSale(sale.id)} disabled={syncingOffline} className="h-7 w-7 rounded bg-amber-100 text-amber-800 text-xs font-bold hover:bg-amber-200 disabled:opacity-50">{t('app:pos.retrySale')}</button>
                      <button type="button" onClick={() => discardOfflineSale(sale.id)} className="h-7 w-7 rounded text-slate-400 hover:text-red-600"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 mb-2">{new Date(sale.timestamp).toLocaleTimeString()}</div>
                  <div className="flex justify-between text-sm font-bold text-slate-900 mb-2">
                    <span>{t('app:pos.total')}</span>
                    <span>{money(sale.input.expectedTotalMinor)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${sale.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                      {sale.status === 'failed' ? t('app:pos.syncFailed') : t('app:pos.pending')}
                    </span>
                    {sale.error && <span className="text-[10px] text-red-600">{sale.error}</span>}
                    {sale.retryCount > 0 && <span className="text-[10px] text-slate-500">{t('app:pos.retryCount', { count: sale.retryCount })}</span>}
                  </div>
                </div>
              ))}
            </section>
          )}

          {receipt && (
            <PosReceipt
              receipt={receipt}
              refund={lastRefund}
              paper={devicePaper ?? settings?.receiptPaper ?? '80mm'}
              storePaper={settings?.receiptPaper ?? '80mm'}
              paperOverride={devicePaper !== null}
              branchName={cafeName}
              cashierName={session?.user.name ?? ''}
              taxNumber={settings?.taxNumber ?? ''}
              footer={settings?.receiptFooter ?? ''}
              onPaperChange={setReceiptPaper}
              onUseStoreDefault={() => {
                setDevicePaper(null);
                clearReceiptPaper();
              }}
            />
          )}

          {lastSale && !receipt && (
            <div className="mt-4 flex items-center justify-between rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
              <span>{t('app:pos.saleComplete')} Â· {money(lastSale.totalMinor)}</span>
              <button onClick={() => window.print()} className="inline-flex items-center gap-1 font-semibold"><ReceiptText className="h-4 w-4" />{t('app:pos.print')}</button>
            </div>
          )}
        </aside>
      </div>

      {/* Cart discount modal */}
      {discountDraft && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="pos-discount-title"
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="pos-discount-title" className="text-lg font-bold text-slate-900">
                {t('app:pos.cartDiscount')}
              </h2>
              <button
                type="button"
                title={t('app:pos.cancel')}
                onClick={() => setDiscountDraft(null)}
                className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('app:pos.cartDiscount')}>
              <button
                type="button"
                aria-pressed={discountDraft.kind === 'percent'}
                onClick={() => setDiscountDraft({ ...discountDraft, kind: 'percent', value: '' })}
                className={`h-10 rounded-xl text-sm font-semibold ${discountDraft.kind === 'percent' ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}
              >
                {t('app:pos.discountPercent')}
              </button>
              <button
                type="button"
                aria-pressed={discountDraft.kind === 'amount'}
                onClick={() => setDiscountDraft({ ...discountDraft, kind: 'amount', value: '' })}
                className={`h-10 rounded-xl text-sm font-semibold ${discountDraft.kind === 'amount' ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'}`}
              >
                {t('app:pos.discountAmount')}
              </button>
            </div>
            <label className="block text-sm font-semibold text-slate-700">
              {discountDraft.kind === 'percent' ? t('app:pos.discountPercent') : t('app:pos.discountAmount')}
              <input
                aria-label={t('app:pos.cartDiscount')}
                data-testid="discount-value"
                value={discountDraft.value}
                onChange={event => setDiscountDraft({ ...discountDraft, value: event.target.value })}
                inputMode="decimal"
                autoFocus
                className="mt-1 h-12 w-full rounded-xl border border-slate-300 px-3 text-center font-mono text-xl font-bold"
              />
            </label>
            <p className="text-xs text-slate-500">
              {t('app:pos.discountLimitHint', { percent: percentPerDiscountLimit })}
            </p>
            {discountPreview && (
              <div className="space-y-1 rounded-xl bg-slate-50 p-3 text-sm">
                <div className="flex justify-between">
                  <span>{t('app:pos.discount')}</span>
                  <span className="font-semibold text-emerald-700">-{money(discountPreview.discountMinor)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>{t('app:pos.total')}</span>
                  <span>{money(discountPreview.totalMinor)}</span>
                </div>
              </div>
            )}
            <label className="block text-sm font-semibold text-slate-700">
              {t('app:pos.reason')}
              <textarea
                value={discountDraft.reason}
                onChange={event => setDiscountDraft({ ...discountDraft, reason: event.target.value })}
                rows={2}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </label>
            {discountPreview?.needsApproval && (
              <label className="block text-sm font-semibold text-amber-900">
                {t('app:pos.managerPin')}
                <input
                  type="password"
                  inputMode="numeric"
                  data-testid="discount-manager-pin"
                  value={discountDraft.managerPin}
                  onChange={event => setDiscountDraft({
                    ...discountDraft,
                    managerPin: event.target.value.replace(/\D/g, '').slice(0, 8)
                  })}
                  className="mt-1 h-11 w-full rounded-xl border border-amber-300 px-3 text-center font-mono text-sm"
                />
                <span className="mt-1 block text-xs font-normal text-amber-800">
                  {t('app:pos.discountNeedsApproval', { percent: percentPerDiscountLimit })}
                </span>
              </label>
            )}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDiscountDraft(null)}
                className="h-12 flex-1 rounded-xl border border-slate-300 font-semibold"
              >
                {t('app:pos.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void applyCartDiscount()}
                disabled={isBusy}
                data-testid="apply-discount"
                className="h-12 flex-1 rounded-xl bg-amber-500 font-bold text-amber-950 disabled:opacity-50"
              >
                {isBusy ? t('app:pos.processing') : t('app:pos.apply')}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Void line modal */}
      {voidDraft && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="pos-void-title"
            className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="pos-void-title" className="text-lg font-bold text-slate-900">{t('app:pos.voidLine')}</h2>
              <button
                type="button"
                title={t('app:pos.cancel')}
                onClick={() => setVoidDraft(null)}
                className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600">
              {cartLines.find(entry => entry.line.id === voidDraft.lineId)?.item.name ?? ''}
            </p>
            <label className="block text-sm font-semibold text-slate-700">
              {t('app:pos.reason')}
              <textarea
                value={voidDraft.reason}
                onChange={event => setVoidDraft({ ...voidDraft, reason: event.target.value })}
                rows={3}
                autoFocus
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-500"
              />
            </label>
            <p className="text-xs text-slate-500">{t('app:pos.voidRecordsWho')}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setVoidDraft(null)}
                className="h-12 flex-1 rounded-xl border border-slate-300 font-semibold"
              >
                {t('app:pos.cancel')}
              </button>
              <button
                type="button"
                onClick={confirmVoid}
                data-testid="confirm-void"
                className="h-12 flex-1 rounded-xl bg-red-600 font-bold text-white"
              >
                {t('app:pos.confirmVoid')}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Quantity modal */}
      {qtyModal.open && qtyModal.item && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{qtyModal.item.name}</h3>
              <button onClick={() => setQtyModal({ open: false, item: null, qty: '1' })} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <input
              type="number"
              min="0.001"
              step="0.001"
              value={qtyModal.qty}
              onChange={(e) => setQtyModal({ ...qtyModal, qty: e.target.value })}
              className="h-12 w-full rounded-xl border border-slate-300 px-3 text-center text-xl font-bold"
              autoFocus
            />
            <button onClick={confirmQty} className="w-full h-12 rounded-xl bg-amber-500 font-bold text-amber-950">{t('app:pos.addToCart')}</button>
          </section>
        </div>
      )}

      {/* Weight modal */}
      {weightModal.open && weightModal.item && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{weightModal.item.name}</h3>
              <button onClick={() => setWeightModal({ open: false, item: null, weight: '' })} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <input
              type="number"
              min="0.001"
              step="0.001"
              placeholder={t('app:pos.enterWeight')}
              value={weightModal.weight}
              onChange={(e) => setWeightModal({ ...weightModal, weight: e.target.value })}
              className="h-12 w-full rounded-xl border border-slate-300 px-3 text-center text-xl font-bold"
              autoFocus
            />
            <button onClick={confirmWeight} className="w-full h-12 rounded-xl bg-amber-500 font-bold text-amber-950">{t('app:pos.addToCart')}</button>
          </section>
        </div>
      )}
      {isPaymentOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-payment-title" className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 id="pos-payment-title" className="text-lg font-bold text-slate-900">{t('app:pos.checkoutTitle')}</h2>
              <button type="button" title={t('app:pos.cancel')} onClick={() => setIsPaymentOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <p className="text-3xl font-bold tabular-nums text-slate-900">{money(totals.totalMinor)}</p>
            <div className="space-y-3">
              {paymentLines.map((line, index) => (
                <div key={line.id} className="grid grid-cols-[minmax(0,1fr)_120px_40px] gap-2">
                  <select
                    aria-label={t('app:pos.paymentMethod')}
                    value={line.method}
                    onChange={event => setPaymentLines(current => current.map(payment => payment.id === line.id
                      ? { ...payment, method: event.target.value as PaymentMethod }
                      : payment))}
                    className="h-11 min-w-0 rounded-xl border border-slate-300 px-2 text-sm"
                  >
                    <option value="cash">{t('app:pos.cash')}</option>
                    <option value="card">{t('app:pos.card')}</option>
                    <option value="other">{t('app:pos.other')}</option>
                    <option value="store_credit">{t('app:pos.storeCredit')}</option>
                  </select>
                  <input
                    aria-label={t('app:pos.tenderAmount')}
                    value={line.amount}
                    onChange={event => setPaymentLines(current => current.map(payment => payment.id === line.id
                      ? { ...payment, amount: event.target.value }
                      : payment))}
                    inputMode="decimal"
                    className="h-11 w-full rounded-xl border border-slate-300 px-2 text-end font-mono"
                  />
                  <button
                    type="button"
                    title={t('app:pos.removePayment')}
                    disabled={paymentLines.length === 1}
                    onClick={() => removePaymentLine(line.id)}
                    className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                  ><Trash2 className="h-4 w-4" /></button>
                  {index === paymentLines.length - 1 && <div className="col-span-full flex flex-wrap gap-2">
                    {[totals.totalMinor, 1_000, 2_000, 5_000].filter((value, position, all) => all.indexOf(value) === position).map(value => (
                      <button key={value} type="button" onClick={() => quickCash(value)} className="min-h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold">
                        {money(value)}
                      </button>
                    ))}
                    <button type="button" onClick={addPaymentLine} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold">
                      <PlusCircle className="h-4 w-4" />{t('app:pos.addPayment')}
                    </button>
                  </div>}
                </div>
              ))}
              {paymentLines.some(line => line.method === 'card') && <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={cardConfirmed} onChange={event => setCardConfirmed(event.target.checked)} />
                {t('app:pos.cardConfirmed')}
              </label>}
              <div className="space-y-1 text-sm">
                {paymentDraft.remainingMinor > 0 && <p className="text-amber-800">{t('app:pos.remaining', { amount: money(paymentDraft.remainingMinor) })}</p>}
                {paymentDraft.cashChangeMinor > 0 && <p data-testid="payment-change" className="text-slate-600">{t('app:pos.change', { amount: money(paymentDraft.cashChangeMinor) })}</p>}
              </div>
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => setIsPaymentOpen(false)} className="h-12 flex-1 rounded-xl border border-slate-300 font-semibold">{t('app:pos.cancel')}</button>
                <button type="button" disabled={isBusy || !paymentDraft.valid ||
                  (paymentLines.some(line => line.method === 'card') && !cardConfirmed)}
                  onClick={() => void submitSale()} className="h-12 flex-1 rounded-xl bg-amber-500 font-bold text-amber-950 disabled:opacity-50">
                  {isBusy ? t('app:pos.processing') : t('app:pos.completeSale')}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Refund modal */}
      {isRefundOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="pos-refund-title" className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 id="pos-refund-title" className="text-lg font-bold text-slate-900">{t('app:pos.refund')}</h2>
              <button type="button" onClick={() => setIsRefundOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            {refundLines.length === 0 ? (
              <>
                <p className="text-sm text-slate-600">{t('app:pos.refundScanReceipt')}</p>
                <div className="space-y-3">
                  <input
                    value={refundSaleId}
                    onChange={e => setRefundSaleId(e.target.value)}
                    placeholder={t('app:pos.receiptNumber')}
                    className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-amber-500"
                  />
                  <button type="button" onClick={() => void lookupRefundSale()} data-testid="find-sale" disabled={isBusy || !refundSaleId} className="w-full h-11 rounded-xl bg-slate-900 text-white font-semibold disabled:opacity-50">
                    {isBusy ? t('app:pos.lookingUp') : t('app:pos.findSale')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-500">{t('app:pos.refundReason')}</label>
                  <textarea
                    aria-label={t('app:pos.refundReason')}
                    value={refundReason}
                    onChange={e => setRefundReason(e.target.value)}
                    rows={3}
                    className="w-full h-24 rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-amber-500"
                  />
                </div>
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-500 uppercase mb-2">{t('app:pos.refundItems')}</h4>
                  {refundLines.map((line, index) => (
                    <div key={line.saleItemId} className="border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-slate-900 truncate">{line.itemName}</span>
                        <span className="text-xs text-slate-500">{line.availableMilli / 1_000} {t('app:pos.available')}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 items-center">
                        <input
                          type="number"
                          value={line.quantityMilli / 1_000}
                          onChange={e => setRefundQuantity(index, Number(e.target.value || 0) * 1_000, line.restock)}
                          min="0" step="0.001"
                          className="h-10 rounded-xl border border-slate-300 px-2 text-sm text-end"
                        />
                        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={line.restock}
                            onChange={e => setRefundQuantity(index, line.quantityMilli, e.target.checked)}
                            className="rounded bg-slate-100 border-slate-300 text-amber-500 focus:ring-0"
                          />
                          {line.restock ? t('app:pos.restock') : t('app:pos.damaged')}
                        </label>
                      </div>
                    </div>
                  ))}
                  {refundLines.length === 0 && <p className="text-sm text-slate-500">{t('app:pos.noRefundableItems')}</p>}
                </div>
                <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <span className="font-semibold text-slate-700">{t('app:pos.refundAmount')}</span>
                  <span className="font-bold tabular-nums" data-testid="refund-amount">{money(refundEstimateMinor)}</span>
                </div>
                {refundNeedsPin && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-slate-500">{t('app:pos.managerPin')}</label>
                    <input
                      type="password"
                      value={overridePin}
                      onChange={e => setOverridePin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      inputMode="numeric"
                      placeholder={t('app:pos.managerPinPlaceholder')}
                      className="h-11 w-full rounded-xl border border-slate-300 px-3 text-center font-mono text-sm outline-none focus:border-amber-500"
                    />
                  </div>
                )}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setIsRefundOpen(false)} className="h-12 flex-1 rounded-xl border border-slate-300 font-semibold">{t('app:pos.cancel')}</button>
                  <button type="button" data-testid="submit-refund" disabled={isBusy || refundLines.filter(l => l.quantityMilli > 0).length === 0 || !refundReason.trim() || (refundNeedsPin && !overridePin)}
                    onClick={() => void submitRefund()} className="h-12 flex-1 rounded-xl bg-amber-500 font-bold text-amber-950 disabled:opacity-50">
                    {isBusy ? t('app:pos.processing') : t('app:pos.refund')}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Scanner modal */}
      {scannerOpen && (
        <CameraScannerModal
          isOpen={scannerOpen}
          onClose={() => setScannerOpen(false)}
          items={catalog as unknown as import('../types/stock').StockItem[]}
          onScanItem={(item) => handleScanItem(item as unknown as PosCatalogItem)}
          onUnknownCode={handleUnknownBarcode}
          title={t('app:pos.scanBarcode')}
        />
      )}

      {/* Cash drawer: pay in/out and the counted close */}
      <PosCashDrawerPanel
        open={drawerOpen}
        registerName={registers.find(register => register.registerSessionId === registerSessionId)?.name || t('app:pos.registerOpen')}
        currency={currency}
        canManage={isManagerOrAbove()}
        loading={drawerLoading}
        summary={drawerSummary}
        movements={drawerMovements}
        busy={drawerBusy}
        error={drawerError}
        onClose={() => setDrawerOpen(false)}
        onRefresh={refreshDrawer}
        onMovement={recordCashMovement}
        onCloseRegister={closeRegisterSession}
      />

      {/* Owner/admin POS settings */}
      {settings && (
        <PosSettingsPanel
          open={settingsOpen}
          settings={settings}
          canEdit={canEditSettings()}
          currency={currency}
          onClose={() => setSettingsOpen(false)}
          onSave={saveSettings}
        />
      )}

      {/* Printable closing report: own print root, A4 or 80 mm roll */}
      {showZReport && zReport && (
        <PosZReport
          report={zReport}
          currency={currency}
          paper={zReportPaper}
          onPaperChange={setZReportPaper}
          onClose={dismissZReport}
        />
      )}
    </div>
  );
};

