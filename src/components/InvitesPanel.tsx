import React, { useCallback, useEffect, useState } from 'react';
import {
  Mail,
  Link2,
  Copy,
  RefreshCw,
  Ban,
  Trash2,
  UserPlus,
  Send,
  Loader2,
  Check
} from 'lucide-react';
import { Employee, EmployeeInvite, UserRole } from '../types/stock';
import { ApiService, CreatedInvite } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';
import { translateEnum } from '../i18n/lookup';
import { getBusinessType } from '../businessTypes';

interface InvitesPanelProps {
  tenantId: string;
  employees: Employee[];
  canManage: boolean;
  businessType?: string;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

const INVITABLE_ROLES: Array<Exclude<UserRole, 'admin' | 'superadmin'>> = ['manager', 'teamlead', 'cashier', 'staff'];

export const InvitesPanel: React.FC<InvitesPanelProps> = ({
  tenantId, employees, canManage, businessType, onShowToast
}) => {
  const isRetail = getBusinessType(businessType) === 'supermarket';
  const invitableRoles = isRetail ? INVITABLE_ROLES : INVITABLE_ROLES.filter(role => role !== 'cashier');
  const isDev = import.meta.env.DEV;
  const [invites, setInvites] = useState<EmployeeInvite[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState<'existing' | 'new'>('existing');
  const [employeeId, setEmployeeId] = useState('');
  const [newName, setNewName] = useState('');
  const [role, setRole] = useState<Exclude<UserRole, 'admin' | 'superadmin'>>('staff');
  const [pin, setPin] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState('');
  const { t } = useI18n();

  const activeEmployees = employees.filter(employee => employee.active);

  const loadInvites = useCallback(async () => {
    if (isDev) return;
    setLoading(true);
    setLoadError('');
    try {
      setInvites(await ApiService.getInvites(tenantId));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : t('people:invite.error.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [tenantId, isDev]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  useEffect(() => {
    if (target === 'existing' && !employeeId && activeEmployees.length) {
      setEmployeeId(activeEmployees[0].id);
    }
  }, [target, employeeId, activeEmployees]);

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onShowToast(t('people:invite.toast.linkCopied'), 'ok');
    } catch {
      onShowToast(t('people:invite.error.copyFailed'), 'err');
    }
  };

  const createInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isDev) {
      onShowToast(t('people:invite.error.prodBackend'), 'err');
      return;
    }
    if (target === 'existing' && !employeeId) {
      onShowToast(t('people:invite.error.chooseMember'), 'err');
      return;
    }
    if (target === 'new' && newName.trim().length < 2) {
      onShowToast(t('people:invite.error.enterName'), 'err');
      return;
    }
    if (pin && !/^\d{6,8}$/.test(pin)) {
      onShowToast(t('people:invite.error.pinFormat'), 'err');
      return;
    }
    setCreating(true);
    try {
      const invite = await ApiService.createInvite(
        target === 'existing'
          ? { tenantId, employeeId }
          : { tenantId, name: newName.trim(), role, pin: pin || undefined }
      );
      setCreated(invite);
      setNewName('');
      setPin('');
      await loadInvites();
      onShowToast(t('people:invite.toast.inviteCreated'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('people:invite.error.createFailed'), 'err');
    } finally {
      setCreating(false);
    }
  };

  const regenerate = async (inviteId: string) => {
    setBusyId(inviteId);
    try {
      const invite = await ApiService.regenerateInvite(tenantId, inviteId);
      setCreated(invite);
      await loadInvites();
      onShowToast(t('people:invite.toast.linkRegenerated'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('people:invite.error.regenerateFailed'), 'err');
    } finally {
      setBusyId('');
    }
  };

  const revoke = async (inviteId: string) => {
    setBusyId(inviteId);
    try {
      await ApiService.revokeInvite(tenantId, inviteId);
      await loadInvites();
      onShowToast(t('people:invite.toast.inviteRevoked'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('people:invite.error.revokeFailed'), 'err');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (inviteId: string) => {
    if (!window.confirm(t('people:invite.confirm.delete'))) return;
    setBusyId(inviteId);
    try {
      await ApiService.deleteInvite(tenantId, inviteId);
      await loadInvites();
      onShowToast(t('people:invite.toast.inviteDeleted'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('people:invite.error.deleteFailed'), 'err');
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-xs">
      <div className="flex items-center gap-2 p-4 border-b border-slate-100">
        <Mail className="w-4 h-4 text-slate-600" />
        <h3 className="text-sm font-bold text-slate-900">{t('people:invite.panel.title')}</h3>
        <span className="text-[11px] text-slate-400">{t('people:invite.panel.subtitle')}</span>
      </div>

      {!canManage ? (
        <div className="p-6 text-center text-xs text-slate-400">
          {t('people:invite.hint.manageRestricted')}
        </div>
      ) : (
        <div className="p-4 space-y-4">
          <form onSubmit={createInvite} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="text-xs font-semibold text-slate-700">{t('people:invite.label.who')}
              <select
                value={target}
                onChange={e => setTarget(e.target.value as 'existing' | 'new')}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
              >
                <option value="existing">{t('people:invite.target.existing')}</option>
                <option value="new">{t('people:invite.target.new')}</option>
              </select>
            </label>

            {target === 'existing' ? (
              <label className="text-xs font-semibold text-slate-700">{t('people:invite.label.teamMember')}
                <select
                  value={employeeId}
                  onChange={e => setEmployeeId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                >
                  <option value="">{t('people:invite.placeholder.select')}</option>
                  {activeEmployees.map(employee => (
                    <option key={employee.id} value={employee.id}>{employee.name} ({translateEnum(t, 'role', employee.role)})</option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label className="text-xs font-semibold text-slate-700">{t('people:invite.label.name')}
                  <input
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    maxLength={120}
                    placeholder={t('people:invite.input.fullName')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  />
                </label>
                <label className="text-xs font-semibold text-slate-700">{t('people:invite.label.role')}
                  <select
                    value={role}
                    onChange={e => setRole(e.target.value as Exclude<UserRole, 'admin' | 'superadmin'>)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    {invitableRoles.map(r => <option key={r} value={r}>
                    {r === 'manager'
                      ? t('people:invite.role.manager')
                      : r === 'teamlead'
                      ? t('people:invite.role.teamlead')
                      : r === 'cashier'
                      ? t('people:invite.role.cashier')
                      : t('people:invite.role.staff')}
                  </option>)}
                  </select>
                </label>
              </>
            )}

            <label className="text-xs font-semibold text-slate-700">
              {target === 'new' ? t('people:invite.label.pinPresetOptional') : t('people:invite.label.pinOptional')}
              <input
                value={pin}
                inputMode="numeric"
                maxLength={8}
                onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder={t('people:invite.input.leaveBlankPin')}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
              />
            </label>

            <div className="sm:col-span-2 lg:col-span-4">
              <button
                type="submit"
                disabled={creating}
                className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {creating ? t('people:invite.button.creating') : t('people:invite.button.createInviteLink')}
              </button>
            </div>
          </form>

          {created && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                <UserPlus className="w-4 h-4" /> {t('people:invite.toast.inviteReady', { name: created.name })}
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={created.url}
                  onFocus={e => e.currentTarget.select()}
                  className="flex-1 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-mono text-slate-700"
                />
                <button
                  type="button"
                  onClick={() => copyLink(created.url)}
                  className="shrink-0 h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? t('people:invite.button.copied') : t('people:invite.button.copy')}
                </button>
              </div>
              <p className="text-[11px] text-emerald-700">
                {t('people:invite.hint.shareLink')}
              </p>
            </div>
          )}

          {isDev && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
              {t('people:invite.hint.prodOnly')}
            </div>
          )}

          {loadError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{loadError}</div>
          )}

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
            {loading ? (
              <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('people:invite.status.loading')}
              </div>
            ) : invites.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                {t('people:invite.empty.noInvites')}
              </div>
            ) : (
              invites.map(invite => {
                const expired = invite.expiresAt < new Date().toISOString();
                const state = invite.revoked ? t('people:invite.state.revoked') : invite.usedAt ? t('people:invite.state.activated') : expired ? t('people:invite.state.expired') : t('people:invite.state.pending');
                const stateTone = invite.revoked
                  ? 'bg-slate-100 text-slate-500'
                  : invite.usedAt
                    ? 'bg-emerald-100 text-emerald-700'
                    : expired
                      ? 'bg-red-100 text-red-700'
                      : 'bg-amber-100 text-amber-800';
                return (
                  <div key={invite.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">{invite.name}</span>
                        <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${stateTone}`}>{state}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {t('people:invite.expiresInfo', { role: translateEnum(t, 'role', invite.role), date: invite.expiresAt.slice(0, 10) })}
                        {invite.requiresSetup && !invite.usedAt ? t('people:invite.hint.pinSetupPending') : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => regenerate(invite.id)}
                        disabled={busyId === invite.id}
                        title={t('people:invite.tooltip.generateLink')}
                        className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 flex items-center justify-center disabled:opacity-50"
                      >
                        {busyId === invite.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      </button>
                      {!invite.revoked && (
                        <button
                          onClick={() => revoke(invite.id)}
                          disabled={busyId === invite.id}
                          title={t('people:invite.tooltip.revoke')}
                          className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-amber-600 flex items-center justify-center disabled:opacity-50"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => remove(invite.id)}
                        disabled={busyId === invite.id}
                        title={t('people:invite.tooltip.delete')}
                        className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 flex items-center justify-center disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
};
