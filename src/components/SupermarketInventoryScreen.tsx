import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Layers3,
  PackagePlus,
  Palette,
  ScanLine,
  Search,
  Tags,
  Trash2,
  TrendingUp
} from 'lucide-react';
import { ApiService, type InventoryBatchRow, type InventoryPriceHistoryRow, type InventoryVarianceRow } from '../services/apiService';
import { CameraScannerModal } from './CameraScannerModal';
import { CategoryManagerModal } from './CategoryManagerModal';
import { useI18n } from '../i18n/I18nProvider';
import { localizedProductName, translateCategory, translateUnit } from '../i18n/lookup';
import { can } from '../../shared/permissions';
import { SUPERMARKET_CATEGORIES } from '../data/supermarketSeed';
import type { StockCategory, StockItem, UserRole } from '../types/stock';

type ScaleView = 'catalog' | 'receiving' | 'count' | 'waste' | 'variance' | 'batches' | 'prices';

interface SupermarketInventoryScreenProps {
  tenantId: string;
  tenantName: string;
  role: UserRole;
  currency: string;
  initialView: ScaleView;
  onRecordStockIn: (itemName: string, qty: number, supplier: string, invoice?: string) => void;
  onRecordCount: (type: 'night' | 'week', itemName: string, physicalQty: number, notes?: string) => void;
  onRecordWaste: (itemName: string, qty: number, reason: string, shift?: 'Morning' | 'Afternoon' | 'Night') => void;
  onUnknownBarcode: (code: string) => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

interface ReceivingLine {
  productId: string;
  name: string;
  quantity: number;
  batchNumber: string;
  expiryDate: string;
  sellPriceMinor: number;
  costMinor: number;
}

const PAGE_SIZE = 100;
const ROW_HEIGHT = 72;
const VIEWPORT_HEIGHT = 480;
const OVERSCAN = 8;

const VIEWS: Array<{ id: ScaleView; icon: React.ReactNode; key: string; testId: string }> = [
  { id: 'catalog', icon: <Layers3 className="h-4 w-4" />, key: 'stock:inventoryScale.tab.catalog', testId: 'inventory-scale-tab-catalog' },
  { id: 'receiving', icon: <PackagePlus className="h-4 w-4" />, key: 'stock:inventoryScale.tab.receiving', testId: 'inventory-scale-tab-receiving' },
  { id: 'count', icon: <ClipboardCheck className="h-4 w-4" />, key: 'stock:inventoryScale.tab.count', testId: 'inventory-scale-tab-count' },
  { id: 'waste', icon: <Trash2 className="h-4 w-4" />, key: 'stock:inventoryScale.tab.waste', testId: 'inventory-scale-tab-waste' },
  { id: 'variance', icon: <TrendingUp className="h-4 w-4" />, key: 'stock:inventoryScale.tab.variance', testId: 'inventory-scale-tab-variance' },
  { id: 'batches', icon: <Tags className="h-4 w-4" />, key: 'stock:inventoryScale.tab.batches', testId: 'inventory-scale-tab-batches' },
  { id: 'prices', icon: <ClipboardList className="h-4 w-4" />, key: 'stock:inventoryScale.tab.prices', testId: 'inventory-scale-tab-prices' }
];

function todayPlus(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseMinor(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 0;
}

export const SupermarketInventoryScreen: React.FC<SupermarketInventoryScreenProps> = ({
  tenantId,
  tenantName,
  role,
  currency,
  initialView,
  onRecordStockIn,
  onRecordCount,
  onRecordWaste,
  onUnknownBarcode,
  onShowToast
}) => {
  const { t, language, formatNumber, formatCurrencyMinor, formatDate } = useI18n();
  const [view, setView] = useState<ScaleView>(initialView);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'name' | 'sku' | 'updated' | 'stock'>('name');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<StockItem[]>([]);
  const [total, setTotal] = useState(0);
  const [queryMs, setQueryMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [bulkMinLevel, setBulkMinLevel] = useState('');
  const [bulkMaxLevel, setBulkMaxLevel] = useState('');
  const [bulkSupplier, setBulkSupplier] = useState('');
  const [bulkArchived, setBulkArchived] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanTarget, setScanTarget] = useState<'receiving' | 'count' | 'waste'>('receiving');
  const [codeInput, setCodeInput] = useState('');
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [receivingLines, setReceivingLines] = useState<ReceivingLine[]>([]);
  const [receivingQty, setReceivingQty] = useState('1');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState(() => todayPlus(30));
  const [receivingSellPrice, setReceivingSellPrice] = useState('0');
  const [receivingCost, setReceivingCost] = useState('0');
  const [supplier, setSupplier] = useState('');
  const [invoice, setInvoice] = useState('');
  const [countQty, setCountQty] = useState('0');
  const [countType, setCountType] = useState<'night' | 'week' | 'cycle'>('night');
  const [countNotes, setCountNotes] = useState('');
  const [wasteQty, setWasteQty] = useState('1');
  const [wasteReason, setWasteReason] = useState('');
  const [wasteShift, setWasteShift] = useState<'Morning' | 'Afternoon' | 'Night'>('Morning');
  const [varianceRows, setVarianceRows] = useState<InventoryVarianceRow[]>([]);
  const [batchRows, setBatchRows] = useState<InventoryBatchRow[]>([]);
  const [priceRows, setPriceRows] = useState<InventoryPriceHistoryRow[]>([]);
  const [categories, setCategories] = useState<StockCategory[]>([]);
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);

  const canManage = can(role, 'stock.catalog');
  const canReceive = can(role, 'stock.in');
  const canReport = can(role, 'stock.reports');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await ApiService.searchInventoryCatalog(tenantId, {
        q: debouncedSearch,
        category,
        sort,
        page,
        pageSize: PAGE_SIZE
      });
      setItems(result.items);
      setTotal(result.total);
      setQueryMs(result.queryMs);
      setSelectedIds(new Set());
      setScrollTop(0);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, [tenantId, debouncedSearch, category, sort, page]);

  useEffect(() => {
    if (view === 'catalog') void loadCatalog();
  }, [view, loadCatalog]);

  useEffect(() => {
    void ApiService.getInventoryCategories(tenantId)
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [tenantId]);

  useEffect(() => {
    if (view !== 'variance' || !canReport) return;
    void ApiService.getInventoryVariance(tenantId, { limit: 100 })
      .then(setVarianceRows)
      .catch(loadError => setError(loadError instanceof Error ? loadError.message : 'load_failed'));
  }, [view, tenantId, canReport]);

  useEffect(() => {
    if (view !== 'batches') return;
    void ApiService.getInventoryBatches(tenantId, { expiringDays: 30, limit: 100 })
      .then(setBatchRows)
      .catch(loadError => setError(loadError instanceof Error ? loadError.message : 'load_failed'));
  }, [view, tenantId]);

  useEffect(() => {
    if (view !== 'prices' || !canReport) return;
    void ApiService.getSupplierPriceHistory(tenantId, { limit: 100 })
      .then(setPriceRows)
      .catch(loadError => setError(loadError instanceof Error ? loadError.message : 'load_failed'));
  }, [view, tenantId, canReport]);

  const resolveCode = useCallback(async (code: string): Promise<StockItem | null> => {
    return await ApiService.lookupInventoryCode(tenantId, code);
  }, [tenantId]);

  const handleScanned = useCallback((item: StockItem) => {
    setSelectedItem(item);
    setCodeInput(item.sku || item.barcode || item.id);
    if (scanTarget === 'count') setCountQty(String(item.currentStock));
    setScannerOpen(false);
  }, [scanTarget]);

  const handleResolveCode = useCallback(async () => {
    const item = await resolveCode(codeInput);
    if (!item) {
      onShowToast(t('stock:inventoryScale.toast.scanNotFound'), 'err');
      return;
    }
    handleScanned(item);
  }, [resolveCode, codeInput, onShowToast, t, handleScanned]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const windowStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const windowEnd = Math.min(items.length, Math.ceil((scrollTop + VIEWPORT_HEIGHT) / ROW_HEIGHT) + OVERSCAN);
  const visibleItems = items.slice(windowStart, windowEnd);

  const toggleSelected = useCallback((productId: string) => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }, []);

  const togglePage = useCallback(() => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const allSelected = items.length > 0 && items.every(item => next.has(item.id));
      for (const item of items) {
        if (allSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  }, [items]);

  const applyBulk = useCallback(async () => {
    if (!canManage || selectedIds.size === 0) return;
    const patch: Record<string, unknown> = {};
    if (bulkMinLevel !== '') patch.minLevel = Number(bulkMinLevel);
    if (bulkMaxLevel !== '') patch.maxLevel = Number(bulkMaxLevel);
    if (bulkSupplier !== '') patch.supplierId = bulkSupplier;
    patch.archived = bulkArchived;
    try {
      const updated = await ApiService.bulkEditInventory(tenantId, [...selectedIds], patch);
      onShowToast(t('stock:inventoryScale.toast.bulkUpdated', { count: updated }), 'ok');
      await loadCatalog();
    } catch (bulkError) {
      onShowToast(bulkError instanceof Error ? bulkError.message : 'request_failed', 'err');
    }
  }, [canManage, selectedIds, bulkMinLevel, bulkMaxLevel, bulkSupplier, bulkArchived, tenantId, onShowToast, t, loadCatalog]);

  const addReceivingLine = useCallback(() => {
    if (!selectedItem) return;
    setReceivingLines(previous => [...previous, {
      productId: selectedItem.id,
      name: localizedProductName(selectedItem, language),
      quantity: Number(receivingQty),
      batchNumber,
      expiryDate,
      sellPriceMinor: parseMinor(receivingSellPrice),
      costMinor: parseMinor(receivingCost)
    }]);
  }, [selectedItem, language, receivingQty, batchNumber, expiryDate, receivingSellPrice, receivingCost]);

  const saveReceiving = useCallback(async () => {
    if (!canReceive || receivingLines.length === 0) return;
    try {
      await ApiService.recordCatalogReceiving(tenantId, {
        branchId: tenantId,
        supplierId: supplier || undefined,
        invoiceNo: invoice || undefined,
        lines: receivingLines.map(line => ({
          productId: line.productId,
          quantity: line.quantity,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate,
          sellPriceMinor: line.sellPriceMinor,
          costMinor: line.costMinor
        }))
      });
      for (const line of receivingLines) {
        onRecordStockIn(line.name, line.quantity, supplier, invoice || undefined);
      }
      onShowToast(t('stock:inventoryScale.toast.received', { count: receivingLines.length }), 'ok');
      setReceivingLines([]);
      setSelectedItem(null);
    } catch (receiveError) {
      onShowToast(receiveError instanceof Error ? receiveError.message : 'request_failed', 'err');
    }
  }, [canReceive, receivingLines, tenantId, supplier, invoice, onRecordStockIn, onShowToast, t]);

  const saveCount = useCallback(async () => {
    if (!selectedItem) return;
    const counted = Number(countQty);
    try {
      await ApiService.recordCountVariance(tenantId, {
        branchId: tenantId,
        productId: selectedItem.id,
        systemQty: selectedItem.currentStock,
        countedQty: counted,
        countType,
        notes: countNotes
      });
      onRecordCount(countType === 'cycle' ? 'night' : countType, localizedProductName(selectedItem, language), counted, countNotes);
      onShowToast(t('stock:inventoryScale.toast.counted', { variance: counted - selectedItem.currentStock }), 'ok');
      setSelectedItem(null);
    } catch (countError) {
      onShowToast(countError instanceof Error ? countError.message : 'request_failed', 'err');
    }
  }, [selectedItem, countQty, tenantId, countType, countNotes, onRecordCount, language, onShowToast, t]);

  const saveWaste = useCallback(() => {
    if (!selectedItem) return;
    onRecordWaste(localizedProductName(selectedItem, language), Number(wasteQty), wasteReason, wasteShift);
    onShowToast(t('stock:inventoryScale.toast.wasted'), 'ok');
    setSelectedItem(null);
  }, [selectedItem, language, wasteQty, wasteReason, wasteShift, onRecordWaste, onShowToast, t]);

  const categoryOptions = useMemo(() => {
    const names = new Set<string>(SUPERMARKET_CATEGORIES);
    for (const entry of categories) names.add(entry.name);
    for (const item of items) if (item.category) names.add(item.category);
    return ['', ...Array.from(names).sort((a, b) => a.localeCompare(b))];
  }, [categories, items]);
  const categoryColors = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of categories) map.set(entry.name.toLowerCase(), entry.color);
    return map;
  }, [categories]);
  const selectedName = selectedItem ? localizedProductName(selectedItem, language) : '';

  const renderProductResolver = (target: 'receiving' | 'count' | 'waste') => (
    <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
      <label className="block min-w-0">
        <span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.label.barcode')}</span>
        <input
          data-testid={`inventory-scale-${target}-code`}
          value={codeInput}
          onChange={event => setCodeInput(event.target.value)}
          placeholder={t('stock:inventoryScale.search.placeholder')}
          className="retail-input w-full min-w-0 px-3 text-sm"
        />
      </label>
      <button
        data-testid={`inventory-scale-${target}-resolve`}
        onClick={() => void handleResolveCode()}
        className="h-10 self-end rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        {t('stock:inventoryScale.action.resolve')}
      </button>
      <button
        data-testid={`inventory-scale-${target}-scan`}
        onClick={() => { setScanTarget(target); setScannerOpen(true); }}
        className="h-10 self-end rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 flex items-center justify-center gap-2"
      >
        <ScanLine className="h-4 w-4" />
        {t('stock:inventoryScale.action.scan')}
      </button>
      {selectedItem && (
        <div data-testid={`inventory-scale-${target}-selected`} className="sm:col-span-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <span className="font-semibold">{selectedName}</span>
          <span className="ms-2 text-xs">· {formatNumber(selectedItem.currentStock)} {selectedItem.unit}</span>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4 pb-20" data-testid="inventory-scale-screen">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
              <Layers3 className="h-5 w-5 text-amber-600" />
              <span>{t('stock:inventoryScale.title')}</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.subtitle', { tenant: tenantName })}</p>
          </div>
          {canManage && (
            <button
              data-testid="inventory-scale-add-item"
              onClick={() => onUnknownBarcode(codeInput)}
              className="mt-3 h-10 shrink-0 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-white hover:bg-amber-600 sm:mt-0"
            >
              {t('stock:inventoryScale.action.addItem')}
            </button>
          )}
        </div>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1" data-testid="inventory-scale-tabs">
          {VIEWS.map(tab => (
            <button
              key={tab.id}
              data-testid={tab.testId}
              aria-pressed={view === tab.id}
              onClick={() => setView(tab.id)}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                view === tab.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab.icon}
              {t(tab.key)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div data-testid="inventory-scale-error" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {view === 'catalog' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="grid gap-3 md:grid-cols-4">
            <label className="md:col-span-2">
              <span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.label.search')}</span>
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  data-testid="inventory-scale-search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder={t('stock:inventoryScale.search.placeholder')}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white ps-9 pe-3 text-sm outline-none focus:border-amber-400"
                />
              </div>
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.label.category')}</span>
              <select
                data-testid="inventory-scale-category"
                value={category}
                onChange={event => { setCategory(event.target.value); setPage(1); }}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900"
              >
                <option className="bg-white text-slate-900" value="">{t('stock:inventoryScale.search.categoryAll')}</option>
                {categoryOptions.filter(Boolean).map(entry => <option className="bg-white text-slate-900" key={entry} value={entry}>{entry}</option>)}
              </select>
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.label.sort')}</span>
              <select
                data-testid="inventory-scale-sort"
                value={sort}
                onChange={event => { setSort(event.target.value as typeof sort); setPage(1); }}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="name">{t('stock:inventoryScale.sort.name')}</option>
                <option value="sku">{t('stock:inventoryScale.sort.sku')}</option>
                <option value="updated">{t('stock:inventoryScale.sort.updated')}</option>
                <option value="stock">{t('stock:inventoryScale.sort.stock')}</option>
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span data-testid="inventory-scale-results">
              {t('stock:inventoryScale.results', { total: formatNumber(total), ms: formatNumber(queryMs) })}
            </span>
            <div className="flex items-center gap-2">
              <span data-testid="inventory-scale-page">
                {t('stock:inventoryScale.page.label', { page: formatNumber(page), pages: formatNumber(pageCount) })}
              </span>
              {canManage && (
                <button
                  type="button"
                  data-testid="inventory-scale-manage-categories"
                  onClick={() => setCategoryManagerOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Palette className="h-3.5 w-3.5 text-amber-600" />
                  {t('stock:inventoryScale.category.manage')}
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="inventory-scale-bulk-bar">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input data-testid="inventory-scale-select-page" type="checkbox" checked={items.length > 0 && items.every(item => selectedIds.has(item.id))} onChange={togglePage} />
              {t('stock:inventoryScale.bulk.selectAll')}
            </label>
            <span data-testid="inventory-scale-selected" className="text-xs font-semibold text-slate-700">
              {t('stock:inventoryScale.bulk.selected', { count: formatNumber(selectedIds.size) })}
            </span>
            {canManage && (
              <>
                <input data-testid="inventory-scale-bulk-min" type="number" min="0" value={bulkMinLevel} onChange={event => setBulkMinLevel(event.target.value)} placeholder={t('stock:inventoryScale.field.minLevel')} className="h-9 w-24 rounded-lg border border-slate-200 px-2 text-xs" />
                <input data-testid="inventory-scale-bulk-max" type="number" min="0" value={bulkMaxLevel} onChange={event => setBulkMaxLevel(event.target.value)} placeholder={t('stock:inventoryScale.field.maxLevel')} className="h-9 w-24 rounded-lg border border-slate-200 px-2 text-xs" />
                <input data-testid="inventory-scale-bulk-supplier" value={bulkSupplier} onChange={event => setBulkSupplier(event.target.value)} placeholder={t('stock:inventoryScale.field.supplier')} className="h-9 w-32 rounded-lg border border-slate-200 px-2 text-xs" />
                <label className="flex items-center gap-1 text-xs text-slate-600">
                  <input data-testid="inventory-scale-bulk-archived" type="checkbox" checked={bulkArchived} onChange={event => setBulkArchived(event.target.checked)} />
                  {t('stock:inventoryScale.field.archived')}
                </label>
                <button data-testid="inventory-scale-bulk-apply" onClick={() => void applyBulk()} className="h-9 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-white hover:bg-amber-600">
                  {t('stock:inventoryScale.bulk.apply')}
                </button>
              </>
            )}
          </div>

          <div
            data-testid="inventory-scale-list"
            onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
            className="mt-3 h-[60vh] min-h-[320px] max-h-[520px] overflow-y-auto rounded-xl border border-slate-200"
          >
            {loading && <div data-testid="inventory-scale-loading" className="p-4 text-sm text-slate-500">{t('stock:inventoryScale.loading')}</div>}
            {!loading && items.length === 0 && <div data-testid="inventory-scale-empty" className="p-4 text-sm text-slate-500">{t('stock:inventoryScale.empty')}</div>}
            {!loading && items.length > 0 && (
              <div style={{ height: items.length * ROW_HEIGHT, position: 'relative' }}>
                {visibleItems.map((item, offset) => {
                  const index = windowStart + offset;
                  const displayName = localizedProductName(item, language);
                  const low = item.currentStock <= item.minLevel;
                  return (
                    <div
                      key={item.id}
                      data-testid="inventory-scale-row"
                      style={{ position: 'absolute', top: index * ROW_HEIGHT, height: ROW_HEIGHT, left: 0, right: 0 }}
                      className="flex items-center gap-3 border-b border-slate-100 px-3"
                    >
                      <input
                        data-testid="inventory-scale-row-select"
                        aria-label={t('stock:inventoryScale.a11y.selectRow', { name: displayName })}
                        type="checkbox"
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleSelected(item.id)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-800">{displayName}</div>
                        <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
                          <span className="truncate">{item.sku || item.barcode || item.id} ·</span>
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: categoryColors.get(item.category.toLowerCase()) || '#94A3B8' }}
                          />
                          <span className="truncate">{translateCategory(t, item.category)}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-end">
                        <div data-testid="inventory-scale-row-stock" className={`text-sm font-bold ${low ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {formatNumber(item.currentStock)} {translateUnit(t, item.unit)}
                        </div>
                        <div className="text-[11px] text-slate-400">{low ? t('stock:inventoryScale.stockLow') : t('stock:inventoryScale.stockOk')}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <button
              data-testid="inventory-scale-page-prev"
              onClick={() => setPage(value => Math.max(1, value - 1))}
              disabled={page <= 1}
              className="flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              {t('stock:inventoryScale.page.prev')}
            </button>
            <button
              data-testid="inventory-scale-page-next"
              onClick={() => setPage(value => Math.min(pageCount, value + 1))}
              disabled={page >= pageCount}
              className="flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-40"
            >
              {t('stock:inventoryScale.page.next')}
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {view === 'receiving' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-receiving">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.receiving.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.receiving.subtitle')}</p>
          <div className="mt-4">{renderProductResolver('receiving')}</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.qty')}</span><input data-testid="inventory-scale-receiving-qty" type="number" min="0" value={receivingQty} onChange={event => setReceivingQty(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.batch')}</span><input data-testid="inventory-scale-receiving-batch" value={batchNumber} onChange={event => setBatchNumber(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.expiry')}</span><input data-testid="inventory-scale-receiving-expiry" type="date" value={expiryDate} onChange={event => setExpiryDate(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.sellPrice')}</span><input data-testid="inventory-scale-receiving-sell" type="number" min="0" value={receivingSellPrice} onChange={event => setReceivingSellPrice(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.costPrice')}</span><input data-testid="inventory-scale-receiving-cost" type="number" min="0" value={receivingCost} onChange={event => setReceivingCost(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.supplier')}</span><input data-testid="inventory-scale-receiving-supplier" value={supplier} onChange={event => setSupplier(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label className="sm:col-span-2"><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.receiving.invoice')}</span><input data-testid="inventory-scale-receiving-invoice" value={invoice} onChange={event => setInvoice(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
          </div>
          <button data-testid="inventory-scale-receiving-add" onClick={addReceivingLine} className="mt-4 h-10 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            {t('stock:inventoryScale.receiving.addLine')}
          </button>
          <div data-testid="inventory-scale-receiving-lines" className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {receivingLines.length === 0 && <div className="p-3 text-xs text-slate-500">{t('stock:inventoryScale.receiving.empty')}</div>}
            {receivingLines.map((line, index) => (
              <div key={`${line.productId}-${index}`} data-testid="inventory-scale-receiving-line" className="flex items-center justify-between gap-3 p-3 text-xs">
                <span className="min-w-0 truncate font-semibold text-slate-800">{line.name}</span>
                <span className="shrink-0 text-slate-500">{formatNumber(line.quantity)} · {line.batchNumber} · {line.expiryDate}</span>
              </div>
            ))}
          </div>
          {canReceive && (
            <button data-testid="inventory-scale-receiving-save" onClick={() => void saveReceiving()} className="mt-4 h-10 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700">
              {t('stock:inventoryScale.action.saveReceiving')}
            </button>
          )}
        </section>
      )}

      {view === 'count' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-count">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.count.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.count.subtitle')}</p>
          <div className="mt-4">{renderProductResolver('count')}</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.count.systemQty')}</span><div data-testid="inventory-scale-count-system" className="h-10 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">{selectedItem ? formatNumber(selectedItem.currentStock) : '—'}</div></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.count.scannedQty')}</span><input data-testid="inventory-scale-count-qty" type="number" min="0" value={countQty} onChange={event => setCountQty(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.count.countType')}</span><select data-testid="inventory-scale-count-type" value={countType} onChange={event => setCountType(event.target.value as typeof countType)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"><option value="night">{t('stock:inventoryScale.count.type.night')}</option><option value="week">{t('stock:inventoryScale.count.type.week')}</option><option value="cycle">{t('stock:inventoryScale.count.type.cycle')}</option></select></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.count.notes')}</span><input data-testid="inventory-scale-count-notes" value={countNotes} onChange={event => setCountNotes(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
          </div>
          <button data-testid="inventory-scale-count-save" onClick={() => void saveCount()} className="mt-4 h-10 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700">
            {t('stock:inventoryScale.action.saveCount')}
          </button>
        </section>
      )}

      {view === 'waste' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-waste">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.waste.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.waste.subtitle')}</p>
          <div className="mt-4">{renderProductResolver('waste')}</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.waste.qty')}</span><input data-testid="inventory-scale-waste-qty" type="number" min="0" value={wasteQty} onChange={event => setWasteQty(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.waste.reason')}</span><input data-testid="inventory-scale-waste-reason" value={wasteReason} onChange={event => setWasteReason(event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">{t('stock:inventoryScale.waste.shift')}</span><select data-testid="inventory-scale-waste-shift" value={wasteShift} onChange={event => setWasteShift(event.target.value as typeof wasteShift)} className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm"><option value="Morning">{t('stock:waste.shift.morning')}</option><option value="Afternoon">{t('stock:waste.shift.afternoon')}</option><option value="Night">{t('stock:waste.shift.night')}</option></select></label>
          </div>
          <button data-testid="inventory-scale-waste-save" onClick={saveWaste} className="mt-4 h-10 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700">
            {t('stock:inventoryScale.action.saveWaste')}
          </button>
        </section>
      )}

      {view === 'variance' && canReport && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-variance">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.variance.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.variance.subtitle')}</p>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[560px] text-xs"><thead className="text-slate-500"><tr><th className="p-2 text-start">{t('stock:inventoryScale.variance.product')}</th><th className="p-2 text-end">{t('stock:inventoryScale.variance.system')}</th><th className="p-2 text-end">{t('stock:inventoryScale.variance.counted')}</th><th className="p-2 text-end">{t('stock:inventoryScale.variance.diff')}</th><th className="p-2 text-start">{t('stock:inventoryScale.variance.time')}</th></tr></thead><tbody data-testid="inventory-scale-variance-rows">
            {varianceRows.length === 0 && <tr><td colSpan={5} className="p-3 text-slate-500">{t('stock:inventoryScale.variance.empty')}</td></tr>}
            {varianceRows.map(row => <tr key={row.id} data-testid="inventory-scale-variance-row" className="border-t border-slate-100"><td className="p-2 font-semibold text-slate-800">{row.productName}</td><td className="p-2 text-end">{formatNumber(row.systemQty)}</td><td className="p-2 text-end">{formatNumber(row.countedQty)}</td><td className={`p-2 text-end font-bold ${row.varianceQty < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{formatNumber(row.varianceQty)}</td><td className="p-2">{formatDate(row.createdAt)}</td></tr>)}
          </tbody></table></div>
        </section>
      )}

      {view === 'batches' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-batches">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.batches.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.batches.subtitle')}</p>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[560px] text-xs"><thead className="text-slate-500"><tr><th className="p-2 text-start">{t('stock:inventoryScale.batches.product')}</th><th className="p-2 text-start">{t('stock:inventoryScale.batches.batch')}</th><th className="p-2 text-start">{t('stock:inventoryScale.batches.expiry')}</th><th className="p-2 text-end">{t('stock:inventoryScale.batches.qty')}</th><th className="p-2 text-start">{t('stock:inventoryScale.batches.supplier')}</th></tr></thead><tbody data-testid="inventory-scale-batch-rows">
            {batchRows.length === 0 && <tr><td colSpan={5} className="p-3 text-slate-500">{t('stock:inventoryScale.batches.empty')}</td></tr>}
            {batchRows.map(row => <tr key={row.id} data-testid="inventory-scale-batch-row" className="border-t border-slate-100"><td className="p-2 font-semibold text-slate-800">{row.productName}</td><td className="p-2">{row.batchNumber}</td><td className="p-2"><span className="flex items-center gap-1"><AlertTriangle className="h-3 w-3 text-amber-500" />{row.expiryDate}</span></td><td className="p-2 text-end">{formatNumber(row.quantity)}</td><td className="p-2">{row.supplierId || '—'}</td></tr>)}
          </tbody></table></div>
        </section>
      )}

      {view === 'prices' && canReport && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="inventory-scale-prices">
          <h3 className="text-base font-bold text-slate-900">{t('stock:inventoryScale.prices.title')}</h3>
          <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.prices.subtitle')}</p>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[560px] text-xs"><thead className="text-slate-500"><tr><th className="p-2 text-start">{t('stock:inventoryScale.prices.product')}</th><th className="p-2 text-start">{t('stock:inventoryScale.prices.supplier')}</th><th className="p-2 text-end">{t('stock:inventoryScale.prices.sell')}</th><th className="p-2 text-end">{t('stock:inventoryScale.prices.cost')}</th><th className="p-2 text-start">{t('stock:inventoryScale.prices.date')}</th></tr></thead><tbody data-testid="inventory-scale-price-rows">
            {priceRows.length === 0 && <tr><td colSpan={5} className="p-3 text-slate-500">{t('stock:inventoryScale.prices.empty')}</td></tr>}
            {priceRows.map(row => <tr key={row.id} data-testid="inventory-scale-price-row" className="border-t border-slate-100"><td className="p-2 font-semibold text-slate-800">{row.productName}</td><td className="p-2">{row.supplierId || '—'}</td><td className="p-2 text-end">{row.sellPriceMinor === null ? '—' : formatCurrencyMinor(row.sellPriceMinor, currency)}</td><td className="p-2 text-end">{row.costMinor === null ? '—' : formatCurrencyMinor(row.costMinor, currency)}</td><td className="p-2">{row.effectiveDate}</td></tr>)}
          </tbody></table></div>
        </section>
      )}

      <CategoryManagerModal
        isOpen={categoryManagerOpen}
        tenantId={tenantId}
        categories={categories}
        onClose={() => setCategoryManagerOpen(false)}
        onChanged={next => {
          setCategories(next);
          void loadCatalog();
        }}
        onShowToast={onShowToast}
      />

      <CameraScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanItem={handleScanned}
        items={[]}
        title={t('stock:inventoryScale.scanner.title')}
        subtitle={t('stock:inventoryScale.scanner.subtitle')}
        onResolveCode={resolveCode}
        onUnknownCode={code => onUnknownBarcode(code)}
      />
    </div>
  );
};
