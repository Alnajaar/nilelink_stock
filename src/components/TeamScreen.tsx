import React, { useState } from 'react';
import { Users, UserPlus, Trash2, Shield, Coffee, Pencil, Check, X, Mail, MailCheck, MailWarning, Send } from 'lucide-react';
import { Employee, UserRole } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';
import { getBusinessTypeCopyKey, isRetailPosTeamEnabled } from '../businessTypes';

type PayPeriod = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';

interface TeamScreenProps {
  employees: Employee[];
  currency: string;
  businessType?: string | null;
  /** The business owner may add, edit and compensate team members. */
  canManage: boolean;
  /** Owners and managers may see and re-send email verification. */
  canVerify: boolean;
  onAddEmployee: (name: string, pin: string, role: Exclude<UserRole, 'admin' | 'superadmin'>, compensation: {
    payType: 'hourly' | 'salary';
    payRateMinor: number;
    payPeriod: PayPeriod;
    currency: string;
  }, email?: string) => Promise<void>;
  onUpdateCompensation: (id: string, compensation: {
    payType: 'hourly' | 'salary';
    payRateMinor: number;
    payPeriod: PayPeriod;
    currency: string;
  }) => Promise<void>;
  onToggleActive: (id: string, active: boolean) => Promise<void>;
  onDeleteEmployee: (id: string) => Promise<void>;
  onSendVerification: (id: string, email?: string) => Promise<void>;
}

export const TeamScreen: React.FC<TeamScreenProps> = ({
  employees,
  currency,
  businessType,
  canManage,
  canVerify,
  onAddEmployee,
  onUpdateCompensation,
  onToggleActive,
  onDeleteEmployee,
  onSendVerification
}) => {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<UserRole>('staff');
  const [email, setEmail] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [payType, setPayType] = useState<'hourly' | 'salary'>('hourly');
  const [payRate, setPayRate] = useState('');
  const [payPeriod, setPayPeriod] = useState<PayPeriod>('monthly');
  const [editingCompensationId, setEditingCompensationId] = useState<string | null>(null);
  const [editPayType, setEditPayType] = useState<'hourly' | 'salary'>('hourly');
  const [editPayRate, setEditPayRate] = useState('');
  const [editPayPeriod, setEditPayPeriod] = useState<PayPeriod>('monthly');
  const [submitting, setSubmitting] = useState(false);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [error, setError] = useState('');
  const { t } = useI18n();
  const isRetail = isRetailPosTeamEnabled(businessType);

  const roleLabel = (role: UserRole) => {
    if (role === 'cashier') {
      return isRetail
        ? t(getBusinessTypeCopyKey(businessType, 'team.role.cashier'))
        : t('enums:role.cashier');
    }
    if (isRetail && (role === 'staff' || role === 'teamlead' || role === 'manager')) {
      return t(getBusinessTypeCopyKey(businessType, `team.role.${role}`));
    }
    if (role === 'teamlead') return t('people:team.badge.teamlead');
    return role;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !new RegExp(`^\\d{${import.meta.env.DEV ? '4,8' : '6,8'}}$`).test(pin)) {
      setError(t('people:team.error.pinDigits', { digits: import.meta.env.DEV ? '4–8' : '6–8' }));
      return;
    }
    const amount = Number(payRate);
    if (!Number.isFinite(amount) || amount < 0) {
      setError(t('people:team.error.compensationAmount'));
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('people:team.error.validEmail'));
      return;
    }
    if (role === 'admin' || role === 'superadmin') return;
    setSubmitting(true);
    setError('');
    try {
      await onAddEmployee(name.trim(), pin.trim(), role, {
        payType,
        payRateMinor: Math.round(amount * 100),
        payPeriod,
        currency
      }, email.trim() || undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('people:team.error.createFailed'));
      return;
    } finally {
      setSubmitting(false);
    }
    setName('');
    setPin('');
    setEmail('');
    setRole('staff');
    setPayType('hourly');
    setPayRate('');
    setIsAdding(false);
  };

  const sendVerification = async (employee: Employee) => {
    setSendingTo(employee.id);
    setError('');
    try {
      await onSendVerification(employee.id, employee.email);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('people:team.error.verificationFailed'));
    } finally {
      setSendingTo(null);
    }
  };

  const startCompensationEdit = (employee: Employee) => {
    setError('');
    setEditingCompensationId(employee.id);
    setEditPayType(employee.payType || 'hourly');
    setEditPayRate(String((employee.payRateMinor || 0) / 100));
    setEditPayPeriod(employee.payPeriod || 'monthly');
  };

  const saveCompensation = async (event: React.FormEvent, employeeId: string) => {
    event.preventDefault();
    const amount = Number(editPayRate);
    if (!Number.isFinite(amount) || amount < 0) {
      setError(t('people:team.error.compensationAmount'));
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onUpdateCompensation(employeeId, {
        payType: editPayType,
        payRateMinor: Math.round(amount * 100),
        payPeriod: editPayPeriod,
        currency
      });
      setEditingCompensationId(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('people:team.error.updateCompensationFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-20 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-5 h-5 text-amber-600" />
            <span>{t('people:team.screen.title')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isRetail
              ? t(getBusinessTypeCopyKey(businessType, 'team.screenSubtitle'))
              : t('people:team.screen.subtitle')}
          </p>
        </div>

        {canManage && (
          <button
            onClick={() => setIsAdding(!isAdding)}
            className={`${isRetail
              ? 'retail-primary'
              : 'h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white'} px-4 text-sm font-semibold flex items-center gap-1.5 transition-colors shadow-xs self-start sm:self-auto`}
          >
            <UserPlus className="w-4 h-4 text-amber-400" />
            <span>{isAdding ? t('people:team.button.cancel') : t('people:team.button.addMember')}</span>
          </button>
        )}
      </div>

      {/* Add Employee Form */}
      {isAdding && canManage && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-in fade-in-50 duration-150"
        >
          <h3 className="text-sm font-bold text-slate-900">{t('people:team.form.title')}</h3>
          {isRetail && (
            <p data-testid="team-pos-access-hint" className="retail-card rounded-lg px-3 py-2 text-[11px] text-emerald-900">
              {t(getBusinessTypeCopyKey(businessType, 'team.posAccessHint'))}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('people:team.label.fullName')}
              </label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                data-testid="team-name-input"
                placeholder={t(getBusinessTypeCopyKey(businessType, 'team.namePlaceholder'))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('people:team.label.pinCode', { digits: import.meta.env.DEV ? '4–8' : '6–8' })} *
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={8}
                minLength={import.meta.env.DEV ? 4 : 6}
                value={pin}
                onChange={e => setPin(e.target.value.replace(/[^0-9]/g, ''))}
                data-testid="team-pin-input"
                placeholder={t('people:team.input.pinPlaceholder', { digits: import.meta.env.DEV ? '4–8' : '6–8' })}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 font-mono min-h-[44px]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('people:team.label.role')}
              </label>
              <select
                value={role}
                onChange={e => setRole(e.target.value as UserRole)}
                data-testid="team-role-select"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
              >
                {isRetail && <option value="cashier">{roleLabel('cashier')}</option>}
                <option value="staff">{roleLabel('staff')}</option>
                <option value="teamlead">{roleLabel('teamlead')}</option>
                <option value="manager">{roleLabel('manager')}</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {t('people:team.label.email')}
            </label>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder={t('people:team.input.emailPlaceholder')}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              {t('people:team.hint.email')}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
                    {t('people:team.label.compensationType')}
              <select value={payType} onChange={event => setPayType(event.target.value as 'hourly' | 'salary')}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <option value="hourly">{t('people:team.payType.hourly')}</option>
                <option value="salary">{t('people:team.payType.salary')}</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {payType === 'hourly' ? t('people:team.label.hourlyRate', { currency }) : t('people:team.label.grossSalaryAmount', { currency })}
              <input type="number" min="0" step="0.01" required value={payRate} onChange={event => setPayRate(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs" />
            </label>
            {payType === 'salary' && (
              <label className="block text-xs font-semibold text-slate-700">
                {t('people:team.label.payPeriod')}
                <select value={payPeriod} onChange={event => setPayPeriod(event.target.value as typeof payPeriod)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <option value="weekly">{t('people:team.period.weekly')}</option>
                  <option value="biweekly">{t('people:team.period.biweekly')}</option>
                  <option value="semimonthly">{t('people:team.period.semimonthly')}</option>
                  <option value="monthly">{t('people:team.period.monthly')}</option>
                  <option value="annual">{t('people:team.period.annual')}</option>
                </select>
              </label>
            )}
          </div>

          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            data-testid="team-add-submit"
            className="w-full h-10 bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs rounded-xl transition-colors shadow-xs disabled:opacity-50"
          >
            {submitting ? t('people:team.button.saving') : t('people:team.button.createStaffProfile')}
          </button>
        </form>
      )}

      {/* Employee List */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs divide-y divide-slate-100">
        {employees.map(emp => {
          const isAdmin = emp.role === 'admin';

          return (
            <div
              key={emp.id}
              className="p-4 hover:bg-slate-50/60 transition-colors"
            >
              <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs ${
                    emp.role === 'admin'
                      ? 'bg-amber-100 text-amber-800'
                      : emp.role === 'manager'
                      ? 'bg-blue-100 text-blue-800'
                      : emp.role === 'teamlead'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {emp.role === 'admin' ? (
                    <Shield className="w-4 h-4 text-amber-700" />
                  ) : (
                    <Coffee className="w-4 h-4" />
                  )}
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{emp.name}</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                        emp.role === 'admin'
                          ? 'bg-amber-100 text-amber-800'
                          : emp.role === 'manager'
                          ? 'bg-blue-100 text-blue-800'
                          : emp.role === 'teamlead'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <span data-testid={`team-role-${emp.id}`}>{roleLabel(emp.role)}</span>
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono mt-0.5 flex items-center gap-2">
                    {emp.payType && <span>
                      {emp.payType === 'hourly' ? t('people:team.compensation.hourly', { rate: (emp.payRateMinor || 0) / 100, currency: emp.currency || currency }) : t('people:team.compensation.salary', { rate: (emp.payRateMinor || 0) / 100, currency: emp.currency || currency, period: t('people:team.period.' + (emp.payPeriod || 'monthly')) })}
                    </span>}
                    {emp.payType && <span>·</span>}
                    <span className={emp.active ? 'text-emerald-600 font-semibold' : 'text-red-500'}>
                      {emp.active ? t('people:team.status.active') : t('people:team.status.deactivated')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              {!isAdmin && (canManage || canVerify) && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canVerify && emp.email && (
                    <button
                      onClick={() => void sendVerification(emp)}
                      disabled={sendingTo === emp.id}
                      className="h-11 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                      title={emp.emailVerified ? t('people:team.tooltip.sendNewLink') : t('people:team.tooltip.sendLink')}
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sendingTo === emp.id ? t('people:team.button.sending') : emp.emailVerified ? t('people:team.button.resend') : t('people:team.button.verify')}
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        onClick={() => editingCompensationId === emp.id
                          ? setEditingCompensationId(null)
                          : startCompensationEdit(emp)}
                        className="w-11 h-11 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 flex items-center justify-center transition-colors"
                        title={t('people:team.tooltip.editCompensation')}
                        aria-label={t('people:team.aria.editCompensation', { name: emp.name })}
                      >
                        {editingCompensationId === emp.id ? <X className="w-4 h-4" /> : <Pencil className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => onToggleActive(emp.id, !emp.active)}
                        className={`h-11 px-3 rounded-xl text-xs font-semibold transition-colors ${
                          emp.active
                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {emp.active ? t('people:team.button.disable') : t('people:team.button.enable')}
                      </button>

                      <button
                        onClick={() => onDeleteEmployee(emp.id)}
                        className="w-11 h-11 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center transition-colors"
                        title={t('people:team.tooltip.deactivate')}
                        aria-label={t('people:team.aria.deactivate', { name: emp.name })}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              )}
              </div>
              {canVerify && emp.email && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 font-mono">{emp.email}</span>
                  {emp.emailVerified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-semibold text-emerald-800">
                      <MailCheck className="w-3.5 h-3.5" /> {t('people:team.status.verified')}
                    </span>
                  ) : emp.verificationSentAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-semibold text-amber-800">
                      <MailWarning className="w-3.5 h-3.5" /> {t('people:team.status.awaitingConfirmation')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 font-semibold text-slate-600">
                      <Mail className="w-3.5 h-3.5" /> {t('people:team.status.notSent')}
                    </span>
                  )}
                  {emp.verificationError && (
                    <span className="text-red-600">{emp.verificationError}</span>
                  )}
                </div>
              )}
              {editingCompensationId === emp.id && (
                <form onSubmit={event => void saveCompensation(event, emp.id)}
                  className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:grid-cols-4">
                  <label className="text-xs font-semibold text-slate-700">
                    {t('people:team.label.compensationType')}
                    <select value={editPayType} onChange={event => setEditPayType(event.target.value as 'hourly' | 'salary')}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2">
                      <option value="hourly">{t('people:team.payType.hourly')}</option>
                      <option value="salary">{t('people:team.payType.salary')}</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    {editPayType === 'hourly' ? t('people:team.label.hourlyRate', { currency }) : t('people:team.label.grossSalaryAmount', { currency })}
                    <input type="number" min="0" step="0.01" required value={editPayRate}
                      onChange={event => setEditPayRate(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    {t('people:team.label.payPeriod')}
                    <select value={editPayPeriod} onChange={event => setEditPayPeriod(event.target.value as PayPeriod)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2">
                      <option value="weekly">{t('people:team.period.weekly')}</option>
                      <option value="biweekly">{t('people:team.period.biweekly')}</option>
                      <option value="semimonthly">{t('people:team.period.semimonthly')}</option>
                      <option value="monthly">{t('people:team.period.monthly')}</option>
                      <option value="annual">{t('people:team.period.annual')}</option>
                    </select>
                  </label>
                  <button type="submit" disabled={submitting}
                    className="self-end rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                    <Check className="me-1 inline h-3.5 w-3.5" /> {t('people:team.button.save')}
                  </button>
                  {error && <p role="alert" className="text-xs text-red-600 sm:col-span-4">{error}</p>}
                </form>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
