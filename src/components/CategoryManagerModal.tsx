import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Palette, Plus, Save, Trash2, Upload, X } from 'lucide-react';
import { ApiService } from '../services/apiService';
import { createItemImage, ItemImageError } from '../services/itemImage';
import { isSafeItemImageUrl } from '../../shared/itemImage';
import type { StockCategory } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';

interface CategoryManagerModalProps {
  isOpen: boolean;
  tenantId: string;
  categories: StockCategory[];
  onClose: () => void;
  onChanged: (categories: StockCategory[]) => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

const COLOR_PRESETS = [
  '#0F766E', '#0369A1', '#7C3AED', '#BE123C', '#B45309',
  '#15803D', '#4338CA', '#C2410C', '#475569', '#A21CAF'
];

interface Draft {
  id?: string;
  previousName?: string;
  name: string;
  nameAr: string;
  color: string;
  imageUrl: string;
  sortOrder: number;
}

const EMPTY_DRAFT: Draft = { name: '', nameAr: '', color: COLOR_PRESETS[0], imageUrl: '', sortOrder: 0 };

export const CategoryManagerModal: React.FC<CategoryManagerModalProps> = ({
  isOpen,
  tenantId,
  categories,
  onClose,
  onChanged,
  onShowToast
}) => {
  const { t, language } = useI18n();
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [imageError, setImageError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const sorted = useMemo(
    () => [...categories].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)),
    [categories]
  );

  useEffect(() => {
    if (!isOpen) {
      setDraft(EMPTY_DRAFT);
      setImageError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const beginEdit = (category: StockCategory) => {
    setDraft({
      id: category.id,
      previousName: category.name,
      name: category.name,
      nameAr: category.nameAr ?? '',
      color: category.color || COLOR_PRESETS[0],
      imageUrl: category.imageUrl ?? '',
      sortOrder: category.sortOrder ?? 0
    });
    setImageError('');
  };

  const reload = async () => {
    const next = await ApiService.getInventoryCategories(tenantId);
    onChanged(next);
  };

  const save = async () => {
    if (!draft.name.trim() || saving) return;
    setSaving(true);
    try {
      await ApiService.saveInventoryCategory(tenantId, {
        id: draft.id,
        previousName: draft.previousName,
        name: draft.name.trim(),
        nameAr: draft.nameAr.trim() || undefined,
        color: draft.color,
        imageUrl: draft.imageUrl || undefined,
        sortOrder: draft.sortOrder
      });
      await reload();
      setDraft(EMPTY_DRAFT);
      onShowToast(t('stock:inventoryScale.category.saved'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : 'request_failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (category: StockCategory) => {
    if (!window.confirm(t('stock:inventoryScale.category.confirmDelete', { name: category.name }))) return;
    try {
      await ApiService.deleteInventoryCategory(tenantId, category.id);
      await reload();
      if (draft.id === category.id) setDraft(EMPTY_DRAFT);
      onShowToast(t('stock:inventoryScale.category.deleted'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : 'request_failed', 'err');
    }
  };

  const handleImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      setDraft(current => ({ ...current, imageUrl: '' }));
      const dataUrl = await createItemImage(file);
      setDraft(current => ({ ...current, imageUrl: dataUrl }));
      setImageError('');
    } catch (error) {
      const code = error instanceof ItemImageError ? error.code : 'process';
      setImageError(t(`sales:addItem.error.image${code.charAt(0).toUpperCase()}${code.slice(1)}`));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <Palette className="h-5 w-5 text-amber-600" />
              {t('stock:inventoryScale.category.title')}
            </h2>
            <p className="mt-1 text-xs text-slate-500">{t('stock:inventoryScale.category.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('stock:inventoryScale.category.close')}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 gap-0 overflow-y-auto md:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-h-0 border-b border-slate-100 p-5 md:border-b-0 md:border-e">
            {sorted.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                {t('stock:inventoryScale.category.empty')}
              </p>
            ) : (
              <ul className="space-y-2" data-testid="category-manager-list">
                {sorted.map(category => (
                  <li
                    key={category.id}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5"
                  >
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg text-white"
                      style={{ backgroundColor: category.color || '#334155' }}
                    >
                      {category.imageUrl && isSafeItemImageUrl(category.imageUrl) ? (
                        <img src={category.imageUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="text-xs font-bold">
                          {(language === 'ar' && category.nameAr ? category.nameAr : category.name).charAt(0)}
                        </span>
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {language === 'ar' && category.nameAr ? category.nameAr : category.name}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">{category.name}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => beginEdit(category)}
                      className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                    >
                      {t('stock:inventoryScale.category.edit')}
                    </button>
                    {!category.legacy && (
                      <button
                        type="button"
                        onClick={() => void remove(category)}
                        aria-label={t('stock:inventoryScale.category.delete')}
                        className="grid h-8 w-8 place-items-center rounded-lg text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              {draft.id ? <Save className="h-4 w-4 text-amber-600" /> : <Plus className="h-4 w-4 text-amber-600" />}
              {draft.id ? t('stock:inventoryScale.category.edit') : t('stock:inventoryScale.category.add')}
            </h3>
            <div className="mt-3 space-y-3 text-xs">
              <label className="block">
                <span className="mb-1 block font-semibold text-slate-700">{t('stock:inventoryScale.category.name')}</span>
                <input
                  data-testid="category-manager-name"
                  value={draft.name}
                  onChange={event => setDraft(current => ({ ...current, name: event.target.value }))}
                  placeholder={t('stock:inventoryScale.category.namePlaceholder')}
                  maxLength={80}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-800 focus:border-slate-800 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-semibold text-slate-700">{t('stock:inventoryScale.category.nameAr')}</span>
                <input
                  data-testid="category-manager-name-ar"
                  value={draft.nameAr}
                  onChange={event => setDraft(current => ({ ...current, nameAr: event.target.value }))}
                  dir="rtl"
                  maxLength={80}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-800 focus:border-slate-800 focus:outline-none"
                />
              </label>

              <div>
                <span className="mb-1 block font-semibold text-slate-700">{t('stock:inventoryScale.category.color')}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_PRESETS.map(color => (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      aria-pressed={draft.color.toUpperCase() === color.toUpperCase()}
                      onClick={() => setDraft(current => ({ ...current, color }))}
                      className={`h-7 w-7 rounded-full border-2 ${draft.color.toUpperCase() === color.toUpperCase() ? 'border-slate-900' : 'border-white'}`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label={t('stock:inventoryScale.category.color')}
                    value={/^#[0-9a-fA-F]{6}$/.test(draft.color) ? draft.color : COLOR_PRESETS[0]}
                    onChange={event => setDraft(current => ({ ...current, color: event.target.value.toUpperCase() }))}
                    className="h-8 w-10 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1 block font-semibold text-slate-700">{t('stock:inventoryScale.category.image')}</span>
                <div className="flex items-center gap-3">
                  <div
                    className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100 text-slate-400"
                    style={draft.imageUrl ? undefined : { backgroundColor: `${draft.color}22` }}
                  >
                    {draft.imageUrl && isSafeItemImageUrl(draft.imageUrl) ? (
                      <img src={draft.imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <ImageIcon className="h-5 w-5" />
                    )}
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    data-testid="category-manager-image"
                    className="hidden"
                    onChange={event => void handleImage(event)}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 px-3 font-semibold text-slate-700"
                  >
                    <Upload className="h-3.5 w-3.5" /> {t('stock:inventoryScale.category.upload')}
                  </button>
                  {draft.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setDraft(current => ({ ...current, imageUrl: '' }))}
                      className="h-9 px-2 font-semibold text-red-600"
                    >
                      {t('stock:inventoryScale.category.removeImage')}
                    </button>
                  )}
                </div>
                {imageError && <p role="alert" className="mt-1 text-[11px] text-red-600">{imageError}</p>}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="category-manager-save"
                  disabled={!draft.name.trim() || saving}
                  onClick={() => void save()}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5 text-amber-400" />
                  {t('stock:inventoryScale.category.save')}
                </button>
                {draft.id && (
                  <button
                    type="button"
                    onClick={() => setDraft(EMPTY_DRAFT)}
                    className="h-10 rounded-xl bg-slate-100 px-3 font-semibold text-slate-700"
                  >
                    {t('stock:inventoryScale.category.cancel')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
