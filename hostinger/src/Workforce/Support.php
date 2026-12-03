<?php
declare(strict_types=1);

namespace NileLink\Workforce;

use NileLink\Http\Request;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;

/** Shared validation, identity and formatting helpers for workforce handlers. */
final class Support
{
    public const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    public const CLOCK_SOURCES = ['web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch'];
    private const WEAK_PIN_PATTERNS = [
        '000000', '111111', '123456', '654321', '121212', '112233',
        '123123', '789012', '159753', '12345678', '87654321'
    ];

    public static function id(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        $hex = bin2hex($bytes);
        return sprintf(
            '%s-%s-%s-%s-%s',
            substr($hex, 0, 8),
            substr($hex, 8, 4),
            substr($hex, 12, 4),
            substr($hex, 16, 4),
            substr($hex, 20)
        );
    }

    public static function now(): string
    {
        return self::timestamp((int) round(microtime(true) * 1000));
    }

    public static function timestamp(int $milliseconds): string
    {
        $millis = $milliseconds % 1000;
        if ($millis < 0) {
            $millis += 1000;
        }
        return gmdate('Y-m-d\TH:i:s', intdiv($milliseconds, 1000)) . sprintf('.%03dZ', $millis);
    }

    public static function parseInstant(mixed $value): ?int
    {
        if (!is_string($value) || trim($value) === '') {
            return null;
        }
        try {
            $date = new \DateTimeImmutable(trim($value), new \DateTimeZone('UTC'));
        } catch (\Throwable) {
            return null;
        }
        return (int) $date->format('U') * 1000 + (int) $date->format('v');
    }

    public static function isDate(mixed $value): bool
    {
        if (!is_string($value) || preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) !== 1) {
            return false;
        }
        $parsed = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC'));
        return $parsed !== false && $parsed->format('Y-m-d') === $value;
    }

    public static function daysBetween(string $from, string $to): int
    {
        $start = new \DateTimeImmutable($from . 'T00:00:00Z');
        $end = new \DateTimeImmutable($to . 'T00:00:00Z');
        return intdiv($end->getTimestamp() - $start->getTimestamp(), 86_400);
    }

    public static function shiftDate(string $value, int $days): string
    {
        $date = new \DateTimeImmutable($value . 'T00:00:00Z');
        return $date->modify(($days >= 0 ? '+' : '') . $days . ' days')->format('Y-m-d');
    }

    public static function bounded(mixed $value, string $field, int $min, int $max): string
    {
        if (!is_string($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        $trimmed = trim($value);
        if (mb_strlen($trimmed) < $min || mb_strlen($trimmed) > $max) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $trimmed;
    }

    public static function optionalId(mixed $value): ?string
    {
        if ($value === null || $value === '' || $value === false) {
            return null;
        }
        if (!is_string($value) || strlen($value) > 64 || preg_match('/^[a-zA-Z0-9_-]+$/', $value) !== 1) {
            throw new HttpError(400, 'invalid_field', ['field' => 'branchId']);
        }
        return $value;
    }

    public static function positiveIntegerOrZero(mixed $value, string $field): int
    {
        if (is_string($value) && preg_match('/^-?\d+$/', $value) === 1) {
            $value = (int) $value;
        }
        if (!is_int($value) || $value < 0 || $value > 1_000_000_000) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $value;
    }

    public static function boolValue(mixed $value): bool
    {
        return $value === true || $value === 1 || $value === '1' || $value === 'true';
    }

    public static function email(mixed $value): string
    {
        if (!is_string($value)) {
            throw new HttpError(400, 'invalid_email');
        }
        $email = strtolower(trim($value));
        if ($email === '' || strlen($email) > 254 || preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]+$/', $email) !== 1) {
            throw new HttpError(400, 'invalid_email');
        }
        return $email;
    }

    /** @return array<string, mixed> */
    public static function safeJson(mixed $raw): array
    {
        if (!is_string($raw) || $raw === '') {
            return [];
        }
        try {
            $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }

    public static function encodeJson(mixed $value): string
    {
        try {
            return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        } catch (\Throwable) {
            return '{}';
        }
    }

    /** CSV quoting with spreadsheet formula injection neutralised, as in [[route]].ts. */
    public static function csvCell(mixed $value): string
    {
        $text = $value === null ? '' : (string) $value;
        if (is_string($value)) {
            $index = 0;
            $length = strlen($value);
            while ($index < $length) {
                $code = ord($value[$index]);
                if (substr($value, $index, 3) === "\xEF\xBB\xBF") {
                    $index += 3;
                    continue;
                }
                if ($code <= 32) {
                    $index += 1;
                    continue;
                }
                if (str_contains('=+-@', $value[$index])) {
                    $text = "'" . $text;
                }
                break;
            }
        }
        return '"' . str_replace('"', '""', $text) . '"';
    }

    public static function isOwnerLevel(?string $role): bool
    {
        return $role === 'platform_admin' || $role === 'owner' || $role === 'admin';
    }

    public static function canViewPay(?string $role): bool
    {
        return self::isOwnerLevel($role);
    }

    public static function canViewVerification(?string $role): bool
    {
        return Permissions::can($role, 'team.verify');
    }

    public static function requireTenant(
        Request $request,
        array $user,
        bool $fromBody,
        string $deniedCode = 'tenant_access_denied'
    ): string {
        $raw = $fromBody
            ? ($request->jsonBody()['tenantId'] ?? null)
            : ($request->query['tenantId'] ?? ($user['tenantId'] ?? null));
        if (!is_string($raw) || $raw === '') {
            throw new HttpError(400, 'tenant_id_required');
        }
        self::assertTenantScope($user, $raw, $deniedCode);
        return $raw;
    }

    public static function requireEmployee(array $user, string $tenantId): string
    {
        $employeeId = $user['employeeId'] ?? null;
        if (($user['role'] ?? null) === 'platform_admin' || !is_string($employeeId) || $employeeId === ''
            || ($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'employee_account_required');
        }
        return $employeeId;
    }

    public static function actorId(array $user, string $tenantId): string
    {
        return self::requireEmployee($user, $tenantId);
    }

    public static function assertBranchAllowed(array $user, ?string $actorBranch, ?string $targetBranch): void
    {
        if (self::isOwnerLevel((string) ($user['role'] ?? ''))) {
            return;
        }
        if ($actorBranch !== $targetBranch) {
            throw new HttpError(403, 'workforce_hours_forbidden');
        }
    }

    public static function hours(?string $clockIn, ?string $clockOut, int $breakMinutes): ?float
    {
        $start = self::parseInstant($clockIn);
        $end = $clockOut === null ? null : self::parseInstant($clockOut);
        if ($start === null || $end === null) {
            return null;
        }
        $duration = max(0, $end - $start - $breakMinutes * 60_000);
        return round($duration / 3_600_000, 2);
    }

    public static function parseClockSource(mixed $value): string
    {
        return is_string($value) && in_array($value, self::CLOCK_SOURCES, true) ? $value : 'web';
    }

    /** Port of shared/pinPolicy.ts checkPin(); login still accepts legacy weak PINs. */
    public static function checkPinProblem(mixed $pin): ?string
    {
        if (!is_string($pin) || preg_match('/^\d{6,8}$/', $pin) !== 1) {
            return 'pin_format';
        }
        if (in_array($pin, self::WEAK_PIN_PATTERNS, true)) {
            return 'pin_common';
        }
        if (count(array_unique(str_split($pin))) === 1) {
            return 'pin_repeated';
        }
        if (strlen($pin) >= 3) {
            $step = (int) $pin[1] - (int) $pin[0];
            if (abs($step) === 1 || abs($step) === 2) {
                $arithmetic = true;
                for ($index = 1; $index < strlen($pin) - 1; $index += 1) {
                    if ((int) $pin[$index + 1] - (int) $pin[$index] !== $step) {
                        $arithmetic = false;
                        break;
                    }
                }
                if ($arithmetic) {
                    return 'pin_sequential';
                }
            }
        }
        $length = strlen($pin);
        for ($size = 1; $size <= intdiv($length, 2); $size += 1) {
            $block = substr($pin, 0, $size);
            if (substr(str_repeat($block, (int) ceil($length / $size)), 0, $length) === $pin) {
                return 'pin_repeated';
            }
        }
        return null;
    }

    public static function checkPin(mixed $pin): bool
    {
        return self::checkPinProblem($pin) === null;
    }

    public static function assertPin(mixed $pin): string
    {
        $problem = self::checkPinProblem($pin);
        if ($problem !== null) {
            $code = [
                'pin_repeated' => 'pin_too_repetitive',
                'pin_sequential' => 'pin_sequential',
                'pin_common' => 'pin_too_common'
            ][$problem] ?? 'invalid_pin_format';
            throw new HttpError(400, $code);
        }
        return (string) $pin;
    }

    /** @param array<string, mixed> $user */
    public static function assertTenantScope(
        array $user,
        string $tenantId,
        string $deniedCode = 'tenant_access_denied'
    ): void {
        if (($user['role'] ?? null) === 'platform_admin') {
            return;
        }
        if ((string) ($user['tenantId'] ?? '') !== $tenantId) {
            throw new HttpError(403, $deniedCode);
        }
    }
}
