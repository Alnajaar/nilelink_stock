import React, { useEffect, useRef, useState } from 'react';
import {
  Layers,
  PackagePlus,
  Users,
  Truck,
  Clock3,
  Trash2,
  Pencil,
  Plus,
  ArrowRight,
  Save,
  X,
  CalendarClock,
  Building2,
  KeyRound,
  Upload,
  Sparkles,
  MapPin
} from 'lucide-react';
import { StockItem, Employee, Supplier, ShiftSchedule, CafeTenant, TenantWelcome } from '../types/stock';
import { InvitesPanel } from './InvitesPanel';

interface ManageScreenProps {
  items: StockItem[];
  employees: Employee[];
  suppliers: Supplier[];
  schedules: ShiftSchedule[];
  currency: string;
  tenant: CafeTenant;
  user: Employee;
  canManagePeople: boolean;
  canManageStore: boolean;
  onOpenAddItem: () => void;
  onDeleteItem: (itemId: string) => void;
  onSaveSchedules: (schedules: ShiftSchedule[]) => void;
  onSaveStoreProfile: (updates: Partial<CafeTenant>) => Promise<void>;
  onSaveWelcome: (welcome: TenantWelcome) => Promise<void>;
  onChangePassword: (currentPassword: string, nextPassword: string) => Promise<void>;
  onNavigateTab: (tab: any) => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const emptyDraft = (): ShiftSchedule => ({
  id: '',
  name: '',
  startTime: '09:00',
  endTime: '17:00',
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  active: true
});

export const ManageScreen: React.FC<ManageScreenProps> = ({
  items,
  employees,
  suppliers,
  schedules,
  currency,
  tenant,
  user,
  canManagePeople,
  canManageStore,
  onOpenAddItem,
  onDeleteItem,
  onSaveSchedules,
  onSaveStoreProfile,
  onSaveWelcome,
  onChangePassword,
  onNavigateTab,
  onShowToast
}) => {
  const [draft, setDraft] = useState<ShiftSchedule | null>(null);
  const [itemQuery, setItemQuery] = useState('');
  const [storeForm, setStoreForm] = useState({
    name: tenant.name,
    adminPhone: tenant.adminPhone || '',
    city: tenant.city || '',
    currency: tenant.currency || 'USD',
    locationLat: tenant.locationLat ?? null as number | null,
    locationLng: tenant.locationLng ?? null as number | null,
    geofenceRadiusMeters: tenant.geofenceRadiusMeters ?? 100,
    requireLocationForShift: Boolean(tenant.requireLocationForShift)
  });
  const [savingStore, setSavingStore] = useState(false);
  const welcome = tenant.welcome || {};
  const [welcomeForm, setWelcomeForm] = useState({
    title: welcome.title || '',
    body: welcome.body || '',
    imageUrl: welcome.imageUrl || '',
    highlights: (welcome.highlights || []).join('\n')
  });
  const [savingWelcome, setSavingWelcome] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [savingPassword, setSavingPassword] = useState(false);
  const welcomeFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setStoreForm({
      name: tenant.name,
      adminPhone: tenant.adminPhone || '',
      city: tenant.city || '',
      currency: tenant.currency || 'USD',
      locationLat: tenant.locationLat ?? null,
      locationLng: tenant.locationLng ?? null,
      geofenceRadiusMeters: tenant.geofenceRadiusMeters ?? 100,
      requireLocationForShift: Boolean(tenant.requireLocationForShift)
    });
  }, [tenant.id, tenant.name, tenant.adminPhone, tenant.city, tenant.currency, tenant.locationLat, tenant.locationLng, tenant.geofenceRadiusMeters, tenant.requireLocationForShift]);

  useEffect(() => {
    const current = tenant.welcome || {};
    setWelcomeForm({
      title: current.title || '',
      body: current.body || '',
      imageUrl: current.imageUrl || '',
      highlights: (current.highlights || []).join('\n')
    });
  }, [tenant.id, tenant.welcome]);

  const submitStore = async (event: React.FormEvent) => {
    event.preventDefault();
    if (storeForm.name.trim().length < 2) {
      onShowToast('Enter your business name.', 'err');
      return;
    }
    setSavingStore(true);
    try {
      await onSaveStoreProfile({
        name: storeForm.name.trim(),
        adminPhone: storeForm.adminPhone.trim(),
        city: storeForm.city.trim(),
        currency: storeForm.currency.trim().toUpperCase(),
        locationLat: storeForm.locationLat,
        locationLng: storeForm.locationLng,
        geofenceRadiusMeters: storeForm.geofenceRadiusMeters,
        requireLocationForShift: storeForm.requireLocationForShift
      });
    } finally {
      setSavingStore(false);
    }
  };

  const submitWelcome = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingWelcome(true);
    try {
      await onSaveWelcome({
        title: welcomeForm.title.trim(),
        body: welcomeForm.body.trim(),
        imageUrl: welcomeForm.imageUrl,
        highlights: welcomeForm.highlights
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean)
      });
    } finally {
      setSavingWelcome(false);
    }
  };

  const handleWelcomeImage = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast('Choose an image file for the welcome image.', 'err');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onShowToast('Image is too large. Choose one under 4 MB.', 'err');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const max = 640;
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          onShowToast('Could not process that image.', 'err');
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        setWelcomeForm(current => ({ ...current, imageUrl: canvas.toDataURL('image/jpeg', 0.82) }));
      };
      image.onerror = () => onShowToast('Could not read that image file.', 'err');
      image.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.readAsDataURL(file);
  };

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (passwordForm.next.length < 8) {
      onShowToast('New password must be at least 8 characters.', 'err');
      return;
    }
    if (passwordForm.next !== passwordForm.confirm) {
      onShowToast('New passwords do not match.', 'err');
      return;
    }
    setSavingPassword(true);
    try {
      await onChangePassword(passwordForm.current, passwordForm.next);
      setPasswordForm({ current: '', next: '', confirm: '' });
    } finally {
      setSavingPassword(false);
    }
  };

  const lowStock = items.filter(i => i.currentStock <= i.minLevel);
  const activeEmployees = employees.filter(e => e.active);
  const filteredItems = items
    .filter(i => i.name.toLowerCase().includes(itemQuery.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const openNewSchedule = () => setDraft(emptyDraft());
  const openEditSchedule = (schedule: ShiftSchedule) => setDraft({ ...schedule });

  const toggleDay = (day: string) => {
    setDraft(prev => {
      if (!prev) return prev;
      const days = prev.days.includes(day)
        ? prev.days.filter(d => d !== day)
        : [...prev.days, day];
      return { ...prev, days };
    });
  };

  const saveSchedule = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      onShowToast('Give the shift a name (e.g. Morning).', 'err');
      return;
    }
    if (!draft.days.length) {
      onShowToast('Select at least one day for this shift.', 'err');
      return;
    }
    const record: ShiftSchedule = {
      ...draft,
      id: draft.id || `shift-${Date.now()}`,
      name,
      color: draft.color || '#f59e0b'
    };
    const exists = schedules.some(s => s.id === record.id);
    const updated = exists
      ? schedules.map(s => (s.id === record.id ? record : s))
      : [...schedules, record];
    onSaveSchedules(updated);
    setDraft(null);
    onShowToast(exists ? `Updated shift “${record.name}”.` : `Added shift “${record.name}”.`, 'ok');
  };

  const removeSchedule = (schedule: ShiftSchedule) => {
    if (!window.confirm(`Delete the “${schedule.name}” shift?`)) return;
    onSaveSchedules(schedules.filter(s => s.id !== schedule.id));
    onShowToast(`Removed shift “${schedule.name}”.`, 'ok');
  };

  const removeItem = (item: StockItem) => {
    if (!window.confirm(`Remove “${item.name}” from the stock catalog?`)) return;
    onDeleteItem(item.id);
  };

  return (
    <div className="max-w-6xl mx-auto pb-20 space-y-6">
      <header className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
          <Layers className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">Manage</h2>
          <p className="text-xs text-slate-500">
            One place to manage stock, shifts, employees, and suppliers.
          </p>
        </div>
      </header>

      {/* Store profile & account settings */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {canManageStore && (
          <form onSubmit={submitStore} className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-bold text-slate-900">Store Profile</h3>
            </div>
            <label className="block text-xs font-semibold text-slate-700">Business name
              <input value={storeForm.name} maxLength={120}
                onChange={e => setStoreForm({ ...storeForm, name: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block text-xs font-semibold text-slate-700">Phone
                <input value={storeForm.adminPhone} maxLength={40}
                  onChange={e => setStoreForm({ ...storeForm, adminPhone: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">City
                <input value={storeForm.city} maxLength={120}
                  onChange={e => setStoreForm({ ...storeForm, city: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">Currency
                <input value={storeForm.currency} maxLength={3}
                  onChange={e => setStoreForm({ ...storeForm, currency: e.target.value.toUpperCase().slice(0, 3) })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono" />
              </label>
            </div>

            {/* Geofence / Business Location */}
            <div className="border-t border-slate-100 pt-3 space-y-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-slate-600" />
                <h4 className="text-xs font-bold text-slate-900">Business Location &amp; Geofence</h4>
              </div>
              <p className="text-[11px] text-slate-500">
                Set your business location so employees can only start their shift within range (around 100 meters).
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-semibold text-slate-700">Latitude
                  <input type="number" step="any" value={storeForm.locationLat ?? ''} placeholder="e.g. 24.7136"
                    onChange={e => setStoreForm({ ...storeForm, locationLat: e.target.value ? Number(e.target.value) : null })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs" />
                </label>
                <label className="block text-xs font-semibold text-slate-700">Longitude
                  <input type="number" step="any" value={storeForm.locationLng ?? ''} placeholder="e.g. 46.6753"
                    onChange={e => setStoreForm({ ...storeForm, locationLng: e.target.value ? Number(e.target.value) : null })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs" />
                </label>
              </div>
              <button type="button" onClick={() => {
                if (!('geolocation' in navigator)) { onShowToast('Geolocation is not available on this device.', 'err'); return; }
                navigator.geolocation.getCurrentPosition(
                  pos => setStoreForm(f => ({ ...f, locationLat: Math.round(pos.coords.latitude * 1e6) / 1e6, locationLng: Math.round(pos.coords.longitude * 1e6) / 1e6 })),
                  () => onShowToast('Could not get your location. Enable location services and try again.', 'err'),
                  { enableHighAccuracy: true, timeout: 10000 }
                );
              }} className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" /> Use My Current Location
              </button>
              <label className="block text-xs font-semibold text-slate-700">Allowed radius (meters)
                <div className="flex items-center gap-3 mt-1">
                  <input type="range" min={25} max={500} step={25}
                    value={storeForm.geofenceRadiusMeters}
                    onChange={e => setStoreForm({ ...storeForm, geofenceRadiusMeters: Number(e.target.value) })}
                    className="flex-1" />
                  <span className="text-xs font-mono text-slate-900 w-16 text-end">{storeForm.geofenceRadiusMeters} m</span>
                </div>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={storeForm.requireLocationForShift}
                  onChange={e => setStoreForm({ ...storeForm, requireLocationForShift: e.target.checked })}
                  className="rounded border-slate-300" />
                <span className="text-xs font-semibold text-slate-700">Require location for shift clock-in</span>
              </label>
              {storeForm.requireLocationForShift && (storeForm.locationLat == null || storeForm.locationLng == null) && (
                <p className="text-[11px] text-amber-600 font-semibold">⚠ Set your business location above before enabling this feature.</p>
              )}
            </div>

            <button type="submit" disabled={savingStore}
              className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
              <Save className="w-3.5 h-3.5" /> {savingStore ? 'Saving…' : 'Save Store Profile'}
            </button>
          </form>
        )}

        <form onSubmit={submitPassword} className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Account &amp; Security</h3>
          </div>
          <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-3 space-y-1">
            <div><span className="text-slate-400">Name:</span> <strong className="text-slate-800">{user.name}</strong></div>
            <div><span className="text-slate-400">Role:</span> <strong className="text-slate-800 capitalize">{user.role}</strong></div>
            {/*
              Owner contact details and plan information are only rendered for
              the business owner. The API also redacts them from other roles.
            */}
            {canManageStore && tenant.adminEmail && (
              <div><span className="text-slate-400">Owner email:</span> <strong className="text-slate-800">{tenant.adminEmail}</strong></div>
            )}
            {canManageStore && (
              <div><span className="text-slate-400">Plan:</span> <strong className="text-slate-800">{tenant.plan}</strong></div>
            )}
          </div>
          <label className="block text-xs font-semibold text-slate-700">Current password
            <input type="password" value={passwordForm.current}
              onChange={e => setPasswordForm({ ...passwordForm, current: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-semibold text-slate-700">New password
              <input type="password" value={passwordForm.next}
                onChange={e => setPasswordForm({ ...passwordForm, next: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">Confirm
              <input type="password" value={passwordForm.confirm}
                onChange={e => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
            </label>
          </div>
          <button type="submit" disabled={savingPassword}
            className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
            <KeyRound className="w-3.5 h-3.5" /> {savingPassword ? 'Updating…' : 'Update Password'}
          </button>
        </form>
      </section>

      {canManageStore && (
        <form onSubmit={submitWelcome} className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-bold text-slate-900">Welcome Screen</h3>
            <span className="text-[11px] text-slate-400">Shown to your team when they sign in</span>
          </div>
          <label className="block text-xs font-semibold text-slate-700">Welcome title
            <input value={welcomeForm.title} maxLength={160} placeholder="Welcome to {store}!"
              onChange={e => setWelcomeForm({ ...welcomeForm, title: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
          </label>
          <label className="block text-xs font-semibold text-slate-700">Message
            <textarea rows={3} value={welcomeForm.body} maxLength={2000}
              onChange={e => setWelcomeForm({ ...welcomeForm, body: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
          </label>
          <label className="block text-xs font-semibold text-slate-700">Highlights (one per line)
            <textarea rows={3} value={welcomeForm.highlights} maxLength={960}
              placeholder={'Fresh pastries daily\nNew espresso beans'}
              onChange={e => setWelcomeForm({ ...welcomeForm, highlights: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" />
          </label>
          <div className="flex items-center gap-3">
            {welcomeForm.imageUrl && (
              <img src={welcomeForm.imageUrl} alt="Welcome" className="h-16 w-24 object-cover rounded-lg border border-slate-200" />
            )}
            <label className="cursor-pointer h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" /> Upload image
              <input ref={welcomeFileRef} type="file" accept="image/*" className="hidden"
                onChange={e => handleWelcomeImage(e.target.files?.[0])} />
            </label>
            {welcomeForm.imageUrl && (
              <button type="button" onClick={() => setWelcomeForm({ ...welcomeForm, imageUrl: '' })}
                className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold">
                Remove image
              </button>
            )}
          </div>
          <button type="submit" disabled={savingWelcome}
            className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
            <Save className="w-3.5 h-3.5" /> {savingWelcome ? 'Saving…' : 'Save Welcome Screen'}
          </button>
        </form>
      )}

      {/* Overview tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button onClick={() => onNavigateTab('stock')} className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Stock Items</span><Layers className="w-4 h-4" />
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">{items.length}</div>
          <div className="text-[11px] text-red-600 font-semibold">{lowStock.length} need reorder</div>
        </button>
        <button onClick={() => onNavigateTab('workforce')} className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Shifts Defined</span><CalendarClock className="w-4 h-4" />
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">{schedules.length}</div>
          <div className="text-[11px] text-slate-500">Templates available</div>
        </button>
        <button onClick={() => onNavigateTab('team')} className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Employees</span><Users className="w-4 h-4" />
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">{activeEmployees.length}</div>
          <div className="text-[11px] text-slate-500">{employees.length - activeEmployees.length} inactive</div>
        </button>
        <button onClick={() => onNavigateTab('suppliers')} className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Suppliers</span><Truck className="w-4 h-4" />
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">{suppliers.length}</div>
          <div className="text-[11px] text-slate-500">Vendor directory</div>
        </button>
      </div>

      {/* Stock management */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Stock Catalog</h3>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={itemQuery}
              onChange={e => setItemQuery(e.target.value)}
              placeholder="Search items…"
              className="h-9 rounded-lg border border-slate-300 px-3 text-xs w-40 sm:w-52"
            />
            <button
              onClick={onOpenAddItem}
              className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <PackagePlus className="w-3.5 h-3.5" /> Add Item
            </button>
          </div>
        </div>
        <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
          {filteredItems.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">No stock items match.</div>
          ) : (
            filteredItems.map(item => (
              <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                  <div className="text-slate-500 text-[11px]">
                    {item.category} · {item.currentStock} {item.unit}
                    {item.currentStock <= item.minLevel && <span className="ms-2 text-red-600 font-semibold">Low</span>}
                  </div>
                </div>
                <button
                  onClick={() => removeItem(item)}
                  className="shrink-0 h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 flex items-center justify-center transition-colors"
                  title="Remove item"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Shift schedules */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Clock3 className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Shift Schedules</h3>
          </div>
          <button
            onClick={openNewSchedule}
            className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> New Shift
          </button>
        </div>

        {draft && (
          <form onSubmit={saveSchedule} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 bg-amber-50/60 border-b border-amber-100">
            <label className="text-xs font-semibold text-slate-700">Shift name
              <input
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
                placeholder="Morning"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">Start
              <input
                type="time"
                value={draft.startTime}
                onChange={e => setDraft({ ...draft, startTime: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">End
              <input
                type="time"
                value={draft.endTime}
                onChange={e => setDraft({ ...draft, endTime: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">Active
              <select
                value={draft.active ? 'yes' : 'no'}
                onChange={e => setDraft({ ...draft, active: e.target.value === 'yes' })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2"
              >
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
            <div className="sm:col-span-2 lg:col-span-4">
              <div className="text-xs font-semibold text-slate-700 mb-1">Working days</div>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map(day => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(day)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      draft.days.includes(day)
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex gap-2">
              <button type="submit" className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5">
                <Save className="w-3.5 h-3.5" /> Save Shift
              </button>
              <button type="button" onClick={() => setDraft(null)} className="h-9 px-4 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold flex items-center gap-1.5">
                <X className="w-3.5 h-3.5" /> Cancel
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-100">
          {schedules.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No shifts defined yet. Create one so employees can pick it when they start.
            </div>
          ) : (
            schedules.map(schedule => (
              <div key={schedule.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-1.5 h-9 rounded-full" style={{ backgroundColor: schedule.color || '#f59e0b' }} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 truncate">{schedule.name}</span>
                      {!schedule.active && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Inactive</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {schedule.startTime}–{schedule.endTime} · {schedule.days.join(', ')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button onClick={() => openEditSchedule(schedule)} className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors" title="Edit">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => removeSchedule(schedule)} className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 flex items-center justify-center transition-colors" title="Delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Team invites */}
      <InvitesPanel
        tenantId={tenant.id}
        employees={employees}
        canManage={canManagePeople && ['admin', 'superadmin'].includes(user.role)}
        onShowToast={onShowToast}
      />

      {/* People & suppliers links */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          onClick={() => onNavigateTab('team')}
          disabled={!canManagePeople}
          className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <Users className="w-4 h-4 text-amber-600" /> Manage Employees
            <ArrowRight className="w-3.5 h-3.5 ms-auto text-slate-400 rtl-flip" />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Add or remove team members, set PINs and pay rates.
          </p>
        </button>
        <button
          onClick={() => onNavigateTab('suppliers')}
          className="text-start bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
            <Truck className="w-4 h-4 text-amber-600" /> Manage Suppliers
            <ArrowRight className="w-3.5 h-3.5 ms-auto text-slate-400 rtl-flip" />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Maintain your vendor &amp; supplier directory in {currency}.
          </p>
        </button>
      </div>
    </div>
  );
};
