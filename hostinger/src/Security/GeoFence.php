<?php
declare(strict_types=1);

namespace NileLink\Security;

/**
 * Port of shared/geoMath.ts. Distances are integer metres calculated with the
 * Haversine formula on a spherical Earth (6,371,000 m radius).
 */
final class GeoFence
{
    public const EARTH_RADIUS_METERS = 6_371_000;

    public static function isValidCoordinate(mixed $lat, mixed $lng): bool
    {
        return is_int($lat) || is_float($lat)
            ? is_finite((float) $lat) && $lat >= -90 && $lat <= 90
                && ((is_int($lng) || is_float($lng)) && is_finite((float) $lng) && $lng >= -180 && $lng <= 180)
            : false;
    }

    public static function calculateDistanceMeters(mixed $lat1, mixed $lng1, mixed $lat2, mixed $lng2): int
    {
        if (!self::isValidCoordinate($lat1, $lng1) || !self::isValidCoordinate($lat2, $lng2)) {
            throw new HttpError(400, 'invalid_coordinates');
        }

        $phi1 = deg2rad((float) $lat1);
        $phi2 = deg2rad((float) $lat2);
        $deltaPhi = deg2rad((float) $lat2 - (float) $lat1);
        $deltaLambda = deg2rad((float) $lng2 - (float) $lng1);

        $a = sin($deltaPhi / 2) * sin($deltaPhi / 2)
            + cos($phi1) * cos($phi2) * sin($deltaLambda / 2) * sin($deltaLambda / 2);
        $c = 2 * atan2(sqrt($a), sqrt(max(0.0, 1.0 - $a)));

        return (int) round(self::EARTH_RADIUS_METERS * $c, 0, PHP_ROUND_HALF_UP);
    }

    /** Returns an unverified distance estimate, or null when estimates are disabled or invalid. */
    public static function measureUnverifiedDistance(
        mixed $clientLat,
        mixed $clientLng,
        mixed $tenantLat,
        mixed $tenantLng,
        mixed $enabled
    ): ?int {
        if ((int) $enabled !== 1
            || !self::isValidCoordinate($clientLat, $clientLng)
            || !self::isValidCoordinate($tenantLat, $tenantLng)) {
            return null;
        }
        return self::calculateDistanceMeters($clientLat, $clientLng, $tenantLat, $tenantLng);
    }
}
