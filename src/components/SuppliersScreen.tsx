import React, { useState } from 'react';
import { Truck, Phone, Mail, Calendar, CreditCard, ExternalLink, Plus, Pencil, Trash2, X } from 'lucide-react';
import { Supplier } from '../types/stock';

interface SuppliersScreenProps {
  suppliers: Supplier[];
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
  canManage = false,
  onSaveSupplier,
  onDeleteSupplier
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<Supplier, 'id'>>(EMPTY_FORM);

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
            <span>Vendor &amp; Supplier Directory</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Direct distributor contacts, payment terms, delivery schedules, and order minimums
          </p>
        </div>
        {canManage && (
          <button
            onClick={openAdd}
            className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>Add Supplier</span>
          </button>
        )}
      </div>

      {suppliers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Truck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700">No suppliers yet</p>
          <p className="text-xs text-slate-500 mt-1">
            {canManage ? 'Add your first vendor or distributor to start building your directory.' : 'No vendors have been added for this business yet.'}
          </p>
          {canManage && (
            <button
              onClick={openAdd}
              className="mt-4 h-9 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Supplier
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suppliers.map(sup => (
            <div
              key={sup.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition-colors"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">{sup.name}</h3>
                    <div className="text-xs font-medium text-amber-600">{sup.category}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {canManage && (
                      <>
                        <button
                          onClick={() => openEdit(sup)}
                          className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-700"
                          title="Edit supplier"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteSupplier?.(sup.id)}
                          className="w-8 h-8 rounded-lg hover:bg-red-50 flex items-center justify-center text-slate-400 hover:text-red-600"
                          title="Remove supplier"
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
                    <span className="text-slate-400">Representative</span>
                    <span className="font-semibold text-slate-800">{sup.contactPerson || '—'}</span>
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1 border-b border-slate-50">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" /> Phone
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
                      <Mail className="w-3.5 h-3.5 text-slate-400" /> Email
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
                      <CreditCard className="w-3.5 h-3.5 text-slate-400" /> Payment Terms
                    </span>
                    <span className="font-medium text-slate-800">{sup.paymentTerms || '—'}</span>
                  </div>

                  <div className="flex items-center justify-between text-slate-600 py-1">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" /> Delivery Days
                    </span>
                    <span className="font-medium text-slate-800 text-right">{sup.deliveryDays || '—'}</span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-2">
                <a
                  href={`tel:${sup.phone}`}
                  className="flex-1 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Call Vendor</span>
                </a>
                <a
                  href={`https://wa.me/${sup.phone.replace(/[^0-9]/g, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 h-9 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>WhatsApp</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <Truck className="w-5 h-5 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingId ? 'Edit Supplier' : 'Add New Supplier'}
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
                  <label className="block font-semibold text-slate-700 mb-1">Supplier Name *</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={e => setField('name', e.target.value)}
                    placeholder="e.g. Highlands Dairy Ltd"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={e => setField('category', e.target.value)}
                    placeholder="e.g. Dairy & Milks"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Contact Person</label>
                  <input
                    type="text"
                    value={form.contactPerson}
                    onChange={e => setField('contactPerson', e.target.value)}
                    placeholder="e.g. Sarah Kimani"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={e => setField('phone', e.target.value)}
                    placeholder="e.g. +254 712 345 678"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={e => setField('email', e.target.value)}
                  placeholder="e.g. orders@supplier.com"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={form.paymentTerms}
                    onChange={e => setField('paymentTerms', e.target.value)}
                    placeholder="e.g. Net 30"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Delivery Days</label>
                  <input
                    type="text"
                    value={form.deliveryDays}
                    onChange={e => setField('deliveryDays', e.target.value)}
                    placeholder="e.g. Mon, Wed, Fri"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Minimum Order</label>
                <input
                  type="text"
                  value={form.minimumOrder}
                  onChange={e => setField('minimumOrder', e.target.value)}
                  placeholder="e.g. $200 or 10 crates"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-400" />
                  <span>{editingId ? 'Save Changes' : 'Add Supplier'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
