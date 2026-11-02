import React, { useMemo, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Employee, ShiftSchedule } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';

interface SchedulePlannerProps {
  schedules: ShiftSchedule[];
  employees: Employee[];
  onSaveSchedules: (schedules: ShiftSchedule[]) => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const JS_DAY: Record<number, string> = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 0: 'Sun' };

type Draft = {
  id?: string;
  employeeId: string;
  name: string;
  startTime: string;
  endTime: string;
  days: string[];
  active: boolean;
  color?: string;
};

const emptyDraft = (): Draft => ({
  employeeId: '',
  name: '',
  startTime: '09:00',
  endTime: '17:00',
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  active: true
});

export const SchedulePlanner: React.FC<SchedulePlannerProps> = ({
  schedules,
  employees,
  onSaveSchedules,
  onShowToast
}) => {
  const { t, language } = useI18n();
  const [view, setView] = useState<'week' | 'month'>('week');
  const [monthOffset, setMonthOffset] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);

  const activeEmployees = useMemo(() => employees.filter(e => e.active), [employees]);
  const employeeName = (schedule: ShiftSchedule) =>
    activeEmployees.find(e => e.id === schedule.employeeId)?.name || schedule.employeeName || schedule.name;

  const todayDay = JS_DAY[new Date().getDay()];
  const visibleSchedules = schedules.filter(s => s.active);

  const monthDate = new Date();
  monthDate.setDate(1);
  monthDate.setMonth(monthDate.getMonth() + monthOffset);
  const monthLabel = new Intl.DateTimeFormat(language === 'ar' ? 'ar-EG' : 'en-US', {
    month: 'long',
    year: 'numeric'
  }).format(monthDate);
  const firstOffset = (monthDate.getDay() + 6) % 7;
  const daysInMonth = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();

  const saveDraft = () => {
    if (!draft) return;
    if (!draft.days.length) {
      onShowToast(t('dashboard:schedule.error.days'), 'err');
      return;
    }
    const employee = activeEmployees.find(e => e.id === draft.employeeId);
    const name = employee?.name || draft.name.trim() || t('dashboard:schedule.teamShift');
    const record: ShiftSchedule = {
      id: draft.id || `shift-${Date.now()}`,
      name,
      startTime: draft.startTime || '09:00',
      endTime: draft.endTime || '17:00',
      days: draft.days,
      active: draft.active,
      color: draft.color || '#f59e0b',
      employeeId: employee?.id,
      employeeName: employee?.name
    };
    const exists = schedules.some(s => s.id === record.id);
    onSaveSchedules(exists ? schedules.map(s => (s.id === record.id ? record : s)) : [...schedules, record]);
    onShowToast(t(exists ? 'dashboard:schedule.toastUpdated' : 'dashboard:schedule.toastAdded'), 'ok');
    setDraft(null);
  };

  const edit = (schedule: ShiftSchedule) => {
    setDraft({
      id: schedule.id,
      employeeId: schedule.employeeId || '',
      name: schedule.name,
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      days: [...schedule.days],
      active: schedule.active,
      color: schedule.color
    });
  };

  const toggleDay = (day: string) => {
    setDraft(prev => {
      if (!prev) return prev;
      const days = prev.days.includes(day) ? prev.days.filter(d => d !== day) : [...prev.days, day];
      return { ...prev, days };
    });
  };

  const remove = (schedule: ShiftSchedule) => {
    if (!window.confirm(t('dashboard:schedule.confirmDelete', { name: employeeName(schedule) }))) return;
    onSaveSchedules(schedules.filter(s => s.id !== schedule.id));
    onShowToast(t('dashboard:schedule.toastRemoved'), 'ok');
  };

  const shiftsForDay = (day: string) => visibleSchedules.filter(s => s.days.includes(day));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
          <h3 className="text-sm font-bold text-slate-900 truncate">{t('dashboard:schedule.title')}</h3>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <div className="flex rounded-lg bg-slate-100 p-0.5">
            {(['week', 'month'] as const).map(mode => (
              <button
                key={mode}
                onClick={() => setView(mode)}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors ${
                  view === mode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                {t(`dashboard:schedule.${mode}`)}
              </button>
            ))}
          </div>
          <button
            onClick={() => setDraft(draft ? null : emptyDraft())}
            className="h-8 w-8 rounded-lg bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center transition-colors"
            aria-label={t('dashboard:schedule.add')}
            title={t('dashboard:schedule.add')}
          >
            {draft ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {draft && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block text-[10px] font-bold text-slate-600">
              {t('dashboard:schedule.employee')}
              <select
                value={draft.employeeId}
                onChange={e => setDraft({ ...draft, employeeId: e.target.value })}
                className="mt-1 w-full h-9 bg-white border border-slate-200 rounded-lg px-2 text-xs text-slate-800"
              >
                <option value="">{t('dashboard:schedule.teamShift')}</option>
                {activeEmployees.map(employee => (
                  <option key={employee.id} value={employee.id}>{employee.name}</option>
                ))}
              </select>
            </label>
            <label className="block text-[10px] font-bold text-slate-600">
              {t('dashboard:schedule.start')}
              <input
                type="time"
                value={draft.startTime}
                onChange={e => setDraft({ ...draft, startTime: e.target.value })}
                className="mt-1 w-full h-9 bg-white border border-slate-200 rounded-lg px-2 text-xs text-slate-800"
              />
            </label>
            <label className="block text-[10px] font-bold text-slate-600">
              {t('dashboard:schedule.end')}
              <input
                type="time"
                value={draft.endTime}
                onChange={e => setDraft({ ...draft, endTime: e.target.value })}
                className="mt-1 w-full h-9 bg-white border border-slate-200 rounded-lg px-2 text-xs text-slate-800"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {WEEK.map(day => (
              <button
                key={day}
                type="button"
                onClick={() => toggleDay(day)}
                className={`h-7 px-2 rounded-md text-[10px] font-bold border transition-colors ${
                  draft.days.includes(day)
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-500 border-slate-200'
                }`}
              >
                {t(`people:workforce.weekday.${day.toLowerCase()}`)}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setDraft(null)} className="h-8 px-3 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold">
              {t('common:cancel')}
            </button>
            <button onClick={saveDraft} className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold">
              {t('common:save')}
            </button>
          </div>
        </div>
      )}

      {view === 'week' ? (
        <div className="mt-3 space-y-1">
          {WEEK.map(day => {
            const dayShifts = shiftsForDay(day);
            const isToday = day === todayDay;
            return (
              <div key={day} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${isToday ? 'bg-amber-50' : ''}`}>
                <span className={`w-9 text-[10px] font-bold uppercase ${isToday ? 'text-amber-700' : 'text-slate-400'}`}>
                  {t(`people:workforce.weekday.${day.toLowerCase()}`)}
                </span>
                <div className="flex flex-wrap gap-1 min-w-0 flex-1">
                  {dayShifts.length === 0 ? (
                    <span className="text-[10px] text-slate-300">—</span>
                  ) : (
                    dayShifts.map(shift => (
                      <span
                        key={`${day}-${shift.id}`}
                        className="inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-700"
                        title={`${employeeName(shift)} · ${shift.startTime}–${shift.endTime}`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: shift.color || '#f59e0b' }} />
                        <span className="truncate max-w-[110px]">{employeeName(shift)}</span>
                        <span className="font-mono text-slate-400 tabular-nums">{shift.startTime}</span>
                      </span>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3">
          <div className="flex items-center justify-between mb-2">
            <button onClick={() => setMonthOffset(monthOffset - 1)} className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center">
              <ChevronLeft className="w-4 h-4 rtl-flip" />
            </button>
            <span className="text-xs font-bold text-slate-800">{monthLabel}</span>
            <button onClick={() => setMonthOffset(monthOffset + 1)} className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center">
              <ChevronRight className="w-4 h-4 rtl-flip" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEK.map(day => (
              <span key={day} className="text-[9px] font-bold uppercase text-slate-400 py-1">
                {t(`people:workforce.weekday.${day.toLowerCase()}`)}
              </span>
            ))}
            {Array.from({ length: firstOffset }).map((_, index) => <span key={`empty-${index}`} />)}
            {Array.from({ length: daysInMonth }).map((_, index) => {
              const date = new Date(monthDate.getFullYear(), monthDate.getMonth(), index + 1);
              const day = JS_DAY[date.getDay()];
              const count = shiftsForDay(day).length;
              const isToday = new Date().toDateString() === date.toDateString();
              return (
                <div
                  key={index}
                  className={`aspect-square rounded-md border flex flex-col items-center justify-center gap-0.5 ${
                    isToday ? 'border-amber-400 bg-amber-50' : 'border-slate-100 bg-slate-50/50'
                  }`}
                >
                  <span className={`text-[10px] font-semibold ${isToday ? 'text-amber-700' : 'text-slate-600'}`}>{index + 1}</span>
                  {count > 0 && (
                    <span className="text-[8px] font-bold text-amber-600 leading-none">
                      {t('dashboard:schedule.shiftsCount', { count })}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {schedules.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2 space-y-1">
          {schedules.slice(0, 4).map(schedule => (
            <div key={schedule.id} className="flex items-center gap-2 text-[11px]">
              <span className="w-1.5 h-5 rounded-full shrink-0" style={{ backgroundColor: schedule.color || '#f59e0b' }} />
              <span className="font-semibold text-slate-800 truncate">{employeeName(schedule)}</span>
              <span className="font-mono text-slate-400 tabular-nums shrink-0">{schedule.startTime}–{schedule.endTime}</span>
              <span className="text-slate-400 truncate hidden sm:inline">{schedule.days.map(d => t(`people:workforce.weekday.${d.toLowerCase()}`)).join(', ')}</span>
              <div className="ms-auto flex items-center gap-0.5 shrink-0">
                <button onClick={() => edit(schedule)} className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center" aria-label={t('common:edit')}>
                  <Pencil className="w-3 h-3" />
                </button>
                <button onClick={() => remove(schedule)} className="w-6 h-6 rounded-md hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center" aria-label={t('common:delete')}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {schedules.length === 0 && !draft && (
        <p className="mt-3 text-[11px] text-slate-400">{t('dashboard:schedule.empty')}</p>
      )}
    </div>
  );
};
