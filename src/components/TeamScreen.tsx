import React, { useState } from 'react';
import { Users, UserPlus, Trash2, Shield, Coffee, Pencil, Check, X, Mail, MailCheck, MailWarning, Send } from 'lucide-react';
import { Employee, UserRole } from '../types/stock';

type PayPeriod = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';

interface TeamScreenProps {
  employees: Employee[];
  currency: string;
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !new RegExp(`^\\d{${import.meta.env.DEV ? '4,8' : '6,8'}}$`).test(pin)) {
      setError(`Enter a valid ${import.meta.env.DEV ? '4–8' : '6–8'} digit PIN.`);
      return;
    }
    const amount = Number(payRate);
    if (!Number.isFinite(amount) || amount < 0) {
      setError('Enter a valid non-negative compensation amount.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address, or leave the field empty.');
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
      setError(reason instanceof Error ? reason.message : 'Could not create this team member.');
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
      setError(reason instanceof Error ? reason.message : 'Could not send the verification email.');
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
      setError('Enter a valid non-negative compensation amount.');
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
      setError(reason instanceof Error ? reason.message : 'Could not update compensation.');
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
            <span>Staff & PIN Access Roster</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">Manage team access, configured compensation, and active status.</p>
        </div>

        {canManage && (
          <button
            onClick={() => setIsAdding(!isAdding)}
            className="h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center gap-1.5 transition-colors shadow-xs self-start sm:self-auto"
          >
            <UserPlus className="w-4 h-4 text-amber-400" />
            <span>{isAdding ? 'Cancel' : 'Add Team Member'}</span>
          </button>
        )}
      </div>

      {/* Add Employee Form */}
      {isAdding && canManage && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 animate-in fade-in-50 duration-150"
        >
          <h3 className="text-sm font-bold text-slate-900">Add New Team Member</h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Leila Barista"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {import.meta.env.DEV ? '4–8 digit PIN Code *' : '6–8 digit PIN Code *'}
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
                placeholder={import.meta.env.DEV ? '4–8 digits' : '6–8 digits'}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 font-mono min-h-[44px]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Role &amp; Permissions *
              </label>
              <select
                value={role}
                onChange={e => setRole(e.target.value as UserRole)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
              >
                <option value="staff">Staff (Take, History, Count)</option>
                <option value="teamlead">Team Lead (+ Stock In, Waste, Stock Levels)</option>
                <option value="manager">Manager (+ Auto-Order, Suppliers, Reports)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Work email (optional)
            </label>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-slate-800 min-h-[44px]"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              We email a confirmation link. Only you and the managers can see whether it was confirmed.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
              Compensation type
              <select value={payType} onChange={event => setPayType(event.target.value as 'hourly' | 'salary')}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <option value="hourly">Hourly</option>
                <option value="salary">Salary</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {payType === 'hourly' ? `Hourly rate (${currency})` : `Gross salary amount (${currency})`}
              <input type="number" min="0" step="0.01" required value={payRate} onChange={event => setPayRate(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs" />
            </label>
            {payType === 'salary' && (
              <label className="block text-xs font-semibold text-slate-700">
                Salary period
                <select value={payPeriod} onChange={event => setPayPeriod(event.target.value as typeof payPeriod)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="semimonthly">Semimonthly</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </label>
            )}
          </div>

          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="w-full h-10 bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs rounded-xl transition-colors shadow-xs disabled:opacity-50"
          >
            {submitting ? 'Saving…' : 'Create Staff Profile'}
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
                      {emp.role === 'teamlead' ? 'Team Lead' : emp.role}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 font-mono mt-0.5 flex items-center gap-2">
                    {emp.payType && <span>
                      {emp.payType === 'hourly' ? `${(emp.payRateMinor || 0) / 100} ${emp.currency || currency}/hr` :
                        `${(emp.payRateMinor || 0) / 100} ${emp.currency || currency} ${emp.payPeriod || 'monthly'}`}
                    </span>}
                    {emp.payType && <span>·</span>}
                    <span className={emp.active ? 'text-emerald-600 font-semibold' : 'text-red-500'}>
                      {emp.active ? 'Active' : 'Deactivated'}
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
                      title={emp.emailVerified ? 'Send a new confirmation link' : 'Send the confirmation link'}
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sendingTo === emp.id ? 'Sending…' : emp.emailVerified ? 'Re-send' : 'Verify'}
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        onClick={() => editingCompensationId === emp.id
                          ? setEditingCompensationId(null)
                          : startCompensationEdit(emp)}
                        className="w-11 h-11 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 flex items-center justify-center transition-colors"
                        title="Edit compensation"
                        aria-label={`Edit ${emp.name} compensation`}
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
                        {emp.active ? 'Disable' : 'Enable'}
                      </button>

                      <button
                        onClick={() => onDeleteEmployee(emp.id)}
                        className="w-11 h-11 rounded-xl bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center transition-colors"
                        title="Deactivate member and revoke access"
                        aria-label={`Deactivate ${emp.name}`}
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
                      <MailCheck className="w-3.5 h-3.5" /> Verified
                    </span>
                  ) : emp.verificationSentAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-semibold text-amber-800">
                      <MailWarning className="w-3.5 h-3.5" /> Awaiting confirmation
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 font-semibold text-slate-600">
                      <Mail className="w-3.5 h-3.5" /> Not sent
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
                    Compensation type
                    <select value={editPayType} onChange={event => setEditPayType(event.target.value as 'hourly' | 'salary')}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2">
                      <option value="hourly">Hourly</option>
                      <option value="salary">Salary</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    {editPayType === 'hourly' ? `Hourly rate (${currency})` : `Gross salary (${currency})`}
                    <input type="number" min="0" step="0.01" required value={editPayRate}
                      onChange={event => setEditPayRate(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2" />
                  </label>
                  <label className="text-xs font-semibold text-slate-700">
                    Pay period
                    <select value={editPayPeriod} onChange={event => setEditPayPeriod(event.target.value as PayPeriod)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2">
                      <option value="weekly">Weekly</option>
                      <option value="biweekly">Biweekly</option>
                      <option value="semimonthly">Semimonthly</option>
                      <option value="monthly">Monthly</option>
                      <option value="annual">Annual</option>
                    </select>
                  </label>
                  <button type="submit" disabled={submitting}
                    className="self-end rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                    <Check className="me-1 inline h-3.5 w-3.5" /> Save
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
