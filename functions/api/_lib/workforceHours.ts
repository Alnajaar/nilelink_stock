/**
 * Supermarket working-hours helpers.
 *
 * All instants returned here are ISO UTC strings. Tenant-local calendar dates
 * and times are resolved with the tenant IANA timezone, falling back to UTC.
 */

export const CLOCK_SOURCES = ['web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch'] as const;
export type ClockSource = typeof CLOCK_SOURCES[number];

export interface ScheduleRow {
  id: string;
  tenant_id: string;
  branch_id: string | null;
  employee_id: string | null;
  name: string;
  days_json: string;
  start_time: string;
  end_time: string;
  active: number;
  effective_date: string | null;
}

export interface ScheduleMarkers {
  scheduleId: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  lateMinutes: number;
  earlyMinutes: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function safeZone(timeZone: string | null | undefined): string {
  const zone = timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format();
    return zone;
  } catch {
    return 'UTC';
  }
}

function zonedOffsetSeconds(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(instantMs));
  const part = (type: string) => Number(parts.find(entry => entry.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    part('year'), part('month') - 1, part('day'),
    part('hour'), part('minute'), part('second')
  );
  return Math.round((asUtc - instantMs) / 1000);
}

function zonedDayStartMs(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00.000Z`);
  let candidate = utcMidnight;
  for (let pass = 0; pass < 4; pass += 1) {
    candidate = utcMidnight - zonedOffsetSeconds(candidate, timeZone) * 1000;
  }
  return candidate;
}

export function tenantCalendarDate(value: Date, timeZone: string | null | undefined): string {
  const zone = safeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(value);
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function minutesOfDay(value: string): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function weekdayOf(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00.000Z`).getUTCDay()];
}

function scheduleDays(schedule: ScheduleRow): string[] {
  try {
    const parsed: unknown = JSON.parse(schedule.days_json || '[]');
    return Array.isArray(parsed) ? parsed.filter((day): day is string => typeof day === 'string') : [];
  } catch {
    return [];
  }
}

function specificity(schedule: ScheduleRow): number {
  return (schedule.employee_id ? 4 : 0) + (schedule.branch_id ? 2 : 0) + (schedule.effective_date ? 1 : 0);
}

/** Resolve the most specific active schedule for an employee on a calendar date. */
export function resolveSchedule(
  schedules: ScheduleRow[],
  employeeId: string,
  branchId: string | null,
  date: string
): ScheduleRow | null {
  const day = weekdayOf(date);
  const candidates = schedules.filter(schedule => {
    if (Number(schedule.active) !== 1) return false;
    if (schedule.employee_id && schedule.employee_id !== employeeId) return false;
    if (schedule.branch_id && schedule.branch_id !== branchId) return false;
    if (schedule.effective_date) return schedule.effective_date === date;
    const days = scheduleDays(schedule);
    return days.length === 0 || days.includes(day);
  });
  candidates.sort((a, b) => {
    const difference = specificity(b) - specificity(a);
    return difference !== 0 ? difference : a.id.localeCompare(b.id);
  });
  const chosen = candidates[0];
  if (!chosen || minutesOfDay(chosen.start_time) === null || minutesOfDay(chosen.end_time) === null) return null;
  return chosen;
}

export function zonedInstant(date: string, time: string, timeZone?: string | null): string {
  const zone = safeZone(timeZone);
  const minutes = minutesOfDay(time);
  if (minutes === null) throw new Error('invalid_schedule_time');
  return new Date(zonedDayStartMs(date, zone) + minutes * 60_000).toISOString();
}

export function computeScheduleMarkers(
  schedule: ScheduleRow | null,
  clockIn: string,
  clockOut: string | null,
  date: string,
  timeZone?: string | null
): ScheduleMarkers {
  if (!schedule) {
    return { scheduleId: null, scheduledStart: null, scheduledEnd: null, lateMinutes: 0, earlyMinutes: 0 };
  }
  const scheduledStart = zonedInstant(date, schedule.start_time, timeZone);
  let scheduledEnd = zonedInstant(date, schedule.end_time, timeZone);
  if (Date.parse(scheduledEnd) <= Date.parse(scheduledStart)) {
    scheduledEnd = new Date(Date.parse(scheduledEnd) + 86_400_000).toISOString();
  }
  const lateMinutes = Math.max(0, Math.floor((Date.parse(clockIn) - Date.parse(scheduledStart)) / 60_000));
  const earlyMinutes = clockOut
    ? Math.max(0, Math.floor((Date.parse(scheduledEnd) - Date.parse(clockOut)) / 60_000))
    : 0;
  return {
    scheduleId: schedule.id,
    scheduledStart,
    scheduledEnd,
    lateMinutes,
    earlyMinutes
  };
}

export function parseClockSource(value: unknown): ClockSource {
  if (typeof value !== 'string' || !CLOCK_SOURCES.includes(value as ClockSource)) return 'web';
  return value as ClockSource;
}
