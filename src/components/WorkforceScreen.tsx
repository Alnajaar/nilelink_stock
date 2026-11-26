import React, { useCallback, useEffect, useState } from 'react';
import { Clock3, Download, LogIn, LogOut, Pause, Play, RefreshCw, CalendarClock, FileSpreadsheet, FileText } from 'lucide-react';
import * as XLSX from '@e965/xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Employee, ShiftSchedule } from '../types/stock';
import { ApiService, WorkforceTimeEntry } from '../services/apiService';
import { phaseFromMinutes, ShiftPhase } from '../services/shiftService';
import { useI18n } from '../i18n/I18nProvider';
import { isBusinessTypeEnabled } from '../businessTypes';
import { SupermarketWorkforcePanel } from './SupermarketWorkforcePanel';

interface WorkforceScreenProps {
  tenantId: string;
  user: Employee;
  cafeName?: string;
  schedules?: ShiftSchedule[];
  businessType?: string | null;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shiftTypeOf(clockIn: string): ShiftPhase {
  const date = new Date(clockIn);
  return phaseFromMinutes(date.getHours() * 60 + date.getMinutes());
}

function minutesOfDay(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function isScheduleActiveNow(schedule: ShiftSchedule, now: Date): boolean {
  if (!schedule.active) return false;
  if (schedule.days.length && !schedule.days.includes(WEEKDAY[now.getDay()])) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = minutesOfDay(schedule.startTime);
  const end = minutesOfDay(schedule.endTime);
  return end > start ? mins >= start && mins < end : mins >= start || mins < end;
}

function initialRange(): { from: string; to: string } {
  const today = new Date().toISOString().slice(0, 10);
  return { from: `${today.slice(0, 8)}01`, to: today };
}

function localDateTimeInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export const WorkforceScreen: React.FC<WorkforceScreenProps> = ({ tenantId, user, cafeName = 'Store', schedules = [], businessType = null, onShowToast }) => {
  const supermarketHours = isBusinessTypeEnabled(businessType, 'workforce');
  const canManage = ['admin', 'manager', 'superadmin'].includes(user.role);
  const canClock = user.role !== 'superadmin';
  const [range, setRange] = useState(initialRange);
  const [activeEntry, setActiveEntry] = useState<WorkforceTimeEntry | null>(null);
  const [entries, setEntries] = useState<WorkforceTimeEntry[]>([]);
  const [shiftFilter, setShiftFilter] = useState<ShiftPhase | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [apiReady, setApiReady] = useState(false);
  const [error, setError] = useState('');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const { t } = useI18n();
  const [correctionClockIn, setCorrectionClockIn] = useState('');
  const [correctionClockOut, setCorrectionClockOut] = useState('');
  const [correctionBreakMinutes, setCorrectionBreakMinutes] = useState('0');
  const [correctionReason, setCorrectionReason] = useState('');

  const refresh = useCallback(async () => {
    setError('');
    try {
      const results = await Promise.all([
        canClock ? ApiService.getMyTime() : Promise.resolve(null),
        canManage ? ApiService.getTimeEntries(tenantId, range.from, range.to) : Promise.resolve([])
      ]);
      setActiveEntry(results[0]);
      setEntries(results[1]);
      setApiReady(true);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t('people:workforce.error.loadFailed');
      setError(message);
      setApiReady(false);
    }
  }, [canClock, canManage, range.from, range.to, tenantId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const clock = async (action: 'clock_in' | 'clock_out' | 'start_break' | 'end_break') => {
    setBusy(true);
    try {
      await ApiService.recordClockAction({ tenantId, action });
      await refresh();
      onShowToast(t('people:workforce.toast.timeRecordUpdated'));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.updateTimeRecordFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (entryId: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await ApiService.approveTimeEntry(tenantId, entryId, decision);
      await refresh();
      onShowToast(decision === 'approved' ? t('people:workforce.toast.timesheetApproved') : t('people:workforce.toast.timesheetRejected'));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.updateTimesheetFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const decideOvertime = async (entryId: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await ApiService.reviewOvertime(tenantId, entryId, decision);
      await refresh();
      onShowToast(decision === 'approved' ? t('people:workforce.toast.overtimeApproved') : t('people:workforce.toast.overtimeRejected'));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.reviewOvertimeFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const startCorrection = (entry: WorkforceTimeEntry) => {
    setEditingEntryId(entry.id);
    setCorrectionClockIn(localDateTimeInput(entry.clockIn));
    setCorrectionClockOut(localDateTimeInput(entry.clockOut));
    setCorrectionBreakMinutes(String(entry.breakMinutes));
    setCorrectionReason('');
  };

  const saveCorrection = async (event: React.FormEvent, entryId: string) => {
    event.preventDefault();
    setBusy(true);
    try {
      await ApiService.correctTimeEntry({
        tenantId,
        entryId,
        clockIn: new Date(correctionClockIn).toISOString(),
        clockOut: new Date(correctionClockOut).toISOString(),
        breakMinutes: Number(correctionBreakMinutes),
        reason: correctionReason.trim()
      });
      setEditingEntryId(null);
      await refresh();
      onShowToast(t('people:workforce.toast.correctionSaved'));
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.correctionFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const downloadCsv = async () => {
    setBusy(true);
    try {
      const csv = await ApiService.exportPayroll(tenantId, range.from, range.to);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `time-export-${range.from}-${range.to}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:workforce.error.exportFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const clockIn = activeEntry !== null;
  const onBreak = Boolean(activeEntry?.breakStartedAt);
  const visibleEntries = shiftFilter === 'all'
    ? entries
    : entries.filter(entry => shiftTypeOf(entry.clockIn) === shiftFilter);
  const pending = entries.filter(entry => entry.status === 'submitted');
  const pendingOvertime = entries.filter(entry => entry.overtimeStatus === 'requested');

  const perEmployeeTotals = React.useMemo(() => {
    const map = new Map<string, { name: string; shifts: number; hours: number; regular: number; overtime: number }>();
    for (const entry of visibleEntries) {
      const key = entry.employeeName || t('people:workforce.label.unknownEmployee');
      const current = map.get(key) || { name: key, shifts: 0, hours: 0, regular: 0, overtime: 0 };
      current.shifts += 1;
      current.hours += entry.hours ?? 0;
      current.regular += entry.regularHours ?? 0;
      current.overtime += entry.overtimeHours ?? 0;
      map.set(key, current);
    }
    return Array.from(map.values()).sort((a, b) => b.hours - a.hours);
  }, [visibleEntries]);

  const round2 = (value: number) => Math.round(value * 100) / 100;

  const exportRows = () => {
    const header = [t('people:workforce.table.employee'), t('people:workforce.table.shift'), t('people:workforce.table.clockIn'), t('people:workforce.table.clockOut'), t('people:workforce.export.breakMinutes'), t('people:workforce.export.regularHours'), t('people:workforce.export.overtimeHours'), t('people:workforce.export.totalHours'), t('people:workforce.table.status')];
    const rows = visibleEntries.map(entry => [
      entry.employeeName || '',
      shiftTypeOf(entry.clockIn),
      new Date(entry.clockIn).toLocaleString(),
      entry.clockOut ? new Date(entry.clockOut).toLocaleString() : '',
      entry.breakMinutes,
      entry.regularHours ?? '',
      entry.overtimeHours ?? 0,
      entry.hours ?? '',
      entry.status
    ]);
    return { header, rows };
  };

  const exportExcel = () => {
    const { header, rows } = exportRows();
    const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Timesheet');
    XLSX.writeFile(workbook, `timesheet-${range.from}-${range.to}.xlsx`);
  };

  const exportPdf = () => {
    const { header, rows } = exportRows();
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text(t('people:workforce.pdf.title', { cafeName }), 14, 16);
    doc.setFontSize(9);
    const periodLabel = shiftFilter === 'all'
      ? t('people:workforce.pdf.periodAll', { from: range.from, to: range.to })
      : t('people:workforce.pdf.periodShift', { from: range.from, to: range.to, shift: shiftFilter });
    doc.text(periodLabel, 14, 22);
    autoTable(doc, {
      head: [header],
      body: rows.map(row => row.map(cell => String(cell))),
      startY: 27,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42] }
    });
    doc.save(`timesheet-${range.from}-${range.to}.pdf`);
  };

  return (
    <div className="max-w-5xl mx-auto pb-20 space-y-6">
      <header className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
          <Clock3 className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-slate-900">{t('people:workforce.screen.title')}</h2>
          <p className="text-xs text-slate-500">{t('people:workforce.screen.subtitle')}</p>
        </div>
      </header>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {canClock && schedules.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 mb-3">
            <CalendarClock className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">{t('people:workforce.section.shiftTemplates')}</h3>
            <span className="text-[11px] text-slate-500">{t('people:workforce.hint.shiftTemplates')}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {schedules.map(schedule => {
              const live = isScheduleActiveNow(schedule, new Date());
              return (
                <div
                  key={schedule.id}
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    live ? 'border-emerald-300 bg-emerald-50' : 'border-slate-200 bg-slate-50'
                  } ${!schedule.active ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: schedule.color || '#f59e0b' }} />
                    <span className="font-bold text-slate-900">{schedule.name}</span>
                    {live && <span className="text-[10px] font-bold uppercase text-emerald-700">{t('people:workforce.label.now')}</span>}
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums text-slate-500">
                    {schedule.startTime}–{schedule.endTime} · {schedule.days.map(d => t(`workforce.weekday.${d.toLowerCase()}` as `workforce.weekday.${string}`)).join(', ')}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {canClock && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900">{user.name}</h3>
              <p className="text-xs text-slate-500">
                {activeEntry ? t('people:workforce.status.clockedIn', { time: new Date(activeEntry.clockIn).toLocaleString() }) : t('people:workforce.status.clockedOut')}
                {activeEntry && ` · ${t('people:workforce.hint.breakMinutes', { minutes: activeEntry.breakMinutes })}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!clockIn ? (
                <button disabled={busy || !apiReady} onClick={() => void clock('clock_in')}
                  className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 flex items-center gap-2">
                  <LogIn className="w-4 h-4" /> {t('people:workforce.button.clockIn')}
                </button>
              ) : (
                <>
                  <button disabled={busy || !apiReady} onClick={() => void clock(onBreak ? 'end_break' : 'start_break')}
                    className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 flex items-center gap-2">
                    {onBreak ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                    {onBreak ? t('people:workforce.button.endBreak') : t('people:workforce.button.startBreak')}
                  </button>
                  {!onBreak && (
                    <button disabled={busy || !apiReady} onClick={() => void clock('clock_out')}
                      className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 flex items-center gap-2">
                      <LogOut className="w-4 h-4" /> {t('people:workforce.button.clockOut')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {canManage && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <label className="text-xs font-semibold text-slate-600">{t('people:workforce.label.from')}
                <input type="date" value={range.from} max={range.to} onChange={event => setRange(prev => ({ ...prev, from: event.target.value }))}
                  className="mt-1 block rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm" />
              </label>
              <label className="text-xs font-semibold text-slate-600">{t('people:workforce.label.to')}
                <input type="date" value={range.to} min={range.from} onChange={event => setRange(prev => ({ ...prev, to: event.target.value }))}
                  className="mt-1 block rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm" />
              </label>
              <label className="text-xs font-semibold text-slate-600">{t('people:workforce.label.shift')}
                <select value={shiftFilter} onChange={event => setShiftFilter(event.target.value as ShiftPhase | 'all')}
                  className="mt-1 block rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
                  <option value="all">{t('people:workforce.filter.allShifts')}</option>
                  <option value="AM">{t('people:workforce.shift.AM')}</option>
                  <option value="Mid">{t('people:workforce.shift.Mid')}</option>
                  <option value="PM">{t('people:workforce.shift.PM')}</option>
                  <option value="Night">{t('people:workforce.shift.Night')}</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} onClick={() => void refresh()}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5" /> {t('people:workforce.button.refresh')}
              </button>
              <button disabled={busy || !apiReady || visibleEntries.length === 0} onClick={exportExcel}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 flex items-center gap-1.5 disabled:opacity-50">
                <FileSpreadsheet className="w-3.5 h-3.5" /> {t('people:workforce.button.excel')}
              </button>
              <button disabled={busy || !apiReady || visibleEntries.length === 0} onClick={exportPdf}
                className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 flex items-center gap-1.5 disabled:opacity-50">
                <FileText className="w-3.5 h-3.5" /> {t('people:workforce.button.pdf')}
              </button>
              <button disabled={busy || !apiReady} onClick={() => void downloadCsv()}
                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> {t('people:workforce.button.exportApprovedTime')}
              </button>
            </div>
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {t('people:workforce.hint.exportScope')}
          </p>

          {perEmployeeTotals.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">{t('people:workforce.section.hoursPerEmployee')}</h3>
                <span className="text-[11px] text-slate-500">
                  {range.from} → {range.to}{shiftFilter === 'all' ? '' : ` · ${shiftFilter}`}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {perEmployeeTotals.map(totals => (
                  <div key={totals.name} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-slate-900">{totals.name}</span>
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        {totals.shifts} {t('people:workforce.shifts', { count: totals.shifts })}
                      </span>
                    </div>
                    <div className="mt-2 flex items-end gap-1">
                      <span className="text-2xl font-bold tabular-nums text-slate-900">{round2(totals.hours)}</span>
                      <span className="pb-0.5 text-xs font-semibold text-slate-500">{t('people:workforce.unit.hours')}</span>
                    </div>
                    {(totals.regular > 0 || totals.overtime > 0) && (
                      <div className="mt-1 text-[11px] text-slate-500">
                        {t('people:workforce.label.regular', { hours: round2(totals.regular) })}
                        {totals.overtime > 0 && <span className="text-amber-700"> ·                         {t('people:workforce.label.overtime', { hours: round2(totals.overtime) })}</span>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
            <table className="w-full min-w-[700px] text-start text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="p-3 font-semibold">{t('people:workforce.table.employee')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.shift')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.clockIn')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.clockOut')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.hours')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.overtime')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.status')}</th>
                  <th className="p-3 font-semibold">{t('people:workforce.table.review')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleEntries.map(entry => (
                  <React.Fragment key={entry.id}>
                    <tr>
                      <td className="p-3 font-semibold text-slate-800">{entry.employeeName}</td>
                      <td className="p-3">
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-600">{shiftTypeOf(entry.clockIn)}</span>
                      </td>
                      <td className="p-3 text-slate-600">{new Date(entry.clockIn).toLocaleString()}</td>
                      <td className="p-3 text-slate-600">{entry.clockOut ? new Date(entry.clockOut).toLocaleString() : '—'}</td>
                      <td className="p-3 text-slate-700">
                        {entry.hours ?? '—'}
                        {typeof entry.regularHours === 'number' && typeof entry.overtimeHours === 'number' && entry.overtimeHours > 0 && (
                          <span className="block text-[10px] text-slate-400">{t('people:workforce.hint.hoursBreakdown', { regular: entry.regularHours, overtime: entry.overtimeHours })}</span>
                        )}
                      </td>
                      <td className="p-3">
                        {entry.overtimeStatus && entry.overtimeStatus !== 'none' ? (
                          <div className="space-y-1">
                            <span className={`block text-[10px] font-bold uppercase ${
                              entry.overtimeStatus === 'approved' ? 'text-emerald-700'
                                : entry.overtimeStatus === 'rejected' ? 'text-red-700' : 'text-amber-700'
                            }`}>
                              {entry.overtimeStatus} · {entry.overtimeMinutes} min
                            </span>
                            {entry.overtimeStatus === 'requested' && (
                              <div className="flex gap-2">
                                <button disabled={busy || !apiReady} onClick={() => void decideOvertime(entry.id, 'approved')}
                                  className="font-bold text-emerald-700 disabled:opacity-50">{t('people:workforce.button.approveOvertime')}</button>
                                <button disabled={busy || !apiReady} onClick={() => void decideOvertime(entry.id, 'rejected')}
                                  className="font-bold text-red-700 disabled:opacity-50">{t('people:workforce.button.rejectOvertime')}</button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="p-3 capitalize text-slate-600">{entry.status}</td>
                      <td className="p-3">
                        <div className="flex gap-2">
                          {entry.status === 'submitted' && (
                            <>
                              <button disabled={busy || !apiReady} onClick={() => void decide(entry.id, 'approved')} className="font-bold text-emerald-700 disabled:opacity-50">{t('people:workforce.button.approve')}</button>
                              <button disabled={busy || !apiReady} onClick={() => void decide(entry.id, 'rejected')} className="font-bold text-red-700 disabled:opacity-50">{t('people:workforce.button.reject')}</button>
                            </>
                          )}
                          {['submitted', 'rejected'].includes(entry.status) && (
                            <button disabled={busy || !apiReady} onClick={() => startCorrection(entry)}
                              className="font-bold text-amber-700 disabled:opacity-50">
                              {editingEntryId === entry.id ? t('people:workforce.button.editing') : t('people:workforce.button.correct')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {editingEntryId === entry.id && (
                      <tr>
                        <td colSpan={8} className="p-3">
                          <form onSubmit={event => void saveCorrection(event, entry.id)}
                            className="grid grid-cols-1 gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:grid-cols-2 lg:grid-cols-5">
                            <label className="text-xs font-semibold text-slate-700">{t('people:workforce.table.clockIn')}
                              <input type="datetime-local" required value={correctionClockIn}
                                onChange={event => setCorrectionClockIn(event.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2" />
                            </label>
                            <label className="text-xs font-semibold text-slate-700">{t('people:workforce.table.clockOut')}
                              <input type="datetime-local" required value={correctionClockOut}
                                onChange={event => setCorrectionClockOut(event.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2" />
                            </label>
                            <label className="text-xs font-semibold text-slate-700">{t('people:workforce.label.breakMinutes')}
                              <input type="number" min="0" step="1" required value={correctionBreakMinutes}
                                onChange={event => setCorrectionBreakMinutes(event.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2" />
                            </label>
                            <label className="text-xs font-semibold text-slate-700 sm:col-span-2">{t('people:workforce.label.reason')}
                              <input type="text" minLength={5} maxLength={500} required value={correctionReason}
                                onChange={event => setCorrectionReason(event.target.value)}
                                className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2" />
                            </label>
                            <div className="flex items-end gap-2">
                              <button type="submit" disabled={busy || !apiReady}
                                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"                              >{t('people:workforce.button.saveCorrection')}</button>
                              <button type="button" onClick={() => setEditingEntryId(null)}
                                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">{t('people:workforce.button.cancel')}</button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
                {visibleEntries.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-slate-500">{t('people:workforce.empty.noEntries')}</td></tr>}
              </tbody>
            </table>
          </div>
          {pending.length > 0 && <p className="text-xs text-amber-700">{t('people:workforce.pendingApprovals', { count: pending.length })}</p>}
          {pendingOvertime.length > 0 && <p className="text-xs text-amber-700">{t('people:workforce.pendingOvertime', { count: pendingOvertime.length })}</p>}
        </section>
      )}

      {supermarketHours && (
        <SupermarketWorkforcePanel
          tenantId={tenantId}
          user={user}
          businessType={businessType}
          canManage={canManage}
          entries={entries}
          onShowToast={onShowToast}
          onChanged={() => void refresh()}
        />
      )}
    </div>
  );
};
