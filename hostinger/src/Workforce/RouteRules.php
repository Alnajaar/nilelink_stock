<?php
declare(strict_types=1);

namespace NileLink\Workforce;

use NileLink\Security\HttpError;
use NileLink\Security\Permissions;

/**
 * Workforce subset of shared/permissions.ts API_ROUTE_RULES. PUT is accepted as
 * an alias for PATCH so both the browser client and the H5 contract are served.
 */
final class RouteRules
{
    /** @var list<array{methods: list<string>, pattern: string, permission: string}> */
    private const RULES = [
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time/history$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/clock$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/overtime/request$~', 'permission' => 'workforce.viewOwn'],

        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/employees$~', 'permission' => 'team.view'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/employees$~', 'permission' => 'team.manage'],
        ['methods' => ['PUT', 'PATCH'], 'pattern' => '~^/api/workforce/employees/[^/]+$~', 'permission' => 'team.manage'],
        ['methods' => ['DELETE'], 'pattern' => '~^/api/workforce/employees/[^/]+$~', 'permission' => 'team.manage'],
        ['methods' => ['POST', 'PUT'], 'pattern' => '~^/api/workforce/employees/[^/]+/pin$~', 'permission' => 'team.manage'],
        ['methods' => ['DELETE'], 'pattern' => '~^/api/workforce/employees/[^/]+/pin$~', 'permission' => 'team.manage'],
        ['methods' => ['GET', 'POST'], 'pattern' => '~^/api/workforce/employees/[^/]+/verification$~', 'permission' => 'team.verify'],

        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/time-entries$~', 'permission' => 'workforce.viewAll'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/time-entries/[^/]+/audit$~', 'permission' => 'workforce.viewAll'],
        ['methods' => ['PUT', 'PATCH'], 'pattern' => '~^/api/workforce/time-entries/[^/]+$~', 'permission' => 'workforce.approve'],
        ['methods' => ['DELETE'], 'pattern' => '~^/api/workforce/time-entries/[^/]+$~', 'permission' => 'workforce.approve'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/timesheets/approve$~', 'permission' => 'workforce.approve'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/overtime/review$~', 'permission' => 'workforce.approve'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/payroll/export$~', 'permission' => 'workforce.payroll'],

        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/schedules$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/schedules$~', 'permission' => 'workforce.schedule'],
        ['methods' => ['PUT', 'PATCH', 'DELETE'], 'pattern' => '~^/api/workforce/schedules/[^/]+$~', 'permission' => 'workforce.schedule'],

        ['methods' => ['GET', 'POST'], 'pattern' => '~^/api/workforce/shift-swaps$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/shift-swaps/[^/]+/review$~', 'permission' => 'workforce.schedule'],

        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/time-reviews$~', 'permission' => 'workforce.viewAll'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time-reviews$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/time-reviews$~', 'permission' => 'workforce.viewOwn'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/time-reviews/[^/]+/review$~', 'permission' => 'workforce.approve'],

        ['methods' => ['GET', 'POST', 'PUT'], 'pattern' => '~^/api/workforce/invites~', 'permission' => 'team.invite'],
        ['methods' => ['DELETE'], 'pattern' => '~^/api/workforce/invites/[^/]+$~', 'permission' => 'team.invite']
    ];

    /** @var list<array{methods: list<string>, pattern: string}> */
    private const OWN_ONLY = [
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time$~'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time/history$~'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/clock$~'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/overtime/request$~'],
        ['methods' => ['GET'], 'pattern' => '~^/api/workforce/my-time-reviews$~'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/time-reviews$~'],
        ['methods' => ['POST'], 'pattern' => '~^/api/workforce/shift-swaps$~']
    ];

    public static function permission(string $method, string $path): ?string
    {
        foreach (self::RULES as $rule) {
            if (!in_array($method, $rule['methods'], true)) {
                continue;
            }
            if (preg_match($rule['pattern'], $path) === 1) {
                return $rule['permission'];
            }
        }
        return null;
    }

    public static function assertAllowed(?string $role, string $method, string $path): void
    {
        $permission = self::permission($method, $path);
        if ($permission !== null && !Permissions::can($role, $permission)) {
            throw new HttpError(403, 'action_not_allowed');
        }
    }

    /** Own-data routes must never expose another employee's records. */
    public static function isOwnOnly(string $method, string $path): bool
    {
        foreach (self::OWN_ONLY as $rule) {
            if (!in_array($method, $rule['methods'], true)) {
                continue;
            }
            if (preg_match($rule['pattern'], $path) === 1) {
                return true;
            }
        }
        return false;
    }
}
