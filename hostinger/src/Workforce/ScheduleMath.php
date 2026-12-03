<?php
declare(strict_types=1);

namespace NileLink\Workforce;

/** Port of functions/api/_lib/workforceHours.ts (tenant-local schedule markers). */
final class ScheduleMath
{
    public static function safeZone(?string $timeZone): \DateTimeZone
    {
        $zone = ($timeZone === null || $timeZone === '') ? 'UTC' : $timeZone;
        try {
            return new \DateTimeZone($zone);
        } catch (\Throwable) {
            return new \DateTimeZone('UTC');
        }
    }

    public static function calendarDate(string $instant, ?string $timeZone): string
    {
        $ms = Support::parseInstant($instant);
        $date = $ms === null
            ? new \DateTimeImmutable('now', new \DateTimeZone('UTC'))
            : (new \DateTimeImmutable('@' . intdiv($ms, 1000)))->setTimezone(self::safeZone($timeZone));
        return $date->format('Y-m-d');
    }

    /** @return array{year: int, month: int, day: int, hour: int, minute: int, second: int} */
    private static function zonedParts(int $seconds, \DateTimeZone $zone): array
    {
        $parts = (new \DateTimeImmutable('@' . $seconds))->setTimezone($zone);
        return [
            'year' => (int) $parts->format('Y'),
            'month' => (int) $parts->format('m'),
            'day' => (int) $parts->format('d'),
            'hour' => (int) $parts->format('H'),
            'minute' => (int) $parts->format('i'),
            'second' => (int) $parts->format('s')
        ];
    }

    private static function zonedOffsetSeconds(int $milliseconds, \DateTimeZone $zone): int
    {
        $seconds = intdiv($milliseconds, 1000);
        $parts = self::zonedParts($seconds, $zone);
        $asUtc = (new \DateTimeImmutable(
            sprintf('%04d-%02d-%02dT%02d:%02d:%02dZ', $parts['year'], $parts['month'], $parts['day'],
                $parts['hour'], $parts['minute'], $parts['second']),
            new \DateTimeZone('UTC')
        ))->getTimestamp();
        return $asUtc - $seconds;
    }

    private static function zonedDayStartMs(string $date, \DateTimeZone $zone): int
    {
        $utcMidnight = (new \DateTimeImmutable($date . 'T00:00:00Z'))->getTimestamp() * 1000;
        $candidate = $utcMidnight;
        for ($pass = 0; $pass < 4; $pass += 1) {
            $candidate = $utcMidnight - self::zonedOffsetSeconds($candidate, $zone) * 1000;
        }
        return $candidate;
    }

    public static function minutesOfDay(string $time): ?int
    {
        if (preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time, $matches) !== 1) {
            return null;
        }
        return ((int) $matches[1]) * 60 + (int) substr($time, 3, 2);
    }

    public static function weekdayOf(string $date): string
    {
        $day = (new \DateTimeImmutable($date . 'T00:00:00Z'))->format('D');
        return in_array($day, Support::WEEKDAYS, true) ? $day : 'Sun';
    }

    /** @param list<string> $days */
    private static function scheduleDays(array $row): array
    {
        $decoded = Support::safeJson($row['daysJson'] ?? $row['days_json'] ?? null);
        return array_values(array_filter($decoded, static fn(mixed $day): bool => is_string($day)));
    }

    private static function specificity(array $schedule): int
    {
        return (!empty($schedule['employeeId']) ? 4 : 0)
            + (!empty($schedule['branchId']) ? 2 : 0)
            + (!empty($schedule['effectiveDate']) ? 1 : 0);
    }

    /**
     * @param list<array<string, mixed>> $schedules
     * @return array<string, mixed>|null
     */
    public static function resolveSchedule(array $schedules, string $employeeId, ?string $branchId, string $date): ?array
    {
        $day = self::weekdayOf($date);
        $candidates = [];
        foreach ($schedules as $schedule) {
            if ((int) ($schedule['active'] ?? 0) !== 1) {
                continue;
            }
            if (!empty($schedule['employeeId']) && $schedule['employeeId'] !== $employeeId) {
                continue;
            }
            if (!empty($schedule['branchId']) && $schedule['branchId'] !== $branchId) {
                continue;
            }
            if (!empty($schedule['effectiveDate'])) {
                if ($schedule['effectiveDate'] !== $date) {
                    continue;
                }
            } else {
                $days = self::scheduleDays($schedule);
                if ($days !== [] && !in_array($day, $days, true)) {
                    continue;
                }
            }
            if (self::minutesOfDay((string) ($schedule['startTime'] ?? '')) === null
                || self::minutesOfDay((string) ($schedule['endTime'] ?? '')) === null) {
                continue;
            }
            $candidates[] = $schedule;
        }

        usort($candidates, static function (array $a, array $b): int {
            $difference = self::specificity($b) - self::specificity($a);
            return $difference !== 0 ? $difference : strcmp((string) $a['id'], (string) $b['id']);
        });
        return $candidates[0] ?? null;
    }

    private static function zonedInstant(string $date, string $time, ?string $timeZone): string
    {
        $minutes = self::minutesOfDay($time);
        if ($minutes === null) {
            throw new \RuntimeException('invalid_schedule_time');
        }
        $ms = self::zonedDayStartMs($date, self::safeZone($timeZone)) + $minutes * 60_000;
        return Support::timestamp($ms);
    }

    /**
     * @param array<string, mixed>|null $schedule
     * @return array{scheduleId: string|null, scheduledStart: string|null, scheduledEnd: string|null, lateMinutes: int, earlyMinutes: int}
     */
    public static function computeScheduleMarkers(
        ?array $schedule,
        string $clockIn,
        ?string $clockOut,
        string $date,
        ?string $timeZone
    ): array {
        $empty = [
            'scheduleId' => null,
            'scheduledStart' => null,
            'scheduledEnd' => null,
            'lateMinutes' => 0,
            'earlyMinutes' => 0
        ];
        if ($schedule === null) {
            return $empty;
        }
        $start = self::zonedInstant($date, (string) $schedule['startTime'], $timeZone);
        $end = self::zonedInstant($date, (string) $schedule['endTime'], $timeZone);
        if ((Support::parseInstant($end) ?? 0) <= (Support::parseInstant($start) ?? 0)) {
            $end = Support::timestamp((Support::parseInstant($end) ?? 0) + 86_400_000);
        }
        $clockInMs = Support::parseInstant($clockIn) ?? 0;
        $clockOutMs = $clockOut === null ? null : Support::parseInstant($clockOut);
        return [
            'scheduleId' => (string) $schedule['id'],
            'scheduledStart' => $start,
            'scheduledEnd' => $end,
            'lateMinutes' => max(0, intdiv($clockInMs - (Support::parseInstant($start) ?? 0), 60_000)),
            'earlyMinutes' => $clockOutMs === null
                ? 0
                : max(0, intdiv((Support::parseInstant($end) ?? 0) - $clockOutMs, 60_000))
        ];
    }
}
