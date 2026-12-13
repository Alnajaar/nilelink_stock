import React, { useEffect, useState } from 'react';
import { Trash2, AlertOctagon, CheckCircle2, Camera, Clock } from 'lucide-react';
import { StockItem, WasteLog } from '../types/stock';
import { CameraScannerModal } from './CameraScannerModal';
import { WasteInsights } from './WasteInsights';
import { useI18n } from '../i18n/I18nProvider';
import { translateCategory, translateUnit } from '../i18n/lookup';
import { getBusinessType, getBusinessTypeCopyKey, type BusinessType } from '../businessTypes';

/** Maps a stored waste reason code to its translation key. */
const WASTE_REASON_KEYS: Record<string, string> = {
  'Expired / Past Best Before': 'stock:waste.reason.expired',
  'Expired / Curdled': 'stock:waste.reason.expiredCurdled',
  'Spilled on Bar / Counter': 'stock:waste.reason.spilled',
  'Dropped / Packaging Damaged': 'stock:waste.reason.dropped',
  'Grinder Calibration Purge': 'stock:waste.reason.grinder',
  'Burned / Overcooked Pastry': 'stock:waste.reason.burned',
  'Defective / Bad Supplier Batch': 'stock:waste.reason.defective',
  'Other': 'stock:waste.reason.other',
  'Other Spoilage': 'stock:waste.reason.otherSpoilage'
};

interface WasteReasonOption {
  value: string;
  key: string;
}

const HOSPITALITY_WASTE_REASONS: WasteReasonOption[] = [
  { value: 'Expired / Past Best Before', key: 'expired' },
  { value: 'Spilled on Bar / Counter', key: 'spilled' },
  { value: 'Dropped / Packaging Damaged', key: 'dropped' },
  { value: 'Grinder Calibration Purge', key: 'grinder' },
  { value: 'Burned / Overcooked Pastry', key: 'burned' },
  { value: 'Defective / Bad Supplier Batch', key: 'defective' },
  { value: 'Other', key: 'other' }
];

const WASTE_REASON_OPTIONS: Record<BusinessType, WasteReasonOption[]> = {
  coffee_shop: HOSPITALITY_WASTE_REASONS,
  restaurant: HOSPITALITY_WASTE_REASONS,
  supermarket: [
    { value: 'Expired / Past Best Before', key: 'expired' },
    { value: 'Damaged / Leaking', key: 'damaged' },
    { value: 'Dropped / Packaging Damaged', key: 'dropped' },
    { value: 'Defective / Bad Supplier Batch', key: 'defective' },
    { value: 'Inventory Count Adjustment', key: 'inventoryAdjustment' },
    { value: 'Other', key: 'other' }
  ]
};

interface WasteScreenProps {
  items: StockItem[];
  wasteLogs: WasteLog[];
  businessType?: string | null;
  onRecordWaste: (itemName: string, qty: number, reason: string, shift?: 'Morning' | 'Afternoon' | 'Night') => void;
  staffName: string;
  currency?: string;
  onUnknownBarcode?: (code: string) => void;
}

export const WasteScreen: React.FC<WasteScreenProps> = ({
  items,
  wasteLogs,
  businessType,
  onRecordWaste,
  staffName,
  currency = 'USD',
  onUnknownBarcode
}) => {
  const { t, formatDate, formatNumber } = useI18n();
  const resolvedBusinessType = getBusinessType(businessType);
  const reasonOptions = WASTE_REASON_OPTIONS[resolvedBusinessType];
  const [selectedItemName, setSelectedItemName] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('Expired / Past Best Before');
  const [shift, setShift] = useState<'Morning' | 'Afternoon' | 'Night'>(() => {
    const hour = new Date().getHours();
    if (hour >= 6 && hour < 14) return 'Morning';
    if (hour >= 14 && hour < 22) return 'Afternoon';
    return 'Night';
  });
  const [customReason, setCustomReason] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  useEffect(() => {
    if (!reasonOptions.some(option => option.value === reason)) {
      setReason(reasonOptions[0].value);
    }
  }, [reason, reasonOptions]);

  const selectedItem = items.find(i => i.name === selectedItemName);

  const handleItemScanned = (scannedItem: StockItem) => {
    setSelectedItemName(scannedItem.name);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseFloat(qty);
    if (!selectedItemName || isNaN(num) || num <= 0) return;

    const finalReason = reason === 'Other' ? customReason || 'Other Spoilage' : reason;
    onRecordWaste(selectedItemName, num, finalReason, shift);

    setQty('');
    setCustomReason('');
  };

  return (
    <div className="max-w-4xl mx-auto pb-20 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-red-600" />
            <span>{t('stock:waste.screen.title')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('stock:waste.screen.subtitle')}
          </p>
        </div>

        <button
          onClick={() => setIsScannerOpen(true)}
          className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs shrink-0 self-start sm:self-auto"
        >
          <Camera className="w-3.5 h-3.5 text-amber-400" />
          <span>{t('stock:waste.button.scanWasted')}</span>
        </button>
      </div>

      {/* Waste Insights Visualization Component */}
      <WasteInsights wasteLogs={wasteLogs} items={items} currency={currency} />

      {/* Log Waste Form */}
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-700">
              {t('stock:waste.label.selectItem')}
            </label>
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="text-xs text-amber-600 hover:underline flex items-center gap-1 font-semibold"
            >
              <Camera className="w-3 h-3" />
              <span>{t('stock:waste.button.scanBarcode')}</span>
            </button>
          </div>
          <select
            value={selectedItemName}
            onChange={e => setSelectedItemName(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-slate-800"
            required
          >
            <option value="">{t('stock:waste.option.chooseItem')}</option>
            {items.map(it => (
              <option key={it.id} value={it.name}>
                {t('stock:waste.option.itemSummary', { name: it.name, unit: translateUnit(t, it.unit), stock: it.currentStock })}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('stock:waste.label.qtyWasted', { unit: selectedItem ? `(${translateUnit(t, selectedItem.unit)})` : '' })}
            </label>
            <input
              type="number"
              step="any"
              min="0.1"
              value={qty}
              onChange={e => setQty(e.target.value)}
              placeholder={t('stock:waste.input.qtyPlaceholder')}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-mono text-slate-800 focus:outline-none focus:border-slate-800"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('stock:waste.label.shift')}
            </label>
            <select
              value={shift}
              onChange={e => setShift(e.target.value as any)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-slate-800"
            >
              <option value="Morning">{t('stock:waste.option.shiftMorning')}</option>
              <option value="Afternoon">{t('stock:waste.option.shiftAfternoon')}</option>
              <option value="Night">{t('stock:waste.option.shiftNight')}</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('stock:waste.label.reasonCode')}
            </label>
            <select
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-slate-800"
            >
              {reasonOptions.map(option => (
                <option key={option.value} value={option.value}>
                  {t(getBusinessTypeCopyKey(resolvedBusinessType, `waste.reason.${option.key}`))}
                </option>
              ))}
            </select>
          </div>
        </div>

        {reason === 'Other' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('stock:waste.label.specificReason')}
            </label>
            <input
              type="text"
              value={customReason}
              onChange={e => setCustomReason(e.target.value)}
              placeholder={t('stock:waste.input.reasonPlaceholder')}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-800 focus:outline-none focus:border-slate-800"
              required
            />
          </div>
        )}

        <button
          type="submit"
          disabled={!selectedItemName || !qty}
          className="w-full h-11 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold text-xs sm:text-sm rounded-xl transition-colors flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] mt-2"
        >
          <AlertOctagon className="w-4 h-4" />
          <span>{t('stock:waste.button.confirm')}</span>
        </button>
      </form>

      {/* Recent Waste Log Table */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <h3 className="text-sm font-bold text-slate-900 mb-3">{t('stock:waste.table.title')}</h3>
        {wasteLogs.length === 0 ? (
          <div className="text-center py-6 text-slate-400 text-xs">
            {t('stock:waste.table.empty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400">
                  <th className="pb-2 font-medium">{t('stock:waste.table.timeShift')}</th>
                  <th className="pb-2 font-medium">{t('stock:waste.table.item')}</th>
                  <th className="pb-2 font-medium text-end">{t('stock:waste.table.qty')}</th>
                  <th className="pb-2 font-medium">{t('stock:waste.table.reason')}</th>
                  <th className="pb-2 font-medium text-end">{t('stock:waste.table.loggedBy')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {wasteLogs.slice(0, 10).map(log => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 text-slate-500 font-sans text-[11px]">
                      <div>{formatDate(new Date(log.timestamp), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {log.shift === 'Afternoon' ? t('stock:waste.shift.afternoon') : log.shift === 'Night' ? t('stock:waste.shift.night') : t('stock:waste.shift.morning')}
                      </span>
                    </td>
                    <td className="py-2.5 font-semibold text-slate-800 font-sans">
                      {log.itemName}
                      <span className="block text-[10px] font-normal text-slate-400">{translateCategory(t, log.category)}</span>
                    </td>
                    <td className="py-2.5 text-end text-red-600 font-bold tabular-nums">
                      {formatNumber(log.qtyWasted)}
                    </td>
                    <td className="py-2.5 text-slate-600 font-sans text-[11px]">
                      {reasonOptions.some(option => option.value === log.reason)
                        ? t(getBusinessTypeCopyKey(resolvedBusinessType, `waste.reason.${reasonOptions.find(option => option.value === log.reason)?.key}`))
                        : resolvedBusinessType === 'supermarket'
                        ? t(getBusinessTypeCopyKey(resolvedBusinessType, 'waste.reason.other'))
                        : WASTE_REASON_KEYS[log.reason] ? t(WASTE_REASON_KEYS[log.reason]) : log.reason}
                    </td>
                    <td className="py-2.5 text-end text-slate-500 font-sans text-[11px]">
                      {log.recordedBy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Camera Scanner */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanItem={handleItemScanned}
        onUnknownCode={(code) => {
          setIsScannerOpen(false);
          onUnknownBarcode?.(code);
        }}
        items={items}
        title={t('stock:waste.scanner.title')}
        subtitle={t('stock:waste.scanner.subtitle')}
      />
    </div>
  );
};
