import { ShiftSchedule } from '../types/stock';
import { i18next } from '../i18n/i18n';

export type ShiftPhase = 'AM' | 'Mid' | 'PM' | 'Night' | 'Custom';

export interface DetectedShift {
  phase: ShiftPhase;
  label: string;
  scheduleName?: string;
  color: string;
  startTime: string;
  endTime: string;
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function minutesOfDay(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function phaseFromMinutes(minutes: number): ShiftPhase {
  const hour = minutes / 60;
  if (hour >= 4 && hour < 11) return 'AM';
  if (hour >= 11 && hour < 15) return 'Mid';
  if (hour >= 15 && hour < 22) return 'PM';
  return 'Night';
}

function defaultWindow(phase: ShiftPhase): { start: string; end: string } {
  switch (phase) {
    case 'AM': return { start: '06:00', end: '14:00' };
    case 'Mid': return { start: '11:00', end: '19:00' };
    case 'PM': return { start: '15:00', end: '23:00' };
    default: return { start: '22:00', end: '06:00' };
  }
}

/**
 * The display name of a shift phase. The phase itself stays a stable token,
 * so only the label is translated.
 */
function phaseLabel(phase: ShiftPhase): string {
  const key = `enums:shiftPhase.${phase}`;
  const translated = i18next.t(key) as unknown as string;
  return translated && translated !== key ? translated : phase;
}

export function scheduleMatchesNow(schedule: ShiftSchedule, now: Date): boolean {
  if (!schedule.active) return false;
  if (schedule.days.length && !schedule.days.includes(WEEKDAY[now.getDay()])) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = minutesOfDay(schedule.startTime);
  const end = minutesOfDay(schedule.endTime);
  return end > start ? mins >= start && mins < end : mins >= start || mins < end;
}

/**
 * Automatically works out which shift the employee is on, using the
 * configured shift templates when possible, otherwise the clock time.
 */
export function detectShift(now: Date, schedules: ShiftSchedule[]): DetectedShift {
  const matched = schedules.find(schedule => scheduleMatchesNow(schedule, now));
  if (matched) {
    const phase = phaseFromMinutes(minutesOfDay(matched.startTime));
    return {
      phase,
      label: matched.name,
      scheduleName: matched.name,
      color: matched.color || '#f59e0b',
      startTime: matched.startTime,
      endTime: matched.endTime
    };
  }
  const phase = phaseFromMinutes(now.getHours() * 60 + now.getMinutes());
  const window = defaultWindow(phase);
  return {
    phase,
    label: phaseLabel(phase),
    color: '#f59e0b',
    startTime: window.start,
    endTime: window.end
  };
}

/**
 * Returns the shift's scheduled end time as a Date for "today" (or the next
 * occurrence when the shift crosses midnight). Returns null when unknown.
 */
export function shiftEndInstant(detected: DetectedShift, now: Date): Date | null {
  if (!detected.endTime) return null;
  const end = new Date(now);
  const [h, m] = detected.endTime.split(':').map(Number);
  end.setHours(h || 0, m || 0, 0, 0);
  const startMinutes = minutesOfDay(detected.startTime);
  const endMinutes = minutesOfDay(detected.endTime);
  if (endMinutes <= startMinutes && minutesOfDay(`${now.getHours()}:${now.getMinutes()}`) >= startMinutes) {
    end.setDate(end.getDate() + 1);
  }
  return end;
}
