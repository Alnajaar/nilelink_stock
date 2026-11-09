import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock3, LogIn, LogOut, Pause, Play, ChevronRight, AlarmClock } from 'lucide-react';
import { Employee, ShiftSchedule } from '../types/stock';
import { ApiService, WorkforceTimeEntry } from '../services/apiService';
import { NotificationService } from '../services/notificationService';
import { detectShift, shiftEndInstant } from '../services/shiftService';

interface ShiftControlProps {
  tenantId: string;
  user: Employee;
  cafeName?: string;
  schedules?: ShiftSchedule[];
  onOpenShift: () => void;
  onShowToast: (message: string, type?: 'ok' | 'err') => void;
}

export const ShiftControl: React.FC<ShiftControlProps> = ({
  tenantId,
  user,
  cafeName = 'your store',
  schedules = [],
  onOpenShift,
  onShowToast
}) => {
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
      `Shift ended — ${user.name}`,
      `Your ${detected.label} ended at ${detected.endTime}. Continue for an extra hour?`,
      { kind: 'shift-ended' }
    );
  }, [showReminder, entry, remindedEntryId, detected, user.name]);

  const action = async (next: 'clock_in' | 'clock_out' | 'start_break' | 'end_break') => {
    setBusy(true);
    try {
      let lat: number | undefined;
      let lng: number | undefined;
      if (next === 'clock_in' && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 10_000,
              maximumAge: 0
            })
          );
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
        } catch (geoErr: unknown) {
          const geoError = geoErr as GeolocationPositionError;
          if (geoError && geoError.code === 1) {
            onShowToast('Location access is required to start your shift. Please allow location permissions in your browser.', 'err');
            return;
          }
          // Timeout or position unavailable - let server decide if location is strictly required
        }
      }
      await ApiService.recordClockAction({ tenantId, action: next, lat, lng });
      await refresh();
      onShowToast(
        next === 'clock_in'
          ? `Shift started — ${detected.label}.`
          : next === 'clock_out'
            ? 'Shift ended and submitted for approval.'
            : next === 'start_break'
              ? 'Break started.'
              : 'Break ended.'
      );
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : 'Could not update your shift.';
      if (msg.includes('outside_geofence')) {
        onShowToast('You are outside the business location range. You must be on-site to start your shift.', 'err');
      } else if (msg.includes('location_required_for_clock_in')) {
        onShowToast('Your location is required to start your shift. Please turn on GPS/location services.', 'err');
      } else if (msg.includes('business_location_not_set')) {
        onShowToast('Business location is not configured by the store owner yet.', 'err');
      } else {
        onShowToast(msg, 'err');
      }
    } finally {
      setBusy(false);
    }
  };

  const notifyExtraHour = async () => {
    if (!entry) return;
    const title = `⏰ Extra hour started — ${user.name}`;
    const body = `${user.name} is continuing past their scheduled ${detected.label} end (${detected.endTime}) at ${cafeName}.`;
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
      onShowToast('Extra hour logged as overtime. Manager and owner have been notified.', 'ok');
    } catch (reason) {
      onShowToast(reason instanceof Error ? reason.message : 'Could not log overtime.', 'err');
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
    <div className="bg-slate-900 text-white">
      <div className="border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenShift}
            className="flex items-center gap-2 text-start group"
            title="Open My Shift"
          >
            <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${onShift ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700/60 text-slate-300'}`}>
              <Clock3 className="w-4 h-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-bold leading-tight">
                {onShift
                  ? onBreak
                    ? `On break · ${detected.label}`
                    : `On shift · ${detected.label}`
                  : `Off shift · ${detected.label}`}
              </span>
              <span className="block text-[11px] text-slate-400 leading-tight">
                {onShift
                  ? overtimeStatus === 'approved'
                    ? `Overtime approved · ${overtimeMinutes} min`
                    : overtimeStatus === 'requested'
                      ? `Overtime pending approval · ${overtimeMinutes} min`
                      : `Since ${new Date(entry!.clockIn).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : `Hi ${user.name.split(' ')[0]} — start your shift to track hours`}
              </span>
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-300 transition-colors rtl-flip" />
          </button>

          <div className="flex items-center gap-2">
            {!onShift ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void action('clock_in')}
                className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 shadow-sm"
              >
                <LogIn className="w-4 h-4" /> Start {detected.phase} Shift
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void action(onBreak ? 'end_break' : 'start_break')}
                  className="h-9 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {onBreak ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  {onBreak ? 'End Break' : 'Break'}
                </button>
                {!onBreak && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void action('clock_out')}
                    className="h-9 px-4 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <LogOut className="w-4 h-4" /> End Shift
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
                Your {detected.label} ended at {detected.endTime}. Want to work an extra hour?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void startExtraHour()}
                className="h-8 px-3 rounded-lg bg-amber-950 text-white text-xs font-bold hover:bg-amber-900 transition-colors disabled:opacity-50"
              >
                Continue 1 hour
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void action('clock_out')}
                className="h-8 px-3 rounded-lg bg-white/80 text-amber-950 text-xs font-bold hover:bg-white transition-colors disabled:opacity-50"
              >
                End shift now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
