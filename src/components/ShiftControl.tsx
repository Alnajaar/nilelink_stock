import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock3, LogIn, LogOut, Pause, Play, ChevronRight, AlarmClock } from 'lucide-react';
import { Employee, ShiftSchedule } from '../types/stock';
import { ApiService, WorkforceTimeEntry } from '../services/apiService';
import { NotificationService } from '../services/notificationService';
import { detectShift, shiftEndInstant } from '../services/shiftService';
import { useI18n } from '../i18n/I18nProvider';
import { isBusinessTypeEnabled } from '../businessTypes';

interface ShiftControlProps {
  tenantId: string;
  user: Employee;
  cafeName?: string;
  schedules?: ShiftSchedule[];
  businessType?: string | null;
  onOpenShift: () => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

export const ShiftControl: React.FC<ShiftControlProps> = ({
  tenantId,
  user,
  cafeName,
  schedules = [],
  businessType = null,
  onOpenShift,
  onShowToast
}) => {
  const { t, formatTime } = useI18n();
  const supermarketHours = isBusinessTypeEnabled(businessType, 'workforce');
  const resolvedCafeName = cafeName ?? t('people:shift.defaultCafe');
  const canClock = user.role !== 'superadmin';
  const [entry, setEntry] = useState<WorkforceTimeEntry | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [remindedEntryId, setRemindedEntryId] = useState<string | null>(null);
  const [extraHourEntryId, setExtraHourEntryId] = useState<string | null>(null);
  const lastNotifyRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!canClock) return;
    try {
      const active = await ApiService.getMyTime();
      setEntry(active);
      setVisible(true);
    } catch {
      setVisible(false);
    }
  }, [canClock]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Ticker so the shift-end reminder appears on time.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const detected = useMemo(() => detectShift(now, schedules), [now, schedules]);
  const shiftEnd = useMemo(() => shiftEndInstant(detected, now), [detected, now]);

  const showReminder =
    entry !== null &&
    schedules.length > 0 &&
    shiftEnd !== null &&
    now.getTime() >= shiftEnd.getTime() &&
    entry.id !== extraHourEntryId &&
    (!entry.overtimeStatus || entry.overtimeStatus === 'none');

  // Once the scheduled end passes while still clocked in, remind the employee.
  useEffect(() => {
    if (!showReminder || !entry || remindedEntryId === entry.id) return;
    setRemindedEntryId(entry.id);
    void NotificationService.dispatchPush(
      t('people:shift.notification.endedTitle', { name: user.name }),
      t('people:shift.notification.endedBody', { label: detected.label, endTime: detected.endTime }),
      { kind: 'shift-ended' }
    );
  }, [showReminder, entry, remindedEntryId, detected, user.name]);

  const action = async (next: 'clock_in' | 'clock_out' | 'start_break' | 'end_break') => {
    setBusy(true);
    try {
      if (next === 'clock_in') {
        const getLocation = () => new Promise<{ lat: number; lng: number }>((resolve, reject) => {
          if (!navigator.geolocation) {
            reject(new Error(t('people:shift.error.locationUnavailable')));
            return;
          }
          navigator.geolocation.getCurrentPosition(
            pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            err => {
              if (err.code === err.PERMISSION_DENIED) {
                reject(new Error(t('people:shift.error.locationPermissionDenied')));
              } else {
                reject(new Error(t('people:shift.error.locationUnavailable')));
              }
            },
            {
              enableHighAccuracy: true,
              timeout: 10_000,
              maximumAge: 0
            }
          );
        });
        const { lat, lng } = await getLocation();
        await ApiService.recordClockAction({ tenantId, action: next, lat, lng, source: supermarketHours ? 'pos' : undefined });
      } else {
        await ApiService.recordClockAction({ tenantId, action: next });
      }
      await refresh();
      onShowToast(
        next === 'clock_in'
        ? t('people:shift.toast.started', { label: detected.label })
        : next === 'clock_out'
          ? t('people:shift.toast.ended')
          : next === 'start_break'
            ? t('people:shift.toast.breakStarted')
            : t('people:shift.toast.breakEnded')
      );
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : t('people:shift.error.updateFailed');
      if (msg.includes('outside_geofence')) {
        onShowToast(t('people:shift.error.outsideGeofence', { distance: '?', max: '?' }), 'err');
      } else if (msg.includes('location_required_for_clock_in')) {
        onShowToast(t('people:shift.error.locationRequired'), 'err');
      } else {
        onShowToast(msg, 'err');
      }
    } finally {
      setBusy(false);
    }
  };

  const notifyExtraHour = async () => {
    if (!entry) return;
    const title = `⏰ ${t('people:shift.notification.extraHourTitle', { name: user.name })}`;
    const body = `${t('people:shift.notification.extraHourBody', { name: user.name, label: detected.label, endTime: detected.endTime, cafeName: resolvedCafeName })}`;
    NotificationService.saveLogs([
      {
        id: `notif-shift-${Date.now()}`,
        timestamp: new Date().toISOString(),
        title,
        body,
        type: 'SYSTEM',
        read: false
      },
      ...NotificationService.getLogs()
    ]);
    await NotificationService.dispatchPush(title, body, { kind: 'shift-extra-hour', employee: user.name });
    lastNotifyRef.current = Date.now();
  };

  const startExtraHour = async () => {
    if (!entry) return;
    setBusy(true);
    try {
      await ApiService.requestOvertime(tenantId, 60);
      setExtraHourEntryId(entry.id);
      await notifyExtraHour();
      await refresh();
      onShowToast(t('people:shift.toast.extraHourLogged'), 'ok');
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : t('people:shift.error.overtimeFailed'), 'err');
    } finally {
      setBusy(false);
    }
  };

  if (!canClock || !visible) return null;

  const onShift = entry !== null;
  const onBreak = Boolean(entry?.breakStartedAt);
  const overtimeStatus = entry?.overtimeStatus || 'none';
  const overtimeMinutes = entry?.overtimeMinutes || 0;

  return (
    <div data-testid="shift-control" className="bg-slate-900 text-white">
      <div className="border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenShift}
            className="flex items-center gap-1.5 text-start group min-w-0"
            title={t('people:shift.tooltip.openMyShift')}
          >
            <span className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${onShift ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700/60 text-slate-300'}`}>
              <Clock3 className="w-3.5 h-3.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-bold leading-tight truncate">
                {onShift
                  ? onBreak
                    ? t('people:shift.status.onBreak', { label: detected.label })
                    : t('people:shift.status.onShift', { label: detected.label })
                  : t('people:shift.status.offShift', { label: detected.label })}
              </span>
              <span data-testid="shift-status-detail" className="block text-[10px] text-slate-400 leading-tight truncate max-w-[190px] sm:max-w-none">
                {onShift
                    ? overtimeStatus === 'approved'
                      ? t('people:shift.status.overtimeApproved', { minutes: overtimeMinutes })
                      : overtimeStatus === 'requested'
                        ? t('people:shift.status.overtimePending', { minutes: overtimeMinutes })
                        : supermarketHours && (entry!.lateMinutes || entry!.clockSource)
                          ? `${t('people:shift.status.since', { time: formatTime(new Date(entry!.clockIn)) })}${entry!.lateMinutes ? ` · ${t('people:shift.status.late', { minutes: entry!.lateMinutes })}` : ''}${entry!.clockSource ? ` · ${t(`people:shift.source.${entry!.clockSource}` as `people:shift.source.${string}`)}` : ''}`
                          : t('people:shift.status.since', { time: formatTime(new Date(entry!.clockIn)) })
                    : t('people:shift.welcome', { name: user.name.split(' ')[0] })}
              </span>
            </span>
            <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-slate-300 transition-colors rtl-flip shrink-0" />
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {!onShift ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void action('clock_in')}
                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50 shadow-sm"
              >
                <LogIn className="w-3.5 h-3.5" /> {t('people:shift.button.startShift', { phase: detected.label })}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void action(onBreak ? 'end_break' : 'start_break')}
                  className="h-7 px-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-white text-[10px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50"
                >
                  {onBreak ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {onBreak ? t('people:shift.button.endBreak') : t('people:shift.button.break')}
                </button>
                {!onBreak && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void action('clock_out')}
                    className="h-7 px-2.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 text-[10px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" /> {t('people:shift.button.endShift')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {showReminder && !onBreak && (
        <div className="bg-amber-500 text-amber-950">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <AlarmClock className="w-4 h-4" />
              <span>
                {t('people:shift.reminder.prompt', { label: detected.label, endTime: detected.endTime })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void startExtraHour()}
                className="h-8 px-3 rounded-lg bg-amber-950 text-white text-xs font-bold hover:bg-amber-900 transition-colors disabled:opacity-50"
              >
                {t('people:shift.button.continueOneHour')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void action('clock_out')}
                className="h-8 px-3 rounded-lg bg-white/80 text-amber-950 text-xs font-bold hover:bg-white transition-colors disabled:opacity-50"
              >
                {t('people:shift.button.endShiftNow')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
