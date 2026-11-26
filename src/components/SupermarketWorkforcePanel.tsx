import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, ClipboardList, History, RotateCcw, ShieldCheck } from 'lucide-react';
import { Employee } from '../types/stock';
import {
  ApiService,
  ShiftSwapRequest,
  TimeAuditRow,
  TimeReviewRequest,
  WorkforceSchedule,
  WorkforceTimeEntry
} from '../services/apiService';
import { getBusinessTypeCopyKey } from '../businessTypes';
import { useI18n } from '../i18n/I18nProvider';

interface SupermarketWorkforcePanelProps {
  tenantId: string;
  user: Employee;
  businessType: string | null;
  canManage: boolean;
  entries: WorkforceTimeEntry[];
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
  onChanged: () => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KINDS = ['missed_clock_in', 'missed_clock_out', 'correction'] as const;

function toLocalInput(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export const SupermarketWorkforcePanel: React.FC<SupermarketWorkforcePanelProps> = ({
  tenantId, user, businessType, canManage, entries, onShowToast, onChanged
}) => {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [schedules, setSchedules] = useState<WorkforceSchedule[]>([]);
  const [swaps, setSwaps] = useState<ShiftSwapRequest[]>([]);
  const [reviews, setReviews] = useState<TimeReviewRequest[]>([]);
  const [history, setHistory] = useState<WorkforceTimeEntry[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [auditRows, setAuditRows] = useState<Record<string, TimeAuditRow[]>>({});
  const [scheduleName, setScheduleName] = useState('');
  const [scheduleStart, setScheduleStart] = useState('08:00');
  const [scheduleEnd, setScheduleEnd] = useState('16:00');
  const [scheduleDays, setScheduleDays] = useState<string[]>(WEEKDAYS.slice(1, 6));
  const [swapScheduleId, setSwapScheduleId] = useState('');
  const [swapToEmployeeId, setSwapToEmployeeId] = useState('');
  const [swapDate, setSwapDate] = useState(today());
  const [swapReason, setSwapReason] = useState('');
  const [reviewKind, setReviewKind] = useState<(typeof KINDS)[number]>('missed_clock_in');
  const [reviewClockIn, setReviewClockIn] = useState('');
  const [reviewClockOut, setReviewClockOut] = useState('');
  const [reviewBreak, setReviewBreak] = useState('0');
  const [reviewReason, setReviewReason] = useState('');

  const title = t(getBusinessTypeCopyKey(businessType, 'workforce.title'));

  const load = useCallback(async () => {
    try {
      const [serverSchedules, serverSwaps, serverReviews, ownHistory, roster] = await Promise.all([
        ApiService.getSchedules(tenantId),
        ApiService.getShiftSwaps(tenantId),
        canManage ? ApiService.getTimeReviews(tenantId, 'requested') : ApiService.getMyTimeReviews(tenantId),
        canManage ? Promise.resolve([]) : ApiService.getMyTimeHistory(tenantId, `${today().slice(0, 8)}01`, today()),
        canManage ? ApiService.getEmployees(tenantId) : Promise.resolve([])
      ]);
      setSchedules(serverSchedules);
      setSwaps(serverSwaps);
      setReviews(serverReviews);
      setHistory(ownHistory);
      setEmployees(roster);
      if (!swapScheduleId && serverSchedules.length > 0) setSwapScheduleId(serverSchedules[0].id);
      if (!swapToEmployeeId && roster.length > 0) {
        const other = roster.find(employee => employee.id !== user.id);
        if (other) setSwapToEmployeeId(other.id);
      }
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.loadFailed'), 'err');
    }
  }, [canManage, onShowToast, swapScheduleId, swapToEmployeeId, tenantId, t, user.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<void>, successKey: string) => {
    setBusy(true);
    try {
      await action();
      await load();
      onChanged();
      onShowToast(t(successKey));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.updateTimeRecordFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const showAudit = async (entryId: string) => {
    try {
      const rows = await ApiService.getTimeEntryAudit(tenantId, entryId);
      setAuditRows(previous => ({ ...previous, [entryId]: rows }));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.loadFailed'), 'err');
    }
  };

  return (
    <section data-testid="workforce-supermarket-panel" className="space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-700" />
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      </div>

      {canManage && (
        <div data-testid="workforce-schedule-panel" className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-slate-600" />
            <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.scheduleTitle')}</h4>
          </div>
          <form
            data-testid="workforce-schedule-form"
            onSubmit={event => {
              event.preventDefault();
              void run(() => ApiService.createSchedule({
                tenantId,
                name: scheduleName.trim(),
                days: scheduleDays,
                startTime: scheduleStart,
                endTime: scheduleEnd
              }), 'people:workforce.toast.timeRecordUpdated');
              setScheduleName('');
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-4"
          >
            <input data-testid="workforce-schedule-name" aria-label={t('people:workforce.hours.scheduleName')} required value={scheduleName}
              onChange={event => setScheduleName(event.target.value)} placeholder={t('people:workforce.hours.scheduleName')}
              className="retail-input px-2 text-xs" />
            <input data-testid="workforce-schedule-start" aria-label={t('people:workforce.hours.startTime')} type="time" required value={scheduleStart}
              onChange={event => setScheduleStart(event.target.value)} className="retail-input px-2 text-xs" />
            <input data-testid="workforce-schedule-end" aria-label={t('people:workforce.hours.endTime')} type="time" required value={scheduleEnd}
              onChange={event => setScheduleEnd(event.target.value)} className="retail-input px-2 text-xs" />
            <button data-testid="workforce-schedule-submit" type="submit" disabled={busy || !scheduleName.trim()}
              className="retail-primary px-3 text-xs disabled:opacity-50">
              {t('people:workforce.button.addSchedule')}
            </button>
            <div className="flex flex-wrap gap-2 sm:col-span-4">
              {WEEKDAYS.map(day => (
                <label key={day} className="flex items-center gap-1 text-[11px] text-slate-600">
                  <input data-testid={`workforce-schedule-day-${day.toLowerCase()}`} type="checkbox" checked={scheduleDays.includes(day)} onChange={() => setScheduleDays(previous =>
                    previous.includes(day) ? previous.filter(value => value !== day) : [...previous, day]
                  )} />
                  {t(`people:workforce.weekday.${day.toLowerCase()}` as `people:workforce.weekday.${string}`)}
                </label>
              ))}
            </div>
          </form>
          <div className="space-y-1">
            {schedules.map(schedule => (
              <div key={schedule.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
                <span className="font-semibold text-slate-800">
                  {schedule.name} · {schedule.startTime}–{schedule.endTime}
                  {schedule.effectiveDate ? ` · ${schedule.effectiveDate}` : ''}
                </span>
                <button disabled={busy} onClick={() => void run(() => ApiService.disableSchedule(tenantId, schedule.id), 'people:workforce.toast.timeRecordUpdated')}
                  className="font-bold text-red-700 disabled:opacity-50">{t('people:workforce.button.disable')}</button>
              </div>
            ))}
            {schedules.length === 0 && <p className="text-xs text-slate-500">{t('people:workforce.hours.noSchedules')}</p>}
          </div>
        </div>
      )}

      <div data-testid="workforce-shift-swap-request" className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
        <div className="flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-slate-600" />
          <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.swapTitle')}</h4>
        </div>
        {canManage && swaps.length > 0 && (
          <div className="space-y-1">
            {swaps.filter(swap => swap.status === 'requested').map(swap => (
              <div key={swap.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-2 py-1.5 text-xs">
                <span>{swap.effectiveDate} · {t('people:workforce.hours.swapApproval')}</span>
                <div className="flex gap-2">
                  <button disabled={busy} onClick={() => void run(() => ApiService.reviewShiftSwap(tenantId, swap.id, 'approved'), 'people:workforce.toast.timesheetApproved')}
                    className="font-bold text-emerald-700 disabled:opacity-50">{t('people:workforce.button.approve')}</button>
                  <button disabled={busy} onClick={() => void run(() => ApiService.reviewShiftSwap(tenantId, swap.id, 'rejected'), 'people:workforce.toast.timesheetRejected')}
                    className="font-bold text-red-700 disabled:opacity-50">{t('people:workforce.button.reject')}</button>
                </div>
              </div>
            ))}
          </div>
        )}
        <form data-testid="workforce-swap-form" onSubmit={event => {
          event.preventDefault();
          void run(() => ApiService.requestShiftSwap({
            tenantId, scheduleId: swapScheduleId, toEmployeeId: swapToEmployeeId,
            effectiveDate: swapDate, reason: swapReason.trim() || 'Shift swap'
          }), 'people:workforce.toast.timeRecordUpdated');
          setSwapReason('');
        }} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <select data-testid="workforce-swap-schedule" aria-label={t('people:workforce.hours.schedule')} value={swapScheduleId} onChange={event => setSwapScheduleId(event.target.value)}
            className="retail-input px-2 text-xs">
            {schedules.map(schedule => <option key={schedule.id} value={schedule.id}>{schedule.name}</option>)}
          </select>
          <select data-testid="workforce-swap-employee" aria-label={t('people:workforce.hours.swapWith')} value={swapToEmployeeId} onChange={event => setSwapToEmployeeId(event.target.value)}
            className="retail-input px-2 text-xs">
            {employees.filter(employee => employee.id !== user.id).map(employee => (
              <option key={employee.id} value={employee.id}>{employee.name}</option>
            ))}
          </select>
          <input data-testid="workforce-swap-date" aria-label={t('people:workforce.hours.effectiveDate')} type="date" value={swapDate} onChange={event => setSwapDate(event.target.value)}
            className="retail-input px-2 text-xs" />
          <button data-testid="workforce-swap-submit" type="submit" disabled={busy || !swapScheduleId || !swapToEmployeeId || employees.length < 2}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">
            {t('people:workforce.button.requestSwap')}
          </button>
          <input data-testid="workforce-swap-reason" aria-label={t('people:workforce.label.reason')} value={swapReason} onChange={event => setSwapReason(event.target.value)}
            placeholder={t('people:workforce.label.reason')} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs sm:col-span-4" />
        </form>
      </div>

      <div data-testid="workforce-time-review-request" className="rounded-xl border border-slate-200 bg-white p-3 space-y-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-slate-600" />
          <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.reviewTitle')}</h4>
        </div>
        <form data-testid="workforce-review-form" onSubmit={event => {
          event.preventDefault();
          void run(() => ApiService.requestTimeReview({
            tenantId, kind: reviewKind, clockIn: new Date(reviewClockIn).toISOString(),
            clockOut: new Date(reviewClockOut).toISOString(), breakMinutes: Number(reviewBreak),
            reason: reviewReason.trim()
          }), 'people:workforce.toast.timeRecordUpdated');
          setReviewClockIn('');
          setReviewClockOut('');
          setReviewReason('');
        }} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select data-testid="workforce-review-kind" aria-label={t('people:workforce.hours.reviewKind')} value={reviewKind} onChange={event => setReviewKind(event.target.value as typeof reviewKind)}
            className="retail-input px-2 text-xs">
            {KINDS.map(kind => <option key={kind} value={kind}>{t(`people:workforce.hours.kind.${kind}` as `people:workforce.hours.kind.${string}`)}</option>)}
          </select>
          <input data-testid="workforce-review-clock-in" aria-label={t('people:workforce.table.clockIn')} type="datetime-local" required value={reviewClockIn}
            onChange={event => setReviewClockIn(event.target.value)} className="retail-input px-2 text-xs" />
          <input data-testid="workforce-review-clock-out" aria-label={t('people:workforce.table.clockOut')} type="datetime-local" required value={reviewClockOut}
            onChange={event => setReviewClockOut(event.target.value)} className="retail-input px-2 text-xs" />
          <input data-testid="workforce-review-break" aria-label={t('people:workforce.label.breakMinutes')} type="number" min="0" value={reviewBreak}
            onChange={event => setReviewBreak(event.target.value)} className="retail-input px-2 text-xs" />
          <input data-testid="workforce-review-reason" aria-label={t('people:workforce.label.reason')} required minLength={5} maxLength={500} value={reviewReason}
            onChange={event => setReviewReason(event.target.value)} placeholder={t('people:workforce.label.reason')}
            className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2" />
          <button data-testid="workforce-review-submit" type="submit" disabled={busy}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 sm:col-span-3">
            {t('people:workforce.button.submitReview')}
          </button>
        </form>
      </div>

      {(canManage || reviews.length > 0) && (
        <div data-testid="workforce-time-review-queue" className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.reviewQueue')}</h4>
          {reviews.map(review => (
            <div key={review.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-2 text-xs">
              <div>
                <p className="font-semibold text-slate-800">
                  {review.employeeName || review.employeeId} · {t(`people:workforce.hours.kind.${review.kind}` as `people:workforce.hours.kind.${string}`)}
                </p>
                <p className="text-[11px] text-slate-500">{toLocalInput(review.clockIn)} → {toLocalInput(review.clockOut)} · {review.reason}</p>
              </div>
              {canManage && review.status === 'requested' && (
                <div className="flex gap-2">
                  <button data-testid={`workforce-review-approve-${review.id}`} disabled={busy} onClick={() => void run(() => ApiService.reviewTimeReview(tenantId, review.id, 'approved'), 'people:workforce.toast.timesheetApproved')}
                    className="font-bold text-emerald-700 disabled:opacity-50">{t('people:workforce.button.approve')}</button>
                  <button data-testid={`workforce-review-reject-${review.id}`} disabled={busy} onClick={() => void run(() => ApiService.reviewTimeReview(tenantId, review.id, 'rejected'), 'people:workforce.toast.timesheetRejected')}
                    className="font-bold text-red-700 disabled:opacity-50">{t('people:workforce.button.reject')}</button>
                </div>
              )}
              {review.status !== 'requested' && <span className="text-[11px] font-bold uppercase text-slate-500">{review.status}</span>}
            </div>
          ))}
          {reviews.length === 0 && <p className="text-xs text-slate-500">{t('people:workforce.hours.noReviews')}</p>}
        </div>
      )}

      {!canManage && (
        <div data-testid="workforce-my-hours-history" className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.myHistory')}</h4>
          </div>
          <div className="mt-2 space-y-1">
            {history.map(entry => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 text-xs">
                <span>{toLocalInput(entry.clockIn)} → {entry.clockOut ? toLocalInput(entry.clockOut) : '—'}</span>
                <span className="font-semibold text-slate-700">{entry.hours ?? '—'} {t('people:workforce.unit.hours')}
                  {entry.reviewStatus ? ` · ${entry.reviewStatus}` : ''}
                </span>
              </div>
            ))}
            {history.length === 0 && <p className="text-xs text-slate-500">{t('people:workforce.hours.noHistory')}</p>}
          </div>
        </div>
      )}

      {canManage && (
        <div data-testid="workforce-audit-trail" className="rounded-xl border border-slate-200 bg-white p-3">
          <h4 className="text-xs font-bold uppercase text-slate-600">{t('people:workforce.hours.auditTitle')}</h4>
          <div className="mt-2 space-y-1">
            {entries.map(entry => (
              <div key={entry.id} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
                <button onClick={() => void showAudit(entry.id)} className="font-semibold text-slate-800">
                  {entry.employeeName} · {toLocalInput(entry.clockIn)}
                </button>
                {(auditRows[entry.id] || []).map((row, index) => (
                  <p key={`${entry.id}-${index}`} className="mt-1 text-[11px] text-slate-500">
                    {row.action} · {row.reason || '—'} · {new Date(row.at).toLocaleString()}
                  </p>
                ))}
              </div>
            ))}
            {entries.length === 0 && <p className="text-xs text-slate-500">{t('people:workforce.hours.noHistory')}</p>}
          </div>
        </div>
      )}
    </section>
  );
};
