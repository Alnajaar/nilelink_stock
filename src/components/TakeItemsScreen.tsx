import React, { useState, useMemo } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import {
  Search,
  Plus,
  Minus,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Camera,
  Tag,
  ScanLine,
  X,
  Trash2
} from 'lucide-react';
import { StockItem } from '../types/stock';
import { CameraScannerModal } from './CameraScannerModal';
import { PrintLabelsModal } from './PrintLabelsModal';
import { translateUnit } from '../i18n/lookup';
import { getBusinessType } from '../businessTypes';

export type DispenseDestination =
  | 'Bar / Espresso Station'
  | 'Kitchen / Cook Line'
  | 'Bakery & Pastry Prep'
  | 'Dining & Floor Service'
  | 'Point of Sale';

interface TakeItemsScreenProps {
  items: StockItem[];
  onConfirmTake: (cart: { name: string; qty: number }[], destination?: string) => void;
  staffName: string;
  cafeName?: string;
  businessType?: string;
  onUnknownBarcode?: (code: string) => void;
  canScan?: boolean;
}

export const TakeItemsScreen: React.FC<TakeItemsScreenProps> = ({
  items,
  onConfirmTake,
  staffName,
  cafeName = 'Cafe',
  businessType,
  onUnknownBarcode,
  canScan = true
}) => {
  const { t } = useI18n();
  const activeBusinessType = getBusinessType(businessType);
  const destination: DispenseDestination = activeBusinessType === 'supermarket'
    ? 'Point of Sale'
    : 'Bar / Espresso Station';
  const primaryActionLabel = activeBusinessType === 'supermarket'
    ? t('app:pos.title')
    : t('navigation:label.take');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<{ [itemName: string]: number }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isLabelsOpen, setIsLabelsOpen] = useState(false);
  const [lastScannedFeedback, setLastScannedFeedback] = useState<{ name: string; dest: string } | null>(null);

  // Current storage quantity per item name — used to stop taking more than exists
  const stockByName = useMemo(() => {
    const map: { [name: string]: number } = {};
    items.forEach(i => {
      map[i.name] = Math.max(0, i.currentStock);
    });
    return map;
  }, [items]);

  // Filter items
  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return items.filter(it => {
      return (
        !q ||
        it.name.toLowerCase().includes(q) ||
        (it.category || '').toLowerCase().includes(q) ||
        (it.barcode || '').toLowerCase().includes(q) ||
        (it.sku || '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery]);

  const handleUpdateQty = (name: string, delta: number) => {
    const available = stockByName[name] ?? 0;
    if (available <= 0 && delta > 0) return;
    setCart(prev => {
      const current = prev[name] || 0;
      const next = Math.max(0, Math.min(available, current + delta));
      if (next === 0) {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      }
      return { ...prev, [name]: next };
    });
  };

  const handleItemScanned = (scannedItem: StockItem) => {
    handleUpdateQty(scannedItem.name, 1);
    setLastScannedFeedback({ name: scannedItem.name, dest: destination });
    setTimeout(() => {
      setLastScannedFeedback(null);
    }, 3000);
  };

  const totalUnitsInCart = Object.values(cart).reduce((sum, q) => sum + q, 0);
  const cartLines = Object.keys(cart).length;

  const openReview = () => {
    if (cartLines === 0 || isSubmitting) return;
    setIsReviewOpen(true);
  };

  const confirmTake = () => {
    if (cartLines === 0 || isSubmitting) return;
    setIsSubmitting(true);
    const cartArray = Object.keys(cart).map(name => ({
      name,
      qty: cart[name]
    }));
    onConfirmTake(cartArray, destination);
    setCart({});
    setIsReviewOpen(false);
    setIsSubmitting(false);
  };

  const removeLine = (name: string) => {
    setCart(prev => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  return (
    <div className="pb-32 space-y-3">
      {/* Compact header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 tracking-tight flex items-center gap-1.5">
            <span className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-600 flex items-center justify-center shrink-0">
              <ScanLine className="w-3.5 h-3.5" />
            </span>
            <span className="truncate">{primaryActionLabel}</span>
          </h2>
          <div className="text-[10px] text-slate-500 mt-0.5 truncate">
            {t('sales:take.screen.signedInAs')} <span className="font-semibold text-slate-700">{staffName}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canScan && (
            <button
              onClick={() => setIsScannerOpen(true)}
              className="h-8 px-2.5 rounded-lg bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white font-bold text-[11px] flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
            >
              <Camera className="w-3.5 h-3.5 text-white" />
              <span className="hidden min-[420px]:inline">{t('sales:take.button.scanBarcodeQr')}</span>
            </button>
          )}
          <button
            onClick={() => setIsLabelsOpen(true)}
            className="h-8 w-8 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center shadow-xs transition-colors"
            title={t('sales:take.button.printLabelsTitle')}
            aria-label={t('sales:take.button.printLabelsTitle')}
          >
            <Tag className="w-3.5 h-3.5 text-slate-500" />
          </button>
        </div>
      </div>

      {/* Last Scanned Feedback Toast */}
      {lastScannedFeedback && (
        <div className="p-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 text-[11px] font-semibold flex items-center gap-1.5 animate-in fade-in duration-200">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">{lastScannedFeedback ? t('sales:take.toast.scanned', { name: lastScannedFeedback.name, destination: lastScannedFeedback.dest }) : ''}</span>
        </div>
      )}

      {/* Search Input Bar with Scan Trigger */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t('sales:take.input.searchPlaceholder')}
            className="w-full bg-white border border-slate-200 rounded-lg ps-9 pe-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-800 focus:ring-1 focus:ring-slate-800 shadow-xs"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute end-2 top-1.5 text-[10px] text-slate-400 hover:text-slate-600 p-1"
            >
              {t('sales:take.button.clear')}
            </button>
          )}
        </div>
        {canScan && (
          <button
            onClick={() => setIsScannerOpen(true)}
            className="h-8 w-8 rounded-lg bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center shrink-0 shadow-xs active:scale-95 transition-all"
            title={t('sales:take.button.openScannerTitle')}
            aria-label={t('sales:take.button.openScannerTitle')}
          >
            <Camera className="w-3.5 h-3.5 text-amber-400" />
          </button>
        )}
      </div>

      {/* Item List */}
      <div className="space-y-2.5">
        {filteredItems.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-400 text-sm">
            {t('sales:take.empty.noItems', { searchQuery })}
          </div>
        ) : (
          filteredItems.map(item => {
            const inCart = cart[item.name] || 0;
            const available = stockByName[item.name] ?? 0;
            const isLow = item.currentStock <= item.minLevel;
            const outOfStock = available <= 0;
            const atMax = inCart >= available;

            return (
              <div
                key={item.id}
                className={`bg-white rounded-2xl border p-3.5 sm:p-4 flex items-center justify-between gap-3 transition-all ${
                  outOfStock
                    ? 'border-red-200 bg-red-50/40 opacity-80'
                    : inCart > 0
                    ? 'border-amber-400/90 bg-amber-50/25 shadow-xs ring-1 ring-amber-400/30'
                    : 'border-slate-200 hover:border-slate-300 shadow-xs'
                }`}
              >
                {/* Item Info */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">
                      {item.name}
                    </h3>
                    {outOfStock && (
                      <span className="shrink-0 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                        {t('sales:take.badge.outOfStock')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                    <span>{translateUnit(t, item.unit)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-semibold inline-flex items-center gap-1 ${
                        isLow ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {isLow ? <AlertTriangle className="w-3 h-3" /> : null}
                      <span className="font-mono tabular-nums">{item.currentStock}</span> {t('sales:take.label.inStorage')}
                    </span>
                    {item.barcode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {item.barcode}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Tactile Counter Buttons (>= 44px hitbox) with +5 fast increment */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => handleUpdateQty(item.name, -1)}
                    disabled={inCart <= 0}
                    className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                      inCart > 0
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 active:scale-95'
                        : 'bg-slate-50 text-slate-300 cursor-not-allowed'
                    }`}
                    aria-label={t('sales:take.aria.decrease', { name: item.name })}
                  >
                    <Minus className="w-4 h-4" />
                  </button>

                  <div className="w-9 text-center font-mono font-bold text-base text-slate-900 tabular-nums">
                    {inCart}
                  </div>

                  <button
                    onClick={() => handleUpdateQty(item.name, 1)}
                    disabled={outOfStock || atMax}
                    className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all shadow-xs ${
                      outOfStock || atMax
                        ? 'bg-slate-100 text-slate-300 cursor-not-allowed'
                        : 'bg-slate-900 hover:bg-slate-800 text-white active:scale-95'
                    }`}
                    aria-label={t('sales:take.aria.increase', { name: item.name })}
                  >
                    <Plus className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => handleUpdateQty(item.name, 5)}
                    disabled={outOfStock || atMax}
                    className={`h-11 px-2.5 rounded-xl text-xs font-mono font-bold hidden sm:flex items-center justify-center transition-colors ${
                      outOfStock || atMax
                        ? 'bg-slate-50 text-slate-300 cursor-not-allowed'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700 active:scale-95'
                    }`}
                    title={t('sales:take.button.quickAdd5')}
                  >
                    {t('sales:take.button.quickAdd5')}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Floating Bottom Cart Bar */}
      {cartLines > 0 && (
        <div className="fixed bottom-16 sm:bottom-6 start-0 end-0 z-40 px-4 max-w-lg mx-auto">
          <div className="bg-slate-900 text-white rounded-2xl p-3.5 sm:p-4 shadow-2xl border border-slate-700 flex items-center justify-between gap-4 animate-in slide-in-from-bottom-3 duration-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold font-mono text-sm shrink-0">
                {cartLines}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {t('sales:take.cart.takingTo', { destination })}
                </div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {t('sales:take.cart.itemsTotal', { cartLines, unit: cartLines === 1 ? t('sales:take.cart.item') : t('sales:take.cart.items'), total: totalUnitsInCart })}
                </div>
              </div>
            </div>

            <button
              onClick={openReview}
              disabled={isSubmitting}
              className="h-11 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-95 text-white font-bold text-xs sm:text-sm flex items-center gap-2 transition-all shadow-md shadow-amber-900/30 whitespace-nowrap shrink-0"
            >
                {isSubmitting ? (
                  <span>{t('sales:take.button.recording')}</span>
                ) : (
                  <>
                    <span>{t('sales:take.button.confirmTransfer')}</span>
                  <ArrowRight className="w-4 h-4 rtl-flip" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Review cart before recording the take */}
      {isReviewOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[85dvh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{t('sales:take.cart.reviewTitle')}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">{t('sales:take.cart.reviewSubtitle')}</p>
              </div>
              <button
                onClick={() => setIsReviewOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center"
                aria-label={t('sales:take.cart.back')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
              {Object.entries(cart).map(([name, qty]) => (
                <div key={name} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 truncate">{name}</p>
                    <p className="text-[10px] text-slate-500">
                      {t('sales:take.cart.available', { qty: stockByName[name] ?? 0 })}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">×{qty}</span>
                  <button
                    onClick={() => removeLine(name)}
                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center"
                    aria-label={t('sales:take.cart.remove', { name })}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('sales:take.cart.itemsTotal', { cartLines, unit: cartLines === 1 ? t('sales:take.cart.item') : t('sales:take.cart.items'), total: totalUnitsInCart })}</span>
              </div>
              <button
                onClick={confirmTake}
                disabled={isSubmitting || cartLines === 0}
                className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                {isSubmitting ? t('sales:take.button.recording') : t('sales:take.button.confirmTransfer')}
                <ArrowRight className="w-4 h-4 rtl-flip" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Camera Barcode/QR Scanner */}
      {canScan && (
        <CameraScannerModal
          isOpen={isScannerOpen}
          onClose={() => setIsScannerOpen(false)}
          onScanItem={handleItemScanned}
          onUnknownCode={(code) => {
            setIsScannerOpen(false);
            onUnknownBarcode?.(code);
          }}
          items={items}
          title={t('sales:take.scanner.title', { destination })}
          subtitle={t('sales:take.scanner.subtitle')}
        />
      )}

      {/* Print Shelf Stickers */}
      <PrintLabelsModal
        isOpen={isLabelsOpen}
        onClose={() => setIsLabelsOpen(false)}
        items={items}
        cafeName={cafeName}
      />
    </div>
  );
};
