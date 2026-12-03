<?php
declare(strict_types=1);

namespace NileLink\Inventory;

use NileLink\Security\HttpError;
use Normalizer;

/** Shared input parsing for the native PHP inventory endpoints. */
final class Validation
{
    public const MILLI_PER_UNIT = 1000;
    public const MAX_QUANTITY = 1_000_000_000;

    public static function boundedText(mixed $value, string $field, int $min, int $max): string
    {
        if (!is_string($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        $text = trim($value);
        $length = function_exists('mb_strlen') ? mb_strlen($text, 'UTF-8') : strlen($text);
        if ($length < $min || $length > $max) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $text;
    }

    public static function optionalText(mixed $value, string $field, int $max): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        return self::boundedText($value, $field, 1, $max);
    }

    public static function boundedNumber(mixed $value, string $field, float $min, float $max): int|float
    {
        if (!is_int($value) && !is_float($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        if (!is_finite((float) $value) || (float) $value < $min || (float) $value > $max) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $value;
    }

    /** Money values are integer minor units, matching the MySQL BIGINT columns. */
    public static function minorAmount(mixed $value, string $field): int
    {
        if ($value === null || $value === '') {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        if (is_string($value) && preg_match('/^\d+$/', $value) === 1) {
            $number = (int) $value;
        } elseif (is_int($value)) {
            $number = $value;
        } elseif (is_float($value) && is_finite($value) && floor($value) === $value) {
            $number = (int) $value;
        } else {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        if ($number < 0 || $number > 1_000_000_000) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $number;
    }

    public static function optionalMinor(mixed $value, string $field): ?int
    {
        if ($value === null || $value === '') {
            return null;
        }
        return self::minorAmount($value, $field);
    }

    /** Converts API quantities (unit counts) to the quantity_milli storage shape. */
    public static function quantityToMilli(mixed $value, string $field, bool $positive = false): int
    {
        if (is_string($value) && preg_match('/^-?\d+(?:\.\d+)?$/', $value) === 1) {
            $value = (float) $value;
        }
        $number = self::boundedNumber($value, $field, $positive ? 0.000001 : 0.0, (float) self::MAX_QUANTITY);
        $milli = (int) round((float) $number * self::MILLI_PER_UNIT);
        if ($positive && $milli <= 0) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $milli;
    }

    /** Converts stored milli quantities back to the numeric shape used by the web API. */
    public static function milliToQuantity(int|string|null $milli): int|float
    {
        $value = (int) ($milli ?? 0);
        if ($value % self::MILLI_PER_UNIT === 0) {
            return intdiv($value, self::MILLI_PER_UNIT);
        }
        return round($value / self::MILLI_PER_UNIT, 3);
    }

    public static function intParam(array $query, string $key, int $fallback, int $min, int $max): int
    {
        $raw = $query[$key] ?? null;
        if ($raw === null || $raw === '') {
            return $fallback;
        }
        if (!is_string($raw) && !is_int($raw)) {
            throw new HttpError(400, 'invalid_field', ['field' => $key]);
        }
        if (preg_match('/^\d+$/', (string) $raw) !== 1) {
            throw new HttpError(400, 'invalid_field', ['field' => $key]);
        }
        $value = (int) $raw;
        if ($value < $min || $value > $max) {
            throw new HttpError(400, 'invalid_field', ['field' => $key]);
        }
        return $value;
    }

    public static function dateOnly(mixed $value, string $field): string
    {
        $text = self::boundedText($value, $field, 10, 10);
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $text, $parts) !== 1) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        if (!checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1])) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $text;
    }

    public static function boolean(mixed $value, string $field): bool
    {
        if (!is_bool($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $value;
    }

    /**
     * Validates an optional category product image. Only same-origin paths,
     * HTTPS URLs and small base64 raster data URLs are accepted so a stored
     * value can never become a script-bearing URL in the browser.
     */
    public static function safeImageUrl(mixed $value, string $field): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (!is_string($value) || strlen($value) > 400_000) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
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
        throw new HttpError(400, 'invalid_field', ['field' => $field]);
    }

    /** @param array<string, mixed> $value @return array<string, mixed> */
    public static function category(array $value, ?string $id = null): array
    {
        $categoryId = $id ?? self::optionalText($value['id'] ?? null, 'id', 100) ?? self::id();
        if (preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $categoryId) !== 1) {
            throw new HttpError(400, 'invalid_field', ['field' => 'id']);
        }
        $color = self::optionalText($value['color'] ?? null, 'color', 7) ?? '#334155';
        if (preg_match('/^#[0-9a-fA-F]{6}$/', $color) !== 1) {
            throw new HttpError(400, 'invalid_field', ['field' => 'color']);
        }
        $sortOrder = $value['sortOrder'] ?? 0;
        if (!is_int($sortOrder) || $sortOrder < 0 || $sortOrder > 10_000) {
            throw new HttpError(400, 'invalid_field', ['field' => 'sortOrder']);
        }
        return [
            'id' => $categoryId,
            'name' => self::boundedText($value['name'] ?? null, 'name', 1, 80),
            'nameAr' => self::optionalText($value['nameAr'] ?? null, 'nameAr', 80),
            'color' => strtoupper($color),
            'imageUrl' => self::safeImageUrl($value['imageUrl'] ?? null, 'imageUrl'),
            'sortOrder' => $sortOrder
        ];
    }

    public static function now(): string
    {
        $milliseconds = (int) floor(microtime(true) * 1000) % 1000;
        return gmdate('Y-m-d\TH:i:s') . sprintf('.%03dZ', $milliseconds);
    }

    public static function normalizeTimestamp(mixed $value, string $fallback): string
    {
        if (!is_string($value) || trim($value) === '') {
            return $fallback;
        }
        $timestamp = strtotime($value);
        if ($timestamp === false) {
            return $fallback;
        }
        $milliseconds = preg_match('/\.(\d{1,3})/', $value, $matches) === 1
            ? str_pad($matches[1], 3, '0')
            : '000';
        return gmdate('Y-m-d\TH:i:s', $timestamp) . '.' . $milliseconds . 'Z';
    }

    /** Arabic-aware catalog normalisation, mirroring shared/productSearchText.ts. */
    public static function normalizeSearch(string $value): string
    {
        $text = self::normalizeBase($value);
        $text = self::lower($text);
        return trim((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $text));
    }

    /** Barcodes and SKUs keep their separators, mirroring normalizeProductCode(). */
    public static function normalizeCode(string $value): string
    {
        return trim(self::lower(self::normalizeBase($value)));
    }

    public static function lower(string $value): string
    {
        return function_exists('mb_strtolower') ? mb_strtolower($value, 'UTF-8') : strtolower($value);
    }

    public static function searchTokens(string $query): array
    {
        $tokens = explode(' ', self::normalizeSearch($query));
        return array_slice(array_values(array_filter($tokens, static fn(string $token): bool => $token !== '')), 0, 6);
    }

    public static function id(): string
    {
        return bin2hex(random_bytes(16));
    }

    /**
     * Validates a complete stock item. Missing required fields can be filled
     * from $defaults, which lets PUT requests act as a partial update.
     *
     * @param array<string, mixed> $raw
     * @param array<string, mixed> $defaults
     * @return array<string, mixed>
     */
    public static function inventoryItem(array $raw, string $id, array $defaults = []): array
    {
        if (preg_match('/^[a-zA-Z0-9_-]{1,100}$/', $id) !== 1) {
            throw new HttpError(400, 'invalid_inventory_item_id');
        }
        $value = static fn(string $field, mixed $default = null): mixed => array_key_exists($field, $raw)
            ? $raw[$field]
            : ($defaults[$field] ?? $default);

        $requiredNumber = static function (string $field) use ($value): int|float {
            $input = $value($field);
            return self::boundedNumber($input, $field, 0, (float) self::MAX_QUANTITY);
        };
        $optionalNumber = static function (string $field) use ($value): int|float|null {
            $input = $value($field);
            if ($input === null || $input === '') {
                return null;
            }
            return self::boundedNumber($input, $field, 0, (float) self::MAX_QUANTITY);
        };
        $optionalString = static function (string $field, int $max) use ($value): ?string {
            $input = $value($field);
            if ($input === null || $input === '') {
                return null;
            }
            return self::boundedText($input, $field, 1, $max);
        };
        $optionalFlag = static function (string $field) use ($value): ?bool {
            $input = $value($field);
            return $input === null ? null : self::boolean($input, $field);
        };

        $item = [
            'id' => $id,
            'name' => self::boundedText($value('name'), 'name', 1, 160),
            'nameEn' => $optionalString('nameEn', 160),
            'nameAr' => $optionalString('nameAr', 160),
            'category' => self::boundedText($value('category'), 'category', 1, 80),
            'brand' => $optionalString('brand', 120),
            'unit' => self::boundedText($value('unit'), 'unit', 1, 40),
            'openingStock' => $requiredNumber('openingStock'),
            'currentStock' => $requiredNumber('currentStock'),
            'minLevel' => $requiredNumber('minLevel'),
            'maxLevel' => $requiredNumber('maxLevel'),
            'totalIn' => $requiredNumber('totalIn'),
            'totalOut' => $requiredNumber('totalOut'),
            'totalWaste' => $requiredNumber('totalWaste'),
            'unitCost' => $optionalNumber('unitCost'),
            'supplierId' => $optionalString('supplierId', 100),
            'barcode' => $optionalString('barcode', 160),
            'sku' => $optionalString('sku', 100),
            'taxInclusive' => $optionalFlag('taxInclusive'),
            'expiryTracked' => $optionalFlag('expiryTracked'),
            'archived' => $optionalFlag('archived') ?? false,
            'lastUpdated' => self::normalizeTimestamp($value('lastUpdated'), self::now())
        ];

        foreach (['sellPriceMinor', 'costMinor', 'taxRateBps'] as $field) {
            $input = $value($field);
            $item[$field] = ($input === null || $input === '')
                ? null
                : self::minorAmount($input, $field);
        }
        if ($item['taxRateBps'] !== null && $item['taxRateBps'] > 10_000) {
            throw new HttpError(400, 'invalid_field', ['field' => 'taxRateBps']);
        }

        $barcodes = $value('barcodes');
        if ($barcodes !== null) {
            if (!is_array($barcodes) || count($barcodes) > 20) {
                throw new HttpError(400, 'invalid_field', ['field' => 'barcodes']);
            }
            $clean = [];
            $seen = [];
            foreach ($barcodes as $barcode) {
                $text = self::boundedText($barcode, 'barcodes', 1, 160);
                $key = self::normalizeCode($text);
                if (isset($seen[$key])) {
                    throw new HttpError(400, 'invalid_field', ['field' => 'barcodes']);
                }
                $seen[$key] = true;
                $clean[] = $text;
            }
            $item['barcodes'] = $clean;
        } else {
            $item['barcodes'] = is_array($defaults['barcodes'] ?? null) ? $defaults['barcodes'] : [];
        }

        $conversions = $value('unitConversions');
        if ($conversions !== null) {
            if (!is_array($conversions) || count($conversions) > 10) {
                throw new HttpError(400, 'invalid_field', ['field' => 'unitConversions']);
            }
            $clean = [];
            $seen = [];
            foreach ($conversions as $conversion) {
                if (!is_array($conversion)) {
                    throw new HttpError(400, 'invalid_field', ['field' => 'unitConversions']);
                }
                $unit = self::boundedText($conversion['unit'] ?? null, 'unit conversion', 1, 40);
                $quantity = $conversion['baseQuantityMilli'] ?? null;
                if (!is_int($quantity) || $quantity <= 0 || $quantity > self::MAX_QUANTITY ||
                    isset($seen[self::lower($unit)])) {
                    throw new HttpError(400, 'invalid_field', ['field' => 'unitConversions']);
                }
                $seen[self::lower($unit)] = true;
                $clean[] = ['unit' => $unit, 'baseQuantityMilli' => $quantity];
            }
            $item['unitConversions'] = $clean;
        } else {
            $item['unitConversions'] = is_array($defaults['unitConversions'] ?? null) ? $defaults['unitConversions'] : [];
        }

        $imageUrl = self::safeImageUrl($value('imageUrl'), 'imageUrl');
        if ($imageUrl !== null) {
            $item['imageUrl'] = $imageUrl;
        }
        return $item;
    }

    private static function normalizeBase(string $value): string
    {
        if (class_exists(Normalizer::class)) {
            $normalized = Normalizer::normalize($value, Normalizer::FORM_D);
            if (is_string($normalized)) {
                $value = $normalized;
            }
        }
        $value = (string) preg_replace('/[\x{064B}-\x{065F}\x{0670}\x{06D6}-\x{06ED}]/u', '', $value);
        $value = str_replace("\u{0640}", '', $value);
        return (string) str_replace(
            ["\u{0622}", "\u{0623}", "\u{0625}"],
            "\u{0627}",
            str_replace(["\u{0649}", "\u{064A}"], "\u{064A}", str_replace("\u{0629}", "\u{0647}", $value))
        );
    }
}
