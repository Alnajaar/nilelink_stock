import React, { useMemo, useState } from 'react';
import { Truck, Phone, Mail, Calendar, CreditCard, ExternalLink, Plus, Pencil, Trash2, X, Search } from 'lucide-react';
import { StockItem, Supplier } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';
import { getBusinessTypeCopyKey, isRetailSupplierDirectoryEnabled } from '../businessTypes';

interface SuppliersScreenProps {
  suppliers: Supplier[];
  items?: StockItem[];
  businessType?: string | null;
  canManage?: boolean;
  onSaveSupplier?: (supplier: Supplier) => void;
  onDeleteSupplier?: (supplierId: string) => void;
}

const EMPTY_FORM: Omit<Supplier, 'id'> = {
  name: '',
  category: '',
  contactPerson: '',
  phone: '',
  email: '',
  paymentTerms: '',
  deliveryDays: '',
  minimumOrder: ''
};

export const SuppliersScreen: React.FC<SuppliersScreenProps> = ({
  suppliers,
  items = [],
  businessType,
  canManage = false,
  onSaveSupplier,
  onDeleteSupplier
}) => {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<Supplier, 'id'>>(EMPTY_FORM);
  const [query, setQuery] = useState('');
  const isRetail = isRetailSupplierDirectoryEnabled(businessType);

  const linkedItems = useMemo(() => {
    const grouped = new Map<string, StockItem[]>();
    items.forEach(item => {
      if (!item.supplierId) return;
      const list = grouped.get(item.supplierId) ?? [];
      list.push(item);
      grouped.set(item.supplierId, list);
    });
    return grouped;
  }, [items]);

  const visibleSuppliers = useMemo(() => {
    if (!isRetail || !query.trim()) return suppliers;
    const needle = query.trim().toLowerCase();
    return suppliers.filter(supplier => {
      const names = [supplier.name, supplier.category, supplier.contactPerson, supplier.email]
        .filter(Boolean).join(' ').toLowerCase();
      const assigned = (linkedItems.get(supplier.id) ?? []).map(item => item.name).join(' ').toLowerCase();
      return names.includes(needle) || assigned.includes(needle);
    });
  }, [isRetail, linkedItems, query, suppliers]);

  const openAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setIsOpen(true);
  };

  const openEdit = (supplier: Supplier) => {
    setEditingId(supplier.id);
    setForm({ ...EMPTY_FORM, ...supplier });
    setIsOpen(true);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || !onSaveSupplier) return;
    onSaveSupplier({
      id: editingId || crypto.randomUUID(),
      name: form.name.trim(),
      category: form.category.trim() || 'General',
      contactPerson: form.contactPerson.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      paymentTerms: form.paymentTerms.trim(),
      deliveryDays: form.deliveryDays.trim(),
      minimumOrder: form.minimumOrder?.trim() || ''
    });
    setIsOpen(false);
  };

  const setField = (key: keyof Omit<Supplier, 'id'>, value: string) =>
    setForm(prev => ({ ...prev, [key]: value }));

  return (
    <div className="max-w-4xl mx-auto pb-20 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Truck className="w-5 h-5 text-amber-600" />
            <span>{t('admin:suppliers.screen.title')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isRetail
              ? t(getBusinessTypeCopyKey(businessType, 'suppliers.screenSubtitle'))
              : t('admin:suppliers.screen.subtitle')}
          </p>
        </div>
        {canManage && (
          <button
            onClick={openAdd}
            data-testid="supplier-add-button"
            className={`${isRetail
              ? 'retail-primary'
              : 'h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-white'} px-3.5 text-xs font-semibold flex items-center gap-1.5 transition-colors`}
          >
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('admin:suppliers.button.add')}</span>
          </button>
        )}
      </div>

      {isRetail && (
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            data-testid="retail-supplier-search"
            placeholder={t(getBusinessTypeCopyKey(businessType, 'suppliers.searchPlaceholder'))}
            className="retail-input w-full ps-9 pe-3 text-xs"
          />
        </div>
      )}

      {visibleSuppliers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Truck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700">
            {isRetail && query.trim()
              ? t(getBusinessTypeCopyKey(businessType, 'suppliers.noMatches'), { query: query.trim() })
              : t('admin:suppliers.empty.title')}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {canManage ? t('admin:suppliers.empty.manageHint') : t('admin:suppliers.empty.readOnlyHint')}
          </p>
          {canManage && (
            <button
              onClick={openAdd}
              className="mt-4 h-9 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> {t('admin:suppliers.button.add')}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleSuppliers.map(sup => {
            const assigned = linkedItems.get(sup.id) ?? [];
            return (
            <div
              key={sup.id}
              data-testid={`supplier-card-${sup.id}`}
              className={isRetail
                ? 'retail-card p-5 shadow-xs flex flex-col justify-between'
                : 'bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-colors'}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">{sup.name}</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-amber-600">{sup.category}</span>
                      {isRetail && (
                        <span
                          data-testid={`supplier-linked-count-${sup.id}`}
                          className="retail-chip"
                        >
                          {t('admin:suppliers.retail.linkedCount', { count: assigned.length })}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {canManage && (
                      <>
                        <button
                          onClick={() => openEdit(sup)}
                          className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700"
                          title={t('admin:suppliers.action.edit')}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteSupplier?.(sup.id)}
                          className="w-8 h-8 rounded-lg hover:bg-red-50 flex items-center justify-center text-slate-400 hover:text-red-600"
                          title={t('admin:suppliers.action.remove')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-400">
                      <Truck className="w-4 h-4" />
                    </div>
                  </div>
                </div>

                <div className="space-y-2 mt-4 text-xs">
                  <div className="flex items-center justify-between text-slate-600 py-1 border-b border-slate-50">
                    <span className="text-slate-400">{t('admin:suppliers.field.representative')}</span>
                    <span className="font-semibold text-slate-800">{sup.contactPerson || '—'}</span>
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1 border-b border-slate-50">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" /> {t('admin:suppliers.field.phone')}
                    </span>
                    {sup.phone ? (
                      <a href={`tel:${sup.phone}`} className="font-mono font-medium text-amber-600 hover:underline">
                        {sup.phone}
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1 border-b border-slate-50">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-slate-400" /> {t('admin:suppliers.field.email')}
                    </span>
                    {sup.email ? (
                      <a href={`mailto:${sup.email}`} className="text-slate-700 hover:underline truncate max-w-[180px]">
                        {sup.email}
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1 border-b border-slate-50">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5 text-slate-400" /> {t('admin:suppliers.field.paymentTerms')}
                    </span>
                    <span className="font-medium text-slate-800">{sup.paymentTerms || '—'}</span>
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" /> {t('admin:suppliers.field.deliveryDays')}
                    </span>
                    <span className="font-medium text-slate-800 text-end">{sup.deliveryDays || '—'}</span>
                  </div>
                </div>
              </div>

              {isRetail && (
                <div
                  data-testid={`supplier-linked-items-${sup.id}`}
                  className="mt-4 rounded-xl border border-slate-100 bg-slate-50/70 p-3"
                >
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {t('admin:suppliers.retail.linkedItems')}
                  </p>
                  {assigned.length === 0 ? (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {t('admin:suppliers.retail.noLinkedItems')}
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1">
                      {assigned.slice(0, 5).map(item => (
                        <li key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate font-medium text-slate-800">{item.name}</span>
                          <span className="shrink-0 font-mono text-slate-500">{item.currentStock} {item.unit}</span>
                        </li>
                      ))}
                      {assigned.length > 5 && (
                        <li className="text-[11px] text-slate-500">
                          {t('admin:suppliers.retail.moreItems', { count: assigned.length - 5 })}
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-2">
                <a
                  href={`tel:${sup.phone}`}
                  className="flex-1 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>{t('admin:suppliers.action.callVendor')}</span>
                </a>
                <a
                  href={`https://wa.me/${sup.phone.replace(/[^0-9]/g, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 h-9 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>{t('admin:suppliers.action.whatsapp')}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <Truck className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingId ? t('admin:suppliers.modal.editTitle') : t('admin:suppliers.modal.addTitle')}
                </h3>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={submit} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.name')}</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={e => setField('name', e.target.value)}
                    data-testid="supplier-name-input"
                    placeholder={t('admin:suppliers.placeholder.name')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.category')}</label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={e => setField('category', e.target.value)}
                    data-testid="supplier-category-input"
                    placeholder={t('admin:suppliers.placeholder.category')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.contactPerson')}</label>
                  <input
                    type="text"
                    value={form.contactPerson}
                    onChange={e => setField('contactPerson', e.target.value)}
                    placeholder={t('admin:suppliers.placeholder.contactPerson')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.phone')}</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={e => setField('phone', e.target.value)}
                    placeholder={t('admin:suppliers.placeholder.phone')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.email')}</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={e => setField('email', e.target.value)}
                  placeholder={t('admin:suppliers.placeholder.email')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.paymentTerms')}</label>
                  <input
                    type="text"
                    value={form.paymentTerms}
                    onChange={e => setField('paymentTerms', e.target.value)}
                    placeholder={t('admin:suppliers.placeholder.paymentTerms')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.deliveryDays')}</label>
                  <input
                    type="text"
                    value={form.deliveryDays}
                    onChange={e => setField('deliveryDays', e.target.value)}
                    placeholder={t('admin:suppliers.placeholder.deliveryDays')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('admin:suppliers.field.minimumOrder')}</label>
                <input
                  type="text"
                  value={form.minimumOrder}
                  onChange={e => setField('minimumOrder', e.target.value)}
                  placeholder={t('admin:suppliers.placeholder.minimumOrder')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  {t('admin:suppliers.button.cancel')}
                </button>
                <button
                  type="submit"
                  data-testid="supplier-submit"
                  className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-400" />
                  <span>{editingId ? t('admin:suppliers.button.saveChanges') : t('admin:suppliers.button.add')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
