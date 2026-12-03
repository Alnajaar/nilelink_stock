<?php
declare(strict_types=1);

namespace NileLink\Tenant;

/** Normalizes MySQL's string-typed PDO results into the API's JSON types. */
final class Rows
{
    /** @param array<string, mixed> $row @param list<string> $keys */
    public static function select(array $row, array $keys): array
    {
        $selected = [];
        foreach ($keys as $key) {
            $selected[$key] = $row[$key] ?? null;
        }
        return $selected;
    }

    public static function string(mixed $value): string
    {
        return is_scalar($value) ? (string) $value : '';
    }

    public static function nullableString(mixed $value): ?string
    {
        return $value === null ? null : self::string($value);
    }

    public static function integer(mixed $value): int
    {
        return (int) $value;
    }

    public static function nullableInteger(mixed $value): ?int
    {
        return $value === null ? null : (int) $value;
    }

    public static function object(mixed $value): array
    {
        if (!is_string($value) || $value === '') {
            return [];
        }
        try {
            $decoded = json_decode($value, true, 32, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }
}
