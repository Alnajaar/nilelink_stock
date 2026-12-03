<?php
declare(strict_types=1);

namespace NileLink\Pos;

use DateTimeImmutable;
use DateTimeZone;
use NileLink\Security\Hmac;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;
use NileLink\Security\Pin;
use Throwable;

/** Validation, integer money math, token, and permission helpers shared by the POS API. */
final class Support
{
    public const SESSION_TTL_SECONDS = 1800;
    public const OVERRIDE_TTL_SECONDS = 300;

    /** @var list<string> */
    public const OVERRIDE_PERMISSIONS = [
        'pos.refund',
        'pos.price.override',
        'pos.discount',
        'pos.cash.manage',
        'pos.register.manage'
    ];

    public static function error(int $status, string $code, string $message = ''): HttpError
    {
        return new HttpError($status, $code, $message === '' ? [] : ['message' => $message]);
    }

    public static function text(mixed $value, int $min, int $max, string $code): string
    {
        if (!is_string($value)) {
            throw self::error(400, $code);
        }
        $value = trim($value);
        $length = strlen($value);
        if ($length < $min || $length > $max) {
            throw self::error(400, $code);
        }
        return $value;
    }

    public static function nonNegativeInt(mixed $value, string $code): int
    {
        if (!is_int($value) || $value < 0) {
            throw self::error(400, $code);
        }
        return $value;
    }

    public static function positiveInt(mixed $value, string $code, int $maximum = PHP_INT_MAX): int
    {
        if (!is_int($value) || $value <= 0 || $value > $maximum) {
            throw self::error(400, $code);
        }
        return $value;
    }

    public static function bool(mixed $value, string $code, bool $default = false): bool
    {
        if ($value === null) {
            return $default;
        }
        if (!is_bool($value)) {
            throw self::error(400, $code);
        }
        return $value;
    }

    /** @param array<string, mixed> $user */
    public static function can(array $user, string $permission): bool
    {
        return Permissions::can(isset($user['role']) ? (string) $user['role'] : null, $permission);
    }

    /** @param array<string, mixed> $user */
    public static function assertPermission(array $user, string $permission, string $code = 'pos_action_not_allowed'): void
    {
        if (!self::can($user, $permission)) {
            throw self::error(403, $code);
        }
    }

    public static function isManager(array $user): bool
    {
        return in_array((string) ($user['role'] ?? ''), ['owner', 'admin', 'manager', 'platform_admin'], true);
    }

    public static function isTillRole(array $user): bool
    {
        return in_array((string) ($user['role'] ?? ''), ['cashier', 'staff'], true);
    }

    public static function isHistoryManager(array $user): bool
    {
        return in_array((string) ($user['role'] ?? ''), ['owner', 'admin', 'manager', 'platform_admin'], true);
    }

    public static function isBranchScoped(array $user): bool
    {
        return in_array((string) ($user['role'] ?? ''), ['cashier', 'staff', 'teamlead'], true);
    }

    /** @return array<string, mixed> */
    public static function productData(array $product): array
    {
        $data = $product['data'] ?? ($product['dataJson'] ?? []);
        if (is_string($data)) {
            $decoded = json_decode($data, true);
            $data = is_array($decoded) ? $decoded : [];
        }
        return is_array($data) ? $data : [];
    }

    /** @return array{subtotalMinor:int,taxMinor:int,totalMinor:int} */
    public static function lineTotals(int $unitPriceMinor, int $quantityMilli, int $taxRateBps, bool $taxInclusive): array
    {
        if ($unitPriceMinor < 0 || $quantityMilli < 0 || $taxRateBps < 0 || $taxRateBps > 10_000) {
            throw self::error(400, 'pos_total_out_of_range');
        }
        $amount = self::mulDiv($unitPriceMinor, $quantityMilli, 1000);
        $tax = $taxInclusive
            ? self::mulDiv($amount, $taxRateBps, 10_000 + $taxRateBps)
            : self::mulDiv($amount, $taxRateBps, 10_000);
        return [
            'subtotalMinor' => $taxInclusive ? $amount - $tax : $amount,
            'taxMinor' => $tax,
            'totalMinor' => $taxInclusive ? $amount : $amount + $tax
        ];
    }

    /** @param list<array<string,mixed>> $lines */
    public static function priceSale(array $lines, ?array $discount, bool $taxOnDiscountedBase): array
    {
        $priced = [];
        $subtotalBefore = 0;
        $taxBefore = 0;
        $grossBefore = 0;
        foreach ($lines as $line) {
            $subtotalBefore += (int) $line['subtotalMinor'];
            $taxBefore += (int) $line['taxMinor'];
            $grossBefore += (int) $line['totalMinor'];
            $priced[] = [
                'subtotalMinor' => (int) $line['subtotalMinor'],
                'taxMinor' => (int) $line['taxMinor'],
                'totalMinor' => (int) $line['totalMinor'],
                'taxRateBps' => (int) $line['taxRateBps'],
                'discountMinor' => 0
            ];
        }
        self::assertSafe($subtotalBefore);
        self::assertSafe($taxBefore);
        self::assertSafe($grossBefore);
        if ($discount === null) {
            return [
                'subtotalMinor' => $subtotalBefore,
                'taxMinor' => $taxBefore,
                'discountMinor' => 0,
                'totalMinor' => $grossBefore,
                'lines' => $priced
            ];
        }

        if (!$taxOnDiscountedBase) {
            $applied = self::applyDiscount($grossBefore, $discount);
            return [
                'subtotalMinor' => $subtotalBefore,
                'taxMinor' => $taxBefore,
                'discountMinor' => $applied,
                'totalMinor' => $grossBefore - $applied,
                'lines' => $priced
            ];
        }

        $target = isset($discount['amountMinor'])
            ? min($subtotalBefore, (int) $discount['amountMinor'])
            : self::mulDiv($subtotalBefore, (int) $discount['rateBps'], 10_000);
        $weights = array_map(static fn(array $line): int => $line['subtotalMinor'], $priced);
        $allocations = self::allocate($target, $weights);
        foreach ($priced as $index => &$line) {
            $netBefore = $line['subtotalMinor'];
            $netAfter = $netBefore - $allocations[$index];
            $line['subtotalMinor'] = $netAfter;
            $line['discountMinor'] = $allocations[$index];
            $line['taxMinor'] = $netBefore === 0
                ? 0
                : self::mulDiv($netAfter, $line['taxRateBps'], 10_000);
            $line['totalMinor'] = $netAfter + $line['taxMinor'];
        }
        unset($line);

        $subtotalMinor = 0;
        $taxMinor = 0;
        foreach ($priced as $line) {
            $subtotalMinor += $line['subtotalMinor'];
            $taxMinor += $line['taxMinor'];
        }
        self::assertSafe($subtotalMinor);
        self::assertSafe($taxMinor);
        return [
            'subtotalMinor' => $subtotalMinor,
            'taxMinor' => $taxMinor,
            'discountMinor' => $target,
            'totalMinor' => $subtotalMinor + $taxMinor,
            'lines' => $priced
        ];
    }

    /** @param array{rateBps?:int,amountMinor?:int} $discount */
    private static function applyDiscount(int $total, array $discount): int
    {
        if (isset($discount['amountMinor'])) {
            return min($total, (int) $discount['amountMinor']);
        }
        return self::mulDiv($total, (int) ($discount['rateBps'] ?? 0), 10_000);
    }

    /** @param list<int> $weights @return list<int> */
    private static function allocate(int $total, array $weights): array
    {
        if ($weights === []) {
            return [];
        }
        $weightTotal = array_sum($weights);
        self::assertSafe($weightTotal);
        if ($weightTotal === 0) {
            $parts = array_fill(0, count($weights), 0);
            $parts[0] = $total;
            return $parts;
        }
        $parts = [];
        foreach ($weights as $weight) {
            $parts[] = intdiv(self::checkedMul($weight, $total), $weightTotal);
        }
        $allocated = array_sum($parts);
        $remainder = $total - $allocated;
        if ($remainder > 0) {
            $largest = 0;
            foreach ($weights as $index => $weight) {
                if ($weight > $weights[$largest]) {
                    $largest = $index;
                }
            }
            $parts[$largest] += $remainder;
        }
        return $parts;
    }

    /** @return array{amountMinor:int,taxMinor:int} */
    public static function refundBreakdown(
        int $lineTotalMinor,
        int $lineTaxMinor,
        int $originalQuantityMilli,
        int $previouslyRefundedMilli,
        int $quantityMilli
    ): array {
        $cumulative = $previouslyRefundedMilli + $quantityMilli;
        if (
            $lineTotalMinor < 0 || $lineTaxMinor < 0 || $originalQuantityMilli < 1 ||
            $previouslyRefundedMilli < 0 || $quantityMilli < 1 || $cumulative > $originalQuantityMilli
        ) {
            throw self::error(409, 'pos_refund_quantity_exceeded');
        }
        $totalBefore = self::mulDiv($lineTotalMinor, $previouslyRefundedMilli, $originalQuantityMilli);
        $totalAfter = self::mulDiv($lineTotalMinor, $cumulative, $originalQuantityMilli);
        $taxBefore = self::mulDiv($lineTaxMinor, $previouslyRefundedMilli, $originalQuantityMilli);
        $taxAfter = self::mulDiv($lineTaxMinor, $cumulative, $originalQuantityMilli);
        return ['amountMinor' => $totalAfter - $totalBefore, 'taxMinor' => $taxAfter - $taxBefore];
    }

    public static function mulDiv(int $left, int $right, int $denominator): int
    {
        if ($denominator <= 0) {
            throw self::error(400, 'pos_total_out_of_range');
        }
        $product = self::checkedMul($left, $right);
        $quotient = intdiv($product, $denominator);
        $remainder = $product % $denominator;
        return ($remainder * 2 >= $denominator) ? $quotient + 1 : $quotient;
    }

    private static function checkedMul(int $left, int $right): int
    {
        if ($left === 0 || $right === 0) {
            return 0;
        }
        if ($left < 0 || $right < 0 || $left > intdiv(PHP_INT_MAX, $right)) {
            throw self::error(400, 'pos_total_out_of_range');
        }
        return $left * $right;
    }

    public static function assertSafe(int $value, string $code = 'pos_total_out_of_range'): void
    {
        if ($value < 0 || $value > PHP_INT_MAX) {
            throw self::error(400, $code);
        }
    }

    public static function discountExceedsLimit(int $discountMinor, int $grossMinor, int $maxBps): bool
    {
        if ($maxBps >= 10_000 || $grossMinor === 0) {
            return false;
        }
        $allowed = intdiv(self::checkedMul($grossMinor, $maxBps) + 9_999, 10_000);
        return $discountMinor > $allowed;
    }

    /** @param array<string,mixed>|null $settings @return array<string,mixed> */
    public static function settingsView(?array $settings): array
    {
        $settings ??= [];
        return [
            'maxDiscountBps' => (int) ($settings['maxDiscountBps'] ?? 1000),
            'refundManagerLimitMinor' => (int) ($settings['refundManagerLimitMinor'] ?? 0),
            'taxOnDiscountedBase' => (bool) ($settings['taxOnDiscountedBase'] ?? true),
            'allowNegativeStock' => (bool) ($settings['allowNegativeStock'] ?? false),
            'receiptPaper' => (string) ($settings['receiptPaper'] ?? '80mm'),
            'receiptFooter' => (string) ($settings['receiptFooter'] ?? ''),
            'taxNumber' => (string) ($settings['taxNumber'] ?? '')
        ];
    }

    /** @return array<string,mixed> */
    public static function defaultSettings(): array
    {
        return [
            'requireActiveShift' => false,
            'allowNegativeStock' => false,
            'refundManagerLimitMinor' => 0,
            'maxDiscountBps' => 1000,
            'taxOnDiscountedBase' => true,
            'receiptPaper' => '80mm',
            'receiptFooter' => '',
            'taxNumber' => '',
            'lastChange' => null
        ];
    }

    public static function sessionSecret(): string
    {
        try {
            return Hmac::secret('POS_SESSION_SECRET');
        } catch (Throwable) {
            throw self::error(503, 'pos_sessions_not_configured');
        }
    }

    public static function pinPepper(): string
    {
        try {
            return Pin::pepper();
        } catch (Throwable) {
            throw self::error(503, 'employee_pin_not_configured');
        }
    }

    /** @param array<string,mixed> $claims */
    public static function sign(array $claims): string
    {
        $payload = self::base64UrlEncode((string) json_encode($claims, JSON_THROW_ON_ERROR));
        return $payload . '.' . Hmac::sha256(self::sessionSecret(), $payload);
    }

    /** @return array<string,mixed> */
    public static function readSigned(string $token, string $signatureError, string $decodeError): array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            throw self::error(403, $signatureError);
        }
        if (!Hmac::equals($parts[1], Hmac::sha256(self::sessionSecret(), $parts[0]))) {
            throw self::error(403, $signatureError);
        }
        $claims = json_decode(self::base64UrlDecode($parts[0]), true);
        if (!is_array($claims)) {
            throw self::error(403, $decodeError);
        }
        return $claims;
    }

    /** @return array{sub:string,tenantId:string,branchId:string,exp:int} */
    public static function readSession(string $token): array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            throw self::error(401, 'pos_session_invalid');
        }
        if (!Hmac::equals($parts[1], Hmac::sha256(self::sessionSecret(), $parts[0]))) {
            throw self::error(401, 'pos_session_invalid');
        }
        $claims = json_decode(self::base64UrlDecode($parts[0]), true);
        if (!is_array($claims)) {
            throw self::error(401, 'pos_session_invalid');
        }
        if (
            !is_string($claims['sub'] ?? null) || $claims['sub'] === '' ||
            !is_string($claims['tenantId'] ?? null) || $claims['tenantId'] === '' ||
            !is_string($claims['branchId'] ?? null) || $claims['branchId'] === '' ||
            !is_int($claims['exp'] ?? null) || $claims['exp'] <= time()
        ) {
            throw self::error(401, 'pos_session_expired');
        }
        return [
            'sub' => $claims['sub'],
            'tenantId' => $claims['tenantId'],
            'branchId' => $claims['branchId'],
            'exp' => $claims['exp']
        ];
    }

    public static function base64UrlEncode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }

    public static function base64UrlDecode(string $value): string
    {
        if ($value === '' || preg_match('/^[A-Za-z0-9_-]+$/', $value) !== 1) {
            return '';
        }
        $remainder = strlen($value) % 4;
        if ($remainder === 1) {
            return '';
        }
        if ($remainder > 0) {
            $value .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($value, '-_', '+/'), true);
        return $decoded === false ? '' : $decoded;
    }

    public static function now(): string
    {
        return gmdate('Y-m-d\TH:i:s.v\Z');
    }

    public static function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4)
            . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
    }

    public static function jsonEncode(mixed $value): string
    {
        try {
            return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        } catch (Throwable) {
            return '{}';
        }
    }

    /** @return array<string,mixed>|null */
    public static function jsonArray(mixed $value): ?array
    {
        if (is_array($value)) {
            return $value;
        }
        if (!is_string($value) || $value === '') {
            return null;
        }
        $decoded = json_decode($value, true);
        return is_array($decoded) ? $decoded : null;
    }

    public static function safeImageUrl(mixed $value): ?string
    {
        if (!is_string($value) || $value === '' || strlen($value) > 400_000) {
            return null;
        }
        if (str_starts_with($value, '/') && !str_starts_with($value, '//')) {
            return $value;
        }
        if (preg_match('/^https:\/\//i', $value) === 1) {
            return $value;
        }
        if (preg_match('/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+\/]+={0,2}$/', $value) === 1) {
            return $value;
        }
        return null;
    }

    public static function dateInRange(string $value, string $from, string $to): bool
    {
        return substr($value, 0, 10) >= $from && substr($value, 0, 10) <= $to;
    }

    public static function ip(): string
    {
        foreach (['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip'] as $header) {
            $value = $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', $header))] ?? null;
            if (is_string($value) && $value !== '') {
                return trim(explode(',', $value)[0]);
            }
        }
        return 'unknown';
    }

    public static function timeZone(string $value): DateTimeZone
    {
        try {
            return new DateTimeZone($value !== '' ? $value : 'UTC');
        } catch (Throwable) {
            return new DateTimeZone('UTC');
        }
    }

    public static function zonedDay(string $timestamp, string $timeZone): string
    {
        return (new DateTimeImmutable($timestamp))->setTimezone(self::timeZone($timeZone))->format('Y-m-d');
    }

    public static function zonedHour(string $timestamp, string $timeZone): int
    {
        return (int) (new DateTimeImmutable($timestamp))->setTimezone(self::timeZone($timeZone))->format('H');
    }

    /** @return array{start:string,end:string} */
    public static function dayRange(string $day, string $timeZone): array
    {
        $zone = self::timeZone($timeZone);
        $start = (new DateTimeImmutable($day . ' 00:00:00', $zone))->setTimezone(new DateTimeZone('UTC'));
        $end = (new DateTimeImmutable($day . ' 00:00:00', $zone))->modify('+1 day')->setTimezone(new DateTimeZone('UTC'));
        return [
            'start' => $start->format('Y-m-d\TH:i:s\Z'),
            'end' => $end->format('Y-m-d\TH:i:s\Z')
        ];
    }

    public static function shiftDate(string $day, int $days): string
    {
        return (new DateTimeImmutable($day . ' 00:00:00', new DateTimeZone('UTC')))
            ->modify(($days >= 0 ? '+' : '') . $days . ' days')->format('Y-m-d');
    }

    public static function validDate(string $value): bool
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) !== 1) {
            return false;
        }
        return (new DateTimeImmutable($value, new DateTimeZone('UTC')))->format('Y-m-d') === $value;
    }
}
