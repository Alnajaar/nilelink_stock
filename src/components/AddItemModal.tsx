import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { X, Plus, Layers, ScanLine, Upload } from 'lucide-react';
import { StockItem, Supplier } from '../types/stock';
import { CameraScannerModal } from './CameraScannerModal';
import { getCatalogCategories } from '../data/supermarketSeed';
import { translateCategory } from '../i18n/lookup';
import { createItemImage, ItemImageError } from '../services/itemImage';
import { ApiService } from '../services/apiService';
import { getBusinessType } from '../businessTypes';

interface AddItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddItem: (item: Partial<StockItem>) => void;
  suppliers: Supplier[];
  initialBarcode?: string;
  businessType?: string | null;
  tenantId?: string;
}

const parseSellingPriceMinor = (value: string): number | null => {
  const normalized = value.trim();
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(normalized)) return null;

  const separator = normalized.includes(',') ? ',' : '.';
  const [whole = '0', fraction = ''] = normalized.split(separator);
  const minor = Number(`${whole || '0'}${fraction.padEnd(2, '0')}`);
  return Number.isFinite(minor) && Number.isSafeInteger(minor) ? minor : null;
};

export const AddItemModal: React.FC<AddItemModalProps> = ({
  isOpen,
  onClose,
  onAddItem,
  suppliers,
  initialBarcode,
  businessType,
  tenantId
}) => {
  const { t } = useI18n();
  const [tenantCategories, setTenantCategories] = useState<string[]>([]);
  const categories = useMemo(() => {
    const names = new Set<string>(getCatalogCategories(businessType));
    for (const name of tenantCategories) names.add(name);
    return Array.from(names);
  }, [businessType, tenantCategories]);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Dairy');
  const [customCategory, setCustomCategory] = useState('');
  const [unit, setUnit] = useState('Liters');
  const [barcode, setBarcode] = useState(initialBarcode || '');
  const [openingStock, setOpeningStock] = useState('50');
  const [minLevel, setMinLevel] = useState('30');
  const [maxLevel, setMaxLevel] = useState('100');
  const [unitCost, setUnitCost] = useState('2.50');
  const [supplierId, setSupplierId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [sellingPriceError, setSellingPriceError] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const imageFileRef = useRef<HTMLInputElement | null>(null);
  const isSupermarket = getBusinessType(businessType) === 'supermarket';

  useEffect(() => {
    if (isOpen) {
      setBarcode(initialBarcode || '');
      setImageUrl('');
      setImageError('');
      setSellingPrice('');
      setSellingPriceError('');
    }
  }, [isOpen, initialBarcode]);

  useEffect(() => {
    if (!isOpen || !tenantId) return;
    let cancelled = false;
    void ApiService.getInventoryCategories(tenantId)
      .then(list => {
        if (!cancelled) setTenantCategories(list.map(entry => entry.name));
      })
      .catch(() => {
        if (!cancelled) setTenantCategories([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tenantId]);

  useEffect(() => {
    if (category !== 'Custom' && !categories.includes(category)) {
      setCategory(categories[0] ?? 'Dairy');
    }
  }, [businessType, categories, category]);

  if (!isOpen) return null;

  const handleImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setImageUrl(await createItemImage(file));
      setImageError('');
    } catch (error) {
      const code = error instanceof ItemImageError ? error.code : 'process';
      setImageError(t(`sales:addItem.error.image${code.charAt(0).toUpperCase()}${code.slice(1)}`));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const sellPriceMinor = isSupermarket ? parseSellingPriceMinor(sellingPrice) : null;
    if (isSupermarket && sellPriceMinor === null) {
      setSellingPriceError(t('sales:addItem.error.sellingPrice'));
      return;
    }
    setSellingPriceError('');

    const finalCat = category === 'Custom' ? customCategory.trim() || 'General' : category;

    onAddItem({
      name: name.trim(),
      category: finalCat,
      unit: unit.trim() || 'pcs',
      barcode: barcode.trim() || undefined,
      openingStock: parseFloat(openingStock) || 0,
      currentStock: parseFloat(openingStock) || 0,
      minLevel: parseFloat(minLevel) || 0,
      maxLevel: parseFloat(maxLevel) || 0,
      unitCost: parseFloat(unitCost) || 0,
      supplierId: supplierId || undefined,
      imageUrl: imageUrl || undefined,
      ...(isSupermarket && sellPriceMinor !== null ? { sellPriceMinor } : {}),
      totalIn: 0,
      totalOut: 0,
      totalWaste: 0,
      lastUpdated: new Date().toISOString()
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-amber-600" />
            <h3 className="text-base font-bold text-slate-900">{t('sales:addItem.modal.title')}</h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.productName')}</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              data-testid="add-item-name"
              placeholder={t('sales:addItem.input.productNamePlaceholder')}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
              required
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.barcodeSku')}</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={barcode}
                onChange={e => setBarcode(e.target.value)}
                placeholder={t('sales:addItem.input.barcodePlaceholder')}
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
              />
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="h-[38px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 shrink-0"
                aria-label={t('sales:addItem.button.scanAria')}
                title={t('sales:addItem.button.scanTitle')}
              >
                <ScanLine className="w-4 h-4 text-amber-400" />
                <span className="hidden sm:inline">{t('sales:addItem.button.scan')}</span>
              </button>
            </div>
          </div>

          {isSupermarket && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.image')}</label>
              <div className="flex items-center gap-3">
                <div data-testid="add-item-image-preview" className="h-14 w-14 shrink-0 grid place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100 text-slate-400 font-bold">
                  {imageUrl
                    ? <img src={imageUrl} alt={t('sales:addItem.a11y.imagePreview')} className="h-full w-full object-cover" />
                    : '+' }
                </div>
                <input
                  ref={imageFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                  data-testid="add-item-image"
                  className="hidden"
                  onChange={e => void handleImage(e)}
                />
                <button
                  type="button"
                  onClick={() => imageFileRef.current?.click()}
                  className="h-9 px-3 rounded-xl border border-slate-300 text-slate-700 font-semibold flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" /> {t('sales:addItem.button.uploadImage')}
                </button>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="h-9 px-3 rounded-xl text-red-600 font-semibold"
                  >
                    {t('sales:addItem.button.removeImage')}
                  </button>
                )}
              </div>
              {imageError && <p role="alert" className="mt-1 text-[11px] text-red-600">{imageError}</p>}
            </div>
          )}

          {isSupermarket && (
            <div>
              <label htmlFor="add-item-selling-price" className="block font-semibold text-slate-700 mb-1">
                {t('sales:addItem.label.sellingPrice')}
              </label>
              <input
                id="add-item-selling-price"
                type="text"
                inputMode="decimal"
                value={sellingPrice}
                onChange={event => {
                  setSellingPrice(event.target.value);
                  setSellingPriceError('');
                }}
                data-testid="add-item-selling-price"
                placeholder={t('sales:addItem.input.sellingPricePlaceholder')}
                aria-invalid={Boolean(sellingPriceError)}
                aria-describedby={sellingPriceError ? 'add-item-selling-price-error' : undefined}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
              {sellingPriceError && (
                <p id="add-item-selling-price-error" role="alert" className="mt-1 text-[11px] text-red-600">
                  {sellingPriceError}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.department')}</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
              >
                {categories.map(option => (
                  <option key={option} value={option}>{translateCategory(t, option)}</option>
                ))}
                <option value="Custom">{t('sales:addItem.option.customCategory')}</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.unit')}</label>
              <input
                type="text"
                value={unit}
                onChange={e => setUnit(e.target.value)}
                placeholder={t('sales:addItem.input.unitPlaceholder')}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
            </div>
          </div>

          {category === 'Custom' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.customCategory')}</label>
              <input
                type="text"
                value={customCategory}
                onChange={e => setCustomCategory(e.target.value)}
                placeholder={t('sales:addItem.input.customCategoryPlaceholder')}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.openingStock')}</label>
              <input
                type="number"
                step="any"
                min="0"
                value={openingStock}
                onChange={e => setOpeningStock(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.minLevel')}</label>
              <input
                type="number"
                step="any"
                min="0"
                value={minLevel}
                onChange={e => setMinLevel(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.maxLevel')}</label>
              <input
                type="number"
                step="any"
                min="0"
                value={maxLevel}
                onChange={e => setMaxLevel(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.unitCost')}</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={e => setUnitCost(e.target.value)}
                placeholder={t('sales:addItem.input.unitCostPlaceholder')}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-slate-800 focus:outline-none focus:border-slate-800"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">{t('sales:addItem.label.supplier')}</label>
              <select
                value={supplierId}
                onChange={e => setSupplierId(e.target.value)}
                data-testid="add-item-supplier"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
              >
                <option value="">{t('sales:addItem.option.noneSupplier')}</option>
                {suppliers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              {t('sales:addItem.button.cancel')}
            </button>
            <button
              type="submit"
              data-testid="add-item-submit"
              className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('sales:addItem.button.save')}</span>
            </button>
          </div>
        </form>
      </div>

      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanItem={() => {}}
        items={[]}
        title={t('sales:addItem.scanner.title')}
        subtitle={t('sales:addItem.scanner.subtitle')}
        onRawCode={code => {
          setBarcode(code.trim());
          setIsScannerOpen(false);
        }}
      />
    </div>
  );
};
