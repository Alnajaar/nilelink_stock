<?php
declare(strict_types=1);

namespace NileLink\Api;

use NileLink\Http\ApiResult;
use NileLink\Http\Handler;
use NileLink\Http\Request;
use NileLink\Security\HttpError;
use NileLink\Security\Permissions;
use NileLink\Security\SameOrigin;
use NileLink\Tenant\Access;
use NileLink\Tenant\Audit;
use NileLink\Tenant\Ids;
use PDO;
use Throwable;

/** H2 port of the Cloudflare public plans/content/tenant lookup endpoints. */
final class PublicHandler implements Handler
{
    private const FIXTURE_FILE = __DIR__ . '/../../tests/fixtures/e2e-fixtures.json';
    private const LOCAL_STATE_DIR = __DIR__ . '/../../.local-db';

    private const TENANT_SELECT = 'SELECT t.id, t.name, t.admin_email AS adminEmail,
            t.admin_phone AS adminPhone, t.city, t.plan_id AS planId, p.name AS plan,
            t.paid_until AS paidUntil, t.status, t.currency, t.created_at AS created,
            t.organization_id AS organizationId, t.is_multi_branch AS isMultiBranch,
            t.welcome_json AS welcomeJson, t.trial_start AS trialStart, t.trial_end AS trialEnd,
            t.location_lat AS locationLat, t.location_lng AS locationLng,
            t.geofence_radius_meters AS geofenceRadiusMeters,
            t.require_location_for_shift AS requireLocationForShift,
            t.business_type AS businessType
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id';

    /** @var array<string, mixed>|null */
    private static ?array $fixtureCache = null;

    public static function handles(Request $request): bool
    {
        $path = $request->path;

        if ($request->method === 'GET') {
            if (in_array($path, [
                '/api/plans',
                '/api/content',
                '/api/content/draft',
                '/api/tenants',
                '/api/tenant/lookup',
                '/api/tenant/entitlements'
            ], true)) {
                return true;
            }
            return preg_match('#^/api/plans/[^/]+$#', $path) === 1;
        }

        if ($request->method === 'PUT') {
            return in_array($path, ['/api/content', '/api/content/draft'], true)
                || preg_match('#^/api/plans/[^/]+$#', $path) === 1
                || preg_match('#^/api/tenants/[^/]+$#', $path) === 1;
        }

        if ($request->method === 'POST') {
            return $path === '/api/plans';
        }

        return false;
    }

    public static function handle(Request $request): ApiResult
    {
        if ($request->method !== 'GET') {
            SameOrigin::assert($request);
        }

        $path = $request->path;
        $method = $request->method;

        if ($method === 'GET' && $path === '/api/plans') {
            return self::plans();
        }
        if ($method === 'GET' && preg_match('#^/api/plans/([^/]+)$#', $path, $matches) === 1) {
            return self::plan(rawurldecode($matches[1]));
        }
        if ($method === 'POST' && $path === '/api/plans') {
            return self::createPlan($request);
        }
        if ($method === 'PUT' && preg_match('#^/api/plans/([^/]+)$#', $path, $matches) === 1) {
            return self::updatePlan($request, rawurldecode($matches[1]));
        }
        if ($method === 'GET' && $path === '/api/content') {
            return self::content(false);
        }
        if ($method === 'GET' && $path === '/api/content/draft') {
            self::requirePlatformUser($request);
            return self::content(true);
        }
        if ($method === 'PUT' && in_array($path, ['/api/content', '/api/content/draft'], true)) {
            return self::saveContent($request, $path === '/api/content/draft');
        }
        if ($method === 'GET' && $path === '/api/tenants') {
            return self::tenants($request);
        }
        if ($method === 'GET' && $path === '/api/tenant/lookup') {
            return self::tenantLookup($request);
        }
        if ($method === 'GET' && $path === '/api/tenant/entitlements') {
            return self::entitlements($request);
        }
        if ($method === 'PUT' && preg_match('#^/api/tenants/([^/]+)$#', $path, $matches) === 1) {
            return self::updateTenant($request, rawurldecode($matches[1]));
        }

        throw new HttpError(404, 'not_found');
    }

    private static function plans(): ApiResult
    {
        $plans = self::fixtureMode() ? self::fixturePlans(true) : self::plansFromDb();
        return ApiResult::ok(['success' => true, 'plans' => array_values($plans)]);
    }

    /** @return list<array<string, mixed>> */
    private static function plansFromDb(): array
    {
        $statement = self::db()->query(
            'SELECT p.id, p.name, p.price_minor AS priceMinor, p.currency,
                    p.billing_period AS billingPeriod, p.max_terminals AS maxTerminals,
                    p.max_items AS maxItems, p.max_branches AS maxBranches,
                    p.max_employees AS maxEmployees, p.description,
                    p.features_json AS featuresJson, p.entitlements_json AS entitlementsJson,
                    p.term_discounts_json AS termDiscountsJson, p.popular, p.badge,
                    p.ideal_for AS idealFor
               FROM plans p WHERE p.published = 1 ORDER BY p.price_minor'
        );

        $plans = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $plans[] = self::publicPlan($row);
            }
        }
        return $plans;
    }

    private static function plan(string $planId): ApiResult
    {
        if (!preg_match('/^[a-z0-9-]{1,64}$/', $planId)) {
            throw new HttpError(404, 'plan_not_found');
        }

        if (self::fixtureMode()) {
            foreach (self::fixturePlans(true) as $plan) {
                if (is_array($plan) && (string) ($plan['id'] ?? '') === $planId) {
                    return ApiResult::ok(['success' => true, 'plan' => $plan]);
                }
            }
            throw new HttpError(404, 'plan_not_found');
        }

        $statement = self::db()->prepare(
            'SELECT p.id, p.name, p.price_minor AS priceMinor, p.currency,
                    p.billing_period AS billingPeriod, p.max_terminals AS maxTerminals,
                    p.max_items AS maxItems, p.max_branches AS maxBranches,
                    p.max_employees AS maxEmployees, p.description,
                    p.features_json AS featuresJson, p.entitlements_json AS entitlementsJson,
                    p.term_discounts_json AS termDiscountsJson, p.popular, p.badge,
                    p.ideal_for AS idealFor
               FROM plans p WHERE p.id = ? AND p.published = 1'
        );
        $statement->execute([$planId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'plan_not_found');
        }
        return ApiResult::ok(['success' => true, 'plan' => self::publicPlan($row)]);
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function publicPlan(array $row): array
    {
        $plan = [
            'id' => Access::stringValue($row['id'] ?? null),
            'name' => Access::stringValue($row['name'] ?? null),
            'price' => ((int) ($row['priceMinor'] ?? 0)) / 100,
            'currency' => Access::stringValue($row['currency'] ?? null),
            'billingPeriod' => Access::stringValue($row['billingPeriod'] ?? null),
            'maxTerminals' => Access::integerValue($row['maxTerminals'] ?? null) ?? 0,
            'maxItems' => Access::integerValue($row['maxItems'] ?? null) ?? 0,
            'maxBranches' => Access::integerValue($row['maxBranches'] ?? null) ?? 0,
            'maxEmployees' => Access::integerValue($row['maxEmployees'] ?? null) ?? 0,
            'description' => Access::stringValue($row['description'] ?? null),
            'features' => self::stringList($row['featuresJson'] ?? null),
            'entitlements' => self::decodeObject($row['entitlementsJson'] ?? null),
            'termDiscounts' => self::termDiscounts($row['termDiscountsJson'] ?? null),
            'popular' => (int) ($row['popular'] ?? 0) === 1
        ];
        $badge = trim(Access::stringValue($row['badge'] ?? null));
        if ($badge !== '') {
            $plan['badge'] = $badge;
        }
        $idealFor = trim(Access::stringValue($row['idealFor'] ?? null));
        if ($idealFor !== '') {
            $plan['idealFor'] = $idealFor;
        }
        return $plan;
    }

    private static function createPlan(Request $request): ApiResult
    {
        $user = self::requirePlatformUser($request);
        $body = self::body($request, 64 * 1024);
        $patch = self::planRowPatch($body, true);

        foreach (['name', 'priceMinor', 'billingPeriod', 'maxTerminals', 'maxItems', 'maxBranches'] as $required) {
            if (!array_key_exists($required, $patch)) {
                throw new HttpError(400, 'invalid_field', [
                    'field' => $required === 'priceMinor' ? 'price' : $required
                ]);
            }
        }

        $id = Access::stringValue($body['id'] ?? null);
        if (preg_match('/^[a-z0-9-]{1,64}$/', $id) !== 1) {
            $id = 'plan-' . Ids::uuid();
        }

        $row = array_merge([
            'id' => $id,
            'currency' => 'USD',
            'maxEmployees' => 3,
            'description' => '',
            'featuresJson' => '[]',
            'entitlementsJson' => '{}',
            'termDiscountsJson' => '{}',
            'popular' => 0,
            'badge' => null,
            'idealFor' => null,
            'published' => 1
        ], $patch);

        if (self::fixtureMode()) {
            $plans = self::fixturePlans(false);
            foreach ($plans as $plan) {
                if (is_array($plan) && (string) ($plan['id'] ?? '') === $id) {
                    throw new HttpError(409, 'plan_exists');
                }
            }
            $plans[] = self::publicPlan($row);
            self::writeLocalState('plans.json', ['plans' => array_values($plans)]);
            return ApiResult::ok(['success' => true, 'plan' => self::publicPlan($row)], 201);
        }

        $pdo = self::db();
        $existing = $pdo->prepare('SELECT id FROM plans WHERE id = ?');
        $existing->execute([$id]);
        if ($existing->fetch(PDO::FETCH_ASSOC) !== false) {
            throw new HttpError(409, 'plan_exists');
        }

        $insert = $pdo->prepare(
            'INSERT INTO plans
                (id, name, price_minor, currency, billing_period, max_terminals, max_items,
                 max_branches, max_employees, description, features_json, entitlements_json,
                 term_discounts_json, popular, badge, ideal_for, published, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $insert->execute([
            $id,
            $row['name'],
            $row['priceMinor'],
            $row['currency'],
            $row['billingPeriod'],
            $row['maxTerminals'],
            $row['maxItems'],
            $row['maxBranches'],
            $row['maxEmployees'],
            $row['description'],
            $row['featuresJson'],
            $row['entitlementsJson'],
            $row['termDiscountsJson'],
            $row['popular'],
            $row['badge'],
            $row['idealFor'],
            $row['published'],
            self::nowIso()
        ]);

        $actorId = Access::stringValue($user['id'] ?? null);
        Audit::tenant($pdo, $actorId, null, 'plan.created', 'plan', $id, ['name' => $row['name']]);
        Audit::admin($pdo, $actorId, 'plan.created', 'plan', $id, ['name' => $row['name']]);

        return ApiResult::ok(['success' => true, 'plan' => self::publicPlan($row)], 201);
    }

    private static function updatePlan(Request $request, string $planId): ApiResult
    {
        $user = self::requirePlatformUser($request);
        if (preg_match('/^[a-z0-9-]{1,64}$/', $planId) !== 1) {
            throw new HttpError(404, 'plan_not_found');
        }

        $body = self::body($request, 64 * 1024);
        $patch = self::planRowPatch($body, false);
        if ($patch === []) {
            throw new HttpError(400, 'no_plan_fields');
        }
        $grandfather = ($body['grandfatherExisting'] ?? false) === true;

        if (self::fixtureMode()) {
            $plans = self::fixturePlans(false);
            $updated = null;
            foreach ($plans as $index => $plan) {
                if (!is_array($plan) || (string) ($plan['id'] ?? '') !== $planId) {
                    continue;
                }
                $row = array_merge(self::planRowFromFixture($plan), $patch);
                $updated = self::publicPlan($row);
                $plans[$index] = $updated;
                break;
            }
            if ($updated === null) {
                throw new HttpError(404, 'plan_not_found');
            }
            self::writeLocalState('plans.json', ['plans' => array_values($plans)]);
            return ApiResult::ok(['success' => true, 'plan' => $updated]);
        }

        $pdo = self::db();
        $existing = $pdo->prepare('SELECT id FROM plans WHERE id = ?');
        $existing->execute([$planId]);
        if ($existing->fetch(PDO::FETCH_ASSOC) === false) {
            throw new HttpError(404, 'plan_not_found');
        }

        $previous = null;
        if ($grandfather) {
            $snapshot = $pdo->prepare(
                'SELECT max_items AS maxItems, max_employees AS maxEmployees,
                        max_branches AS maxBranches, max_terminals AS maxTerminals,
                        entitlements_json AS entitlementsJson
                   FROM plans WHERE id = ?'
            );
            $snapshot->execute([$planId]);
            $previous = $snapshot->fetch(PDO::FETCH_ASSOC);
        }

        $columns = [
            'name' => 'name',
            'priceMinor' => 'price_minor',
            'currency' => 'currency',
            'billingPeriod' => 'billing_period',
            'maxTerminals' => 'max_terminals',
            'maxItems' => 'max_items',
            'maxBranches' => 'max_branches',
            'maxEmployees' => 'max_employees',
            'entitlementsJson' => 'entitlements_json',
            'termDiscountsJson' => 'term_discounts_json',
            'description' => 'description',
            'published' => 'published',
            'featuresJson' => 'features_json',
            'popular' => 'popular',
            'badge' => 'badge',
            'idealFor' => 'ideal_for'
        ];
        $assignments = [];
        $values = [];
        foreach ($patch as $key => $value) {
            if (!isset($columns[$key])) {
                continue;
            }
            $assignments[] = $columns[$key] . ' = ?';
            $values[] = $value;
        }
        if ($assignments === []) {
            throw new HttpError(400, 'no_plan_fields');
        }
        $assignments[] = 'updated_at = ?';
        $values[] = self::nowIso();
        $values[] = $planId;
        $pdo->prepare('UPDATE plans SET ' . implode(', ', $assignments) . ' WHERE id = ?')
            ->execute($values);

        if (is_array($previous)) {
            // Freeze the prior limits on tenants already using this plan until
            // they explicitly choose a new plan.
            $frozen = self::encodeJson([
                'maxItems' => (int) ($previous['maxItems'] ?? 0),
                'maxEmployees' => (int) ($previous['maxEmployees'] ?? 0),
                'maxBranches' => (int) ($previous['maxBranches'] ?? 0),
                'maxTerminals' => (int) ($previous['maxTerminals'] ?? 0),
                'entitlementsJson' => Access::stringValue($previous['entitlementsJson'] ?? null)
            ]);
            $pdo->prepare('UPDATE tenants SET grandfathered = 1, plan_snapshot_json = ? WHERE plan_id = ?')
                ->execute([$frozen, $planId]);
        } else {
            $pdo->prepare('UPDATE tenants SET grandfathered = 0, plan_snapshot_json = NULL WHERE plan_id = ?')
                ->execute([$planId]);
        }

        $statement = $pdo->prepare(
            'SELECT p.id, p.name, p.price_minor AS priceMinor, p.currency,
                    p.billing_period AS billingPeriod, p.max_terminals AS maxTerminals,
                    p.max_items AS maxItems, p.max_branches AS maxBranches,
                    p.max_employees AS maxEmployees, p.description,
                    p.features_json AS featuresJson, p.entitlements_json AS entitlementsJson,
                    p.term_discounts_json AS termDiscountsJson, p.popular, p.badge,
                    p.ideal_for AS idealFor
               FROM plans p WHERE p.id = ?'
        );
        $statement->execute([$planId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'plan_not_found');
        }

        $actorId = Access::stringValue($user['id'] ?? null);
        Audit::tenant($pdo, $actorId, null, 'plan.updated', 'plan', $planId, [
            'grandfatherExisting' => $grandfather,
            'fields' => array_keys($body)
        ]);
        Audit::admin($pdo, $actorId, 'plan.updated', 'plan', $planId, [
            'grandfatherExisting' => $grandfather,
            'fields' => array_keys($body)
        ]);

        return ApiResult::ok(['success' => true, 'plan' => self::publicPlan($row)]);
    }

    /** @param array<string, mixed> $body @return array<string, mixed> */
    private static function planRowPatch(array $body, bool $creating): array
    {
        $row = [];
        $fields = [
            'name', 'price', 'currency', 'billingPeriod', 'maxTerminals', 'maxItems',
            'maxBranches', 'maxEmployees', 'entitlements', 'termDiscounts', 'description',
            'published', 'features', 'popular', 'badge', 'idealFor'
        ];
        foreach ($fields as $key) {
            if (!array_key_exists($key, $body)) {
                continue;
            }
            $value = $body[$key];
            switch ($key) {
                case 'name':
                    $row['name'] = $creating
                        ? self::planRequiredText($value, 'name', 2, 100)
                        : self::planRequiredText($value, 'name', 1, 2000);
                    break;
                case 'price':
                    if ((!is_int($value) && !is_float($value))
                        || !is_finite((float) $value)
                        || $value < 0
                        || $value > 1_000_000) {
                        throw new HttpError(400, 'invalid_plan_price');
                    }
                    $row['priceMinor'] = (int) round(((float) $value) * 100);
                    break;
                case 'currency':
                    $currency = Access::stringValue($value);
                    if (preg_match('/^[A-Z]{3}$/', $currency) !== 1) {
                        throw new HttpError(400, 'invalid_currency');
                    }
                    $row['currency'] = $currency;
                    break;
                case 'billingPeriod':
                    $period = Access::stringValue($value);
                    if (!in_array($period, ['monthly', 'quarterly', 'annual', 'lifetime'], true)) {
                        throw new HttpError(400, 'invalid_billing_period');
                    }
                    $row['billingPeriod'] = $period;
                    break;
                case 'maxTerminals':
                case 'maxItems':
                case 'maxBranches':
                case 'maxEmployees':
                    $row[$key] = self::planLimit($value, $key, 1);
                    break;
                case 'entitlements':
                    $row['entitlementsJson'] = self::encodeJson(self::cleanPlanEntitlements($value));
                    break;
                case 'termDiscounts':
                    $row['termDiscountsJson'] = self::encodeJson(self::cleanPlanTermDiscounts($value));
                    break;
                case 'description':
                    if (!is_string($value) || Access::textLength($value) > 2000) {
                        throw new HttpError(400, 'invalid_field', ['field' => 'description']);
                    }
                    $row['description'] = $value;
                    break;
                case 'published':
                    if (!is_bool($value) && $value !== 0 && $value !== 1) {
                        throw new HttpError(400, 'invalid_published_flag');
                    }
                    $row['published'] = $value === true || $value === 1 ? 1 : 0;
                    break;
                case 'features':
                    $row['featuresJson'] = self::encodeJson(self::cleanPlanFeatures($value));
                    break;
                case 'popular':
                    if (!is_bool($value) && $value !== 0 && $value !== 1) {
                        throw new HttpError(400, 'invalid_popular_flag');
                    }
                    $row['popular'] = $value === true || $value === 1 ? 1 : 0;
                    break;
                case 'badge':
                case 'idealFor':
                    if ($value === null || $value === '') {
                        $row[$key] = null;
                    } elseif (!is_string($value) || Access::textLength($value) > 120) {
                        throw new HttpError(400, 'invalid_field', ['field' => $key]);
                    } else {
                        $row[$key] = $value;
                    }
                    break;
            }
        }
        return $row;
    }

    private static function planRequiredText(mixed $value, string $field, int $minimum, int $maximum): string
    {
        if (!is_string($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        $length = Access::textLength(trim($value));
        if ($length < $minimum || $length > $maximum) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return trim($value);
    }

    private static function planLimit(mixed $value, string $field, int $minimum): int
    {
        $number = Access::integerValue($value);
        if ($number === null || $number < $minimum || $number > 1_000_000) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $number;
    }

    /** @return array<string, mixed> */
    private static function cleanPlanEntitlements(mixed $value): array
    {
        if ($value === null) {
            return [];
        }
        if (!is_array($value) || ($value !== [] && array_is_list($value))) {
            throw new HttpError(400, 'invalid_entitlements');
        }

        $result = [];
        if (array_key_exists('features', $value)) {
            $features = $value['features'];
            if (!is_array($features) || ($features !== [] && array_is_list($features))) {
                throw new HttpError(400, 'invalid_entitlements_features');
            }
            $clean = [];
            foreach ($features as $key => $flag) {
                if (!is_string($key) || !is_bool($flag)) {
                    throw new HttpError(400, 'invalid_feature_flag', ['key' => (string) $key]);
                }
                $clean[$key] = $flag;
            }
            $result['features'] = $clean;
        }

        if (array_key_exists('limits', $value)) {
            $limits = $value['limits'];
            if (!is_array($limits) || ($limits !== [] && array_is_list($limits))) {
                throw new HttpError(400, 'invalid_entitlements_limits');
            }
            $clean = [];
            foreach ($limits as $key => $limit) {
                $number = Access::integerValue($limit);
                if (!is_string($key) || $number === null || $number < 0 || $number > 1_000_000) {
                    throw new HttpError(400, 'invalid_limit', ['key' => (string) $key]);
                }
                $clean[$key] = $number;
            }
            $result['limits'] = $clean;
        }

        return $result;
    }

    /** @return array<string, int|float> */
    private static function cleanPlanTermDiscounts(mixed $value): array
    {
        if ($value === null) {
            return [];
        }
        if (!is_array($value) || ($value !== [] && array_is_list($value))) {
            throw new HttpError(400, 'invalid_term_discounts');
        }

        $clean = [];
        foreach ($value as $months => $discount) {
            $term = filter_var($months, FILTER_VALIDATE_INT);
            if ($term === false || $term < 1 || $term > 1200) {
                throw new HttpError(400, 'invalid_term_discounts');
            }
            if ((!is_int($discount) && !is_float($discount))
                || !is_finite((float) $discount)
                || $discount < 0
                || $discount > 100) {
                throw new HttpError(400, 'invalid_term_discounts');
            }
            $clean[(string) $term] = $discount;
        }
        return $clean;
    }

    /** @return list<string> */
    private static function cleanPlanFeatures(mixed $value): array
    {
        if (!is_array($value) || !array_is_list($value)) {
            throw new HttpError(400, 'invalid_plan_features');
        }
        if (count($value) > 30) {
            throw new HttpError(400, 'invalid_plan_features');
        }
        $features = [];
        foreach ($value as $feature) {
            if (!is_string($feature) || Access::textLength($feature) > 120) {
                throw new HttpError(400, 'invalid_plan_features');
            }
            $features[] = $feature;
        }
        return $features;
    }

    /** @param array<string, mixed> $plan @return array<string, mixed> */
    private static function planRowFromFixture(array $plan): array
    {
        $price = $plan['price'] ?? 0;
        $features = is_array($plan['features'] ?? null) ? array_values(array_filter($plan['features'], 'is_string')) : [];
        $entitlements = is_array($plan['entitlements'] ?? null) ? $plan['entitlements'] : [];
        $discounts = is_array($plan['termDiscounts'] ?? null) ? $plan['termDiscounts'] : [];
        $badge = $plan['badge'] ?? null;
        $idealFor = $plan['idealFor'] ?? null;

        return [
            'id' => Access::stringValue($plan['id'] ?? null),
            'name' => Access::stringValue($plan['name'] ?? null),
            'priceMinor' => (int) round(((is_int($price) || is_float($price) ? (float) $price : 0.0)) * 100),
            'currency' => Access::stringValue($plan['currency'] ?? 'USD'),
            'billingPeriod' => Access::stringValue($plan['billingPeriod'] ?? 'monthly'),
            'maxTerminals' => Access::integerValue($plan['maxTerminals'] ?? null) ?? 0,
            'maxItems' => Access::integerValue($plan['maxItems'] ?? null) ?? 0,
            'maxBranches' => Access::integerValue($plan['maxBranches'] ?? null) ?? 0,
            'maxEmployees' => Access::integerValue($plan['maxEmployees'] ?? null) ?? 0,
            'description' => Access::stringValue($plan['description'] ?? ''),
            'featuresJson' => self::encodeJson($features),
            'entitlementsJson' => self::encodeJson($entitlements),
            'termDiscountsJson' => self::encodeJson($discounts),
            'popular' => ($plan['popular'] ?? false) === true ? 1 : 0,
            'badge' => is_string($badge) && $badge !== '' ? $badge : null,
            'idealFor' => is_string($idealFor) && $idealFor !== '' ? $idealFor : null,
            'published' => ($plan['published'] ?? true) === false ? 0 : 1
        ];
    }

    private static function content(bool $draft): ApiResult
    {
        if (self::fixtureMode()) {
            $state = self::fixtureContentState();
            $content = $draft
                ? (is_array($state['draft'] ?? null) ? $state['draft'] : self::fixture('content'))
                : (is_array($state['published'] ?? null) ? $state['published'] : self::fixture('content'));
            return ApiResult::ok([
                'success' => true,
                'content' => $content,
                'version' => (int) ($state['version'] ?? 1)
            ]);
        }

        $column = $draft ? 'draft_json' : 'published_json';
        $statement = self::db()->prepare(
            'SELECT ' . $column . ' AS content, version FROM site_content WHERE id = \'landing\''
        );
        $statement->execute();
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, $draft ? 'site_content_not_found' : 'published_content_not_found');
        }
        return ApiResult::ok([
            'success' => true,
            'content' => self::decodeObject($row['content'] ?? null),
            'version' => (int) ($row['version'] ?? 1)
        ]);
    }

    /** H2-only PUT for /api/content/draft; Cloudflare saves drafts via /api/content. */
    private static function saveContent(Request $request, bool $draftOnly): ApiResult
    {
        $user = self::requirePlatformUser($request);

        $body = self::body($request, 1_500_000);
        $content = $body['content'] ?? null;
        if (!is_array($content)) {
            throw new HttpError(400, 'invalid_content');
        }
        $clean = self::cleanContent($content);
        $publish = !$draftOnly && ($body['publish'] ?? false) === true;

        if (self::fixtureMode()) {
            $state = self::fixtureContentState();
            $version = (int) ($state['version'] ?? 1) + 1;
            $state['version'] = $version;
            $state['draft'] = $clean;
            if ($publish) {
                $state['published'] = $clean;
            }
            self::writeLocalState('site-content.json', $state);
            return ApiResult::ok([
                'success' => true,
                'content' => $clean,
                'version' => $version,
                'published' => $publish
            ]);
        }

        $pdo = self::db();
        $existing = $pdo->prepare('SELECT version FROM site_content WHERE id = \'landing\'');
        $existing->execute();
        $row = $existing->fetch(PDO::FETCH_ASSOC);
        $version = ((int) ($row['version'] ?? 0)) + 1;
        $encoded = self::encodeJson($clean);
        $now = self::nowIso();
        $actorId = Access::stringValue($user['id'] ?? null);

        if (is_array($row)) {
            $update = $pdo->prepare(
                'UPDATE site_content SET draft_json = ?,
                        published_json = CASE WHEN ? = 1 THEN ? ELSE published_json END,
                        version = ?, updated_by = ?, updated_at = ? WHERE id = \'landing\''
            );
            $update->execute([$encoded, $publish ? 1 : 0, $encoded, $version, $actorId, $now]);
        } else {
            $insert = $pdo->prepare(
                'INSERT INTO site_content (id, draft_json, published_json, version, updated_by, updated_at)
                 VALUES (\'landing\', ?, ?, 1, ?, ?)'
            );
            $insert->execute([$encoded, $publish ? $encoded : '{}', $actorId, $now]);
            $version = 1;
        }

        self::audit(
            $pdo,
            $actorId,
            $publish ? 'content.published' : 'content.drafted',
            'site_content',
            'landing',
            ['version' => $version]
        );
        return ApiResult::ok([
            'success' => true,
            'content' => $clean,
            'version' => $version,
            'published' => $publish
        ]);
    }

    /** @param array<string, mixed> $content @return array<string, mixed> */
    private static function cleanContent(array $content): array
    {
        $logoUrl = $content['logoUrl'] ?? '';
        if (!is_string($logoUrl)) {
            throw new HttpError(400, 'invalid_logo');
        }
        $logoUrl = trim($logoUrl);
        $isDataImage = preg_match(
            '/^data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+\/=]+$/i',
            $logoUrl
        ) === 1;
        $isHttps = preg_match('#^https://[^\s\\\\]+$#i', $logoUrl) === 1;
        if (($isDataImage && strlen($logoUrl) > 400_000)
            || (!$isDataImage && strlen($logoUrl) > 2_048)
            || ($logoUrl !== '' && !$isDataImage && !str_starts_with($logoUrl, '/') && !$isHttps)
            || str_starts_with($logoUrl, '//')
            || str_contains($logoUrl, '\\')
            || preg_match('/[\x00-\x1F\x7F]/', $logoUrl) === 1) {
            throw new HttpError(400, 'invalid_logo');
        }

        $features = is_array($content['features'] ?? null) ? array_values($content['features']) : [];
        if (count($features) > 20) {
            throw new HttpError(400, 'invalid_public_features');
        }
        foreach ($features as $feature) {
            if (!is_string($feature) || Access::textLength(trim($feature)) > 120) {
                throw new HttpError(400, 'invalid_public_features');
            }
        }
        $features = array_values(array_filter(array_map('trim', $features), static fn(string $item): bool => $item !== ''));

        $featureCards = self::objectList($content['featureCards'] ?? null, 'invalid_public_feature_cards', 12);
        $metrics = self::objectList($content['marketingMetrics'] ?? null, 'invalid_marketing_metrics', 6);
        $benefits = self::objectList($content['multiBranchBenefits'] ?? null, 'invalid_multi_branch_benefits', 8);

        $preview = $content['branchPreview'] ?? null;
        if (!is_array($preview)) {
            throw new HttpError(400, 'invalid_multi_branch_preview');
        }
        $labels = $content['pageLabels'] ?? null;
        if (!is_array($labels)) {
            throw new HttpError(400, 'invalid_page_labels');
        }

        $clean = [
            'brandName' => self::bounded($content, 'brandName', 'brandName', 2, 80),
            'logoUrl' => $logoUrl,
            'tagline' => self::bounded($content, 'tagline', 'tagline', 2, 160),
            'heroEyebrow' => self::bounded($content, 'heroEyebrow', 'heroEyebrow', 2, 180),
            'headline' => self::bounded($content, 'headline', 'headline', 2, 180),
            'description' => self::bounded($content, 'description', 'description', 2, 1000),
            'features' => $features,
            'primaryCta' => self::bounded($content, 'primaryCta', 'primaryCta', 2, 80),
            'pricingEyebrow' => self::bounded($content, 'pricingEyebrow', 'pricingEyebrow', 2, 120),
            'pricingHeadline' => self::bounded($content, 'pricingHeadline', 'pricingHeadline', 2, 180),
            'pricingDescription' => self::bounded($content, 'pricingDescription', 'pricingDescription', 2, 1000),
            'multiBranchEyebrow' => self::bounded($content, 'multiBranchEyebrow', 'multiBranchEyebrow', 2, 120),
            'multiBranchHeadline' => self::bounded($content, 'multiBranchHeadline', 'multiBranchHeadline', 2, 180),
            'multiBranchDescription' => self::bounded($content, 'multiBranchDescription', 'multiBranchDescription', 2, 1000),
            'featuresEyebrow' => self::bounded($content, 'featuresEyebrow', 'featuresEyebrow', 2, 120),
            'featuresHeadline' => self::bounded($content, 'featuresHeadline', 'featuresHeadline', 2, 180),
            'featuresDescription' => self::bounded($content, 'featuresDescription', 'featuresDescription', 2, 1000),
            'featureCards' => [],
            'marketingMetrics' => [],
            'multiBranchBenefits' => [],
            'branchPreview' => [
                'organizationName' => self::bounded($preview, 'organizationName', 'organizationName', 2, 180),
                'activeBranchesLabel' => self::bounded($preview, 'activeBranchesLabel', 'activeBranchesLabel', 2, 180),
                'flagshipName' => self::bounded($preview, 'flagshipName', 'flagshipName', 2, 180),
                'flagshipDetails' => self::bounded($preview, 'flagshipDetails', 'flagshipDetails', 2, 180),
                'secondBranchName' => self::bounded($preview, 'secondBranchName', 'secondBranchName', 2, 180),
                'secondBranchDetails' => self::bounded($preview, 'secondBranchDetails', 'secondBranchDetails', 2, 180),
                'singleBranchNotice' => self::bounded($preview, 'singleBranchNotice', 'singleBranchNotice', 2, 180),
                'singleBranchName' => self::bounded($preview, 'singleBranchName', 'singleBranchName', 2, 180),
                'singleBranchDetails' => self::bounded($preview, 'singleBranchDetails', 'singleBranchDetails', 2, 180)
            ],
            'pageLabels' => [
                'navFeatures' => self::bounded($labels, 'navFeatures', 'navFeatures', 2, 80),
                'navPricing' => self::bounded($labels, 'navPricing', 'navPricing', 2, 80),
                'navBranches' => self::bounded($labels, 'navBranches', 'navBranches', 2, 80),
                'navHowItWorks' => self::bounded($labels, 'navHowItWorks', 'navHowItWorks', 2, 80),
                'ownerSignIn' => self::bounded($labels, 'ownerSignIn', 'ownerSignIn', 2, 80),
                'heroSecondaryCta' => self::bounded($labels, 'heroSecondaryCta', 'heroSecondaryCta', 2, 80),
                'popularPlanBadge' => self::bounded($labels, 'popularPlanBadge', 'popularPlanBadge', 2, 120),
                'branchCalculatorHeadline' => self::bounded($labels, 'branchCalculatorHeadline', 'branchCalculatorHeadline', 2, 120),
                'branchCalculatorDescription' => self::bounded($labels, 'branchCalculatorDescription', 'branchCalculatorDescription', 2, 240),
                'branchUnitSingular' => self::bounded($labels, 'branchUnitSingular', 'branchUnitSingular', 2, 40),
                'branchUnitPlural' => self::bounded($labels, 'branchUnitPlural', 'branchUnitPlural', 2, 40),
                'recommendedPlanLabel' => self::bounded($labels, 'recommendedPlanLabel', 'recommendedPlanLabel', 2, 80),
                'singleBranchRecommendation' => self::bounded($labels, 'singleBranchRecommendation', 'singleBranchRecommendation', 2, 180),
                'multiBranchRecommendation' => self::bounded($labels, 'multiBranchRecommendation', 'multiBranchRecommendation', 2, 180),
                'provisionCta' => self::bounded($labels, 'provisionCta', 'provisionCta', 2, 80)
            ],
            'footerTagline' => self::bounded($content, 'footerTagline', 'footerTagline', 2, 160),
            'trustBadge' => self::bounded($content, 'trustBadge', 'trustBadge', 2, 80)
        ];

        foreach ($featureCards as $card) {
            $clean['featureCards'][] = [
                'title' => self::bounded($card, 'title', 'title', 2, 120),
                'description' => self::bounded($card, 'description', 'description', 2, 500)
            ];
        }
        foreach ($metrics as $metric) {
            $clean['marketingMetrics'][] = [
                'value' => self::bounded($metric, 'value', 'metricValue', 1, 40),
                'label' => self::bounded($metric, 'label', 'metricLabel', 2, 120)
            ];
        }
        foreach ($benefits as $benefit) {
            $clean['multiBranchBenefits'][] = [
                'title' => self::bounded($benefit, 'title', 'benefitTitle', 2, 120),
                'description' => self::bounded($benefit, 'description', 'benefitDescription', 2, 500)
            ];
        }
        return $clean;
    }

    /** @return list<array<string, mixed>> */
    private static function objectList(mixed $value, string $errorCode, int $maximum): array
    {
        if (!is_array($value) || count($value) > $maximum) {
            throw new HttpError(400, $errorCode);
        }
        $items = [];
        foreach (array_values($value) as $item) {
            if (!is_array($item)) {
                throw new HttpError(400, $errorCode);
            }
            $items[] = $item;
        }
        return $items;
    }

    /** @param array<string, mixed> $source @return string */
    private static function bounded(array $source, string $key, string $field, int $minimum, int $maximum): string
    {
        $value = $source[$key] ?? null;
        if (!is_string($value)) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        $value = trim($value);
        $length = Access::textLength($value);
        if ($length < $minimum || $length > $maximum) {
            throw new HttpError(400, 'invalid_field', ['field' => $field]);
        }
        return $value;
    }

    private static function tenants(Request $request): ApiResult
    {
        $pdo = self::fixtureMode() ? null : self::db();
        $user = AuthHandler::requireUser($request, $pdo);
        $isPlatform = ($user['role'] ?? null) === 'platform_admin';
        $full = $isPlatform || Permissions::can(Access::stringValue($user['role'] ?? null), 'plan.view');

        if (self::fixtureMode()) {
            $tenants = self::fixtureTenants();
            if (!$isPlatform) {
                $tenantId = Access::stringValue($user['tenantId'] ?? null);
                $tenants = array_values(array_filter(
                    $tenants,
                    static fn(array $tenant): bool => Access::stringValue($tenant['id'] ?? null) === $tenantId
                ));
            }
            if (!$full) {
                $tenants = array_map(
                    static fn(array $tenant): array => self::redactFixtureTenant($tenant),
                    $tenants
                );
            }
            return ApiResult::ok(['success' => true, 'tenants' => array_values($tenants)]);
        }

        if ($isPlatform) {
            $statement = $pdo->query(self::TENANT_SELECT . ' ORDER BY t.created_at DESC');
        } else {
            $tenantId = Access::stringValue($user['tenantId'] ?? null);
            if ($tenantId === '') {
                throw new HttpError(403, 'tenant_not_assigned');
            }
            $statement = $pdo->prepare(self::TENANT_SELECT . ' WHERE t.id = ?');
            $statement->execute([$tenantId]);
        }

        $tenants = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (is_array($row)) {
                $tenants[] = $full ? self::publicTenant($row) : self::redactedTenant($row);
            }
        }
        return ApiResult::ok(['success' => true, 'tenants' => $tenants]);
    }

    private static function tenantLookup(Request $request): ApiResult
    {
        $tenantId = Access::stringValue($request->query['tenantId'] ?? null);
        if (!preg_match('/^[0-9a-f-]{36}$/i', $tenantId)) {
            throw new HttpError(404, 'workspace_not_found');
        }
        $today = gmdate('Y-m-d');

        if (self::fixtureMode()) {
            foreach (self::fixtureTenants() as $tenant) {
                if (Access::stringValue($tenant['id'] ?? null) !== $tenantId) {
                    continue;
                }
                $status = Access::stringValue($tenant['status'] ?? null);
                $paidUntil = Access::stringValue($tenant['paidUntil'] ?? null);
                if (!in_array($status, ['ACTIVE', 'TRIAL'], true)
                    || ($paidUntil !== '' && $paidUntil < $today)) {
                    throw new HttpError(404, 'workspace_inactive');
                }
                return ApiResult::ok(['success' => true, 'tenant' => self::lookupTenant($tenant)]);
            }
            throw new HttpError(404, 'workspace_inactive');
        }

        $statement = self::db()->prepare(
            'SELECT t.id, t.name, t.city, t.status, t.currency,
                    t.organization_id AS organizationId, t.is_multi_branch AS isMultiBranch
               FROM tenants t
              WHERE t.id = ? AND t.status IN (\'ACTIVE\', \'TRIAL\')
                AND (t.paid_until IS NULL OR t.paid_until >= ?)'
        );
        $statement->execute([$tenantId, $today]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'workspace_inactive');
        }
        return ApiResult::ok(['success' => true, 'tenant' => self::lookupTenant($row)]);
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function lookupTenant(array $row): array
    {
        $lookup = [
            'id' => Access::stringValue($row['id'] ?? null),
            'name' => Access::stringValue($row['name'] ?? null),
            'plan' => '',
            'planId' => '',
            'paidUntil' => '',
            'status' => Access::stringValue($row['status'] ?? null),
            'currency' => Access::stringValue($row['currency'] ?? null),
            'created' => '',
            'organizationId' => Access::stringValue($row['organizationId'] ?? null),
            'isMultiBranch' => (int) ($row['isMultiBranch'] ?? 0) === 1
        ];
        $city = trim(Access::stringValue($row['city'] ?? null));
        if ($city !== '') {
            $lookup['city'] = $city;
        }
        return $lookup;
    }

    private static function entitlements(Request $request): ApiResult
    {
        $pdo = self::fixtureMode() ? null : self::db();
        $user = AuthHandler::requireUser($request, $pdo);
        $tenantId = Access::stringValue($request->query['tenantId'] ?? null);
        if ($tenantId === '') {
            $tenantId = Access::stringValue($user['tenantId'] ?? null);
        }
        if ($tenantId === '') {
            throw new HttpError(400, 'workspace_id_required');
        }
        if (($user['role'] ?? null) !== 'platform_admin'
            && Access::stringValue($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'workspace_forbidden');
        }
        if (!Permissions::can(Access::stringValue($user['role'] ?? null), 'plan.view')
            && ($user['role'] ?? null) !== 'platform_admin') {
            throw new HttpError(403, 'owner_only_billing');
        }

        if (self::fixtureMode()) {
            $access = self::fixture('entitlements');
            if (!is_array($access) || Access::stringValue($access['tenantId'] ?? null) !== $tenantId) {
                $access = self::fixtureTenantAccess($tenantId);
            }
            if (!is_array($access)) {
                throw new HttpError(404, 'workspace_not_found');
            }
            return ApiResult::ok(['success' => true, 'entitlements' => $access]);
        }

        return ApiResult::ok(['success' => true, 'entitlements' => self::loadTenantAccess(self::db(), $tenantId)]);
    }

    /** @return array<string, mixed> */
    private static function loadTenantAccess(PDO $pdo, string $tenantId): array
    {
        $statement = $pdo->prepare(
            'SELECT t.plan_id AS planId, p.name AS planName, t.status,
                    t.paid_until AS paidUntil, t.trial_start AS trialStart, t.trial_end AS trialEnd,
                    t.grandfathered AS grandfathered, t.plan_snapshot_json AS planSnapshotJson,
                    p.max_items AS maxItems, p.max_employees AS maxEmployees,
                    p.max_branches AS maxBranches, p.max_terminals AS maxTerminals,
                    p.entitlements_json AS entitlementsJson
               FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ?'
        );
        $statement->execute([$tenantId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'workspace_not_found');
        }

        $maxItems = Access::integerValue($row['maxItems'] ?? null) ?? 150;
        $maxEmployees = Access::integerValue($row['maxEmployees'] ?? null) ?? 3;
        $maxBranches = Access::integerValue($row['maxBranches'] ?? null) ?? 1;
        $maxTerminals = Access::integerValue($row['maxTerminals'] ?? null) ?? 2;
        $rawEntitlements = $row['entitlementsJson'] ?? null;
        $grandfathered = (int) ($row['grandfathered'] ?? 0) === 1;

        if ($grandfathered) {
            $snapshot = self::decodeObject($row['planSnapshotJson'] ?? null);
            if ($snapshot !== []) {
                $maxItems = Access::integerValue($snapshot['maxItems'] ?? $snapshot['max_items'] ?? null) ?? $maxItems;
                $maxEmployees = Access::integerValue($snapshot['maxEmployees'] ?? $snapshot['max_employees'] ?? null) ?? $maxEmployees;
                $maxBranches = Access::integerValue($snapshot['maxBranches'] ?? $snapshot['max_branches'] ?? null) ?? $maxBranches;
                $maxTerminals = Access::integerValue($snapshot['maxTerminals'] ?? $snapshot['max_terminals'] ?? null) ?? $maxTerminals;
                $snapshotEntitlements = $snapshot['entitlementsJson'] ?? $snapshot['entitlements_json'] ?? null;
                if (is_string($snapshotEntitlements)) {
                    $rawEntitlements = $snapshotEntitlements;
                } elseif (is_array($snapshotEntitlements)) {
                    $rawEntitlements = self::encodeJson($snapshotEntitlements);
                }
            } else {
                $grandfathered = false;
            }
        }

        $status = Access::stringValue($row['status'] ?? null);
        $paidUntil = self::nullableString($row['paidUntil'] ?? null);
        $trialStart = self::nullableString($row['trialStart'] ?? null);
        $trialEnd = self::nullableString($row['trialEnd'] ?? null);
        $billingStatus = self::billingStatus($status, $paidUntil, $trialEnd);
        $horizon = $status === 'TRIAL' ? ($trialEnd ?: $paidUntil) : $paidUntil;
        $mode = in_array($billingStatus, ['expired', 'canceled'], true) ? 'readonly' : 'full';

        $usageStatement = $pdo->prepare(
            'SELECT (SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?) AS items,
                    (SELECT COUNT(*) FROM employees WHERE tenant_id = ? AND active = 1) AS employees'
        );
        $usageStatement->execute([$tenantId, $tenantId]);
        $usage = $usageStatement->fetch(PDO::FETCH_ASSOC);

        return [
            'tenantId' => $tenantId,
            'planId' => Access::stringValue($row['planId'] ?? null),
            'planName' => Access::stringValue($row['planName'] ?? null),
            'status' => $status,
            'billingStatus' => $billingStatus,
            'mode' => $mode,
            'trialStart' => $trialStart,
            'trialEnd' => $trialEnd,
            'paidUntil' => $paidUntil,
            'daysLeft' => $mode === 'full' ? self::daysUntil($horizon) : 0,
            'grandfathered' => $grandfathered,
            'entitlements' => self::parseEntitlements($rawEntitlements, $maxItems, $maxEmployees, $maxBranches, $maxTerminals),
            'usage' => [
                'items' => max(0, (int) ($usage['items'] ?? 0)),
                'employees' => max(0, (int) ($usage['employees'] ?? 0))
            ]
        ];
    }

    /** @return array{features: array<string, bool>, limits: array<string, int>} */
    private static function parseEntitlements(
        mixed $raw,
        int $maxItems,
        int $maxEmployees,
        int $maxBranches,
        int $maxTerminals
    ): array {
        $features = [
            'barcode_scanning' => true,
            'reports' => true,
            'web_push' => true,
            'ai_forecast' => false,
            'waste_audit' => false,
            'auto_order' => false,
            'pdf_export' => false,
            'excel_export' => false,
            'timesheets' => false,
            'branch_transfer' => false,
            'api_access' => false
        ];
        $limits = [
            'max_items' => $maxItems,
            'max_employees' => $maxEmployees,
            'max_branches' => $maxBranches,
            'max_terminals' => $maxTerminals
        ];

        $decoded = is_string($raw) ? self::decodeObject($raw) : (is_array($raw) ? $raw : []);
        if ($decoded === []) {
            return ['features' => $features, 'limits' => $limits];
        }

        $rawFeatures = $decoded['features'] ?? null;
        if (is_array($rawFeatures)) {
            foreach ($features as $key => $unused) {
                if (is_bool($rawFeatures[$key] ?? null)) {
                    $features[$key] = $rawFeatures[$key];
                }
            }
        }
        $rawLimits = $decoded['limits'] ?? null;
        if (is_array($rawLimits)) {
            foreach ($limits as $key => $unused) {
                $value = $rawLimits[$key] ?? null;
                if (is_int($value) && $value >= 0) {
                    $limits[$key] = $value;
                }
            }
        }
        return ['features' => $features, 'limits' => $limits];
    }

    private static function billingStatus(string $status, ?string $paidUntil, ?string $trialEnd): string
    {
        if ($status === 'SUSPENDED') {
            return 'canceled';
        }
        if ($status === 'EXPIRED') {
            return 'expired';
        }
        $horizon = $status === 'TRIAL' ? ($trialEnd ?: $paidUntil) : $paidUntil;
        if ($horizon !== null && substr($horizon, 0, 10) < gmdate('Y-m-d')) {
            return 'expired';
        }
        return $status === 'TRIAL' ? 'trialing' : 'active';
    }

    private static function daysUntil(?string $date): int
    {
        if ($date === null || $date === '') {
            return 0;
        }
        $day = substr($date, 0, 10);
        $difference = strtotime($day . 'T00:00:00Z') - strtotime(gmdate('Y-m-d') . 'T00:00:00Z');
        return $difference === false ? 0 : max(0, (int) ceil($difference / 86_400));
    }

    private static function updateTenant(Request $request, string $tenantId): ApiResult
    {
        if ($tenantId === '' || str_contains($tenantId, '/')) {
            throw new HttpError(404, 'tenant_not_found');
        }

        $pdo = self::fixtureMode() ? null : self::db();
        $user = AuthHandler::requireUser($request, $pdo);
        $role = Access::stringValue($user['role'] ?? null);
        $isPlatform = $role === 'platform_admin';
        if (!$isPlatform && !Permissions::can($role, 'tenant.manage')) {
            throw new HttpError(403, 'tenant_access_denied');
        }
        if (!$isPlatform && Access::stringValue($user['tenantId'] ?? null) !== $tenantId) {
            throw new HttpError(403, 'tenant_access_denied');
        }

        $body = self::body($request, 1_000_000);
        $keys = array_keys($body);
        if ($keys === [] || array_diff($keys, ['businessType', 'currency']) !== []) {
            throw new HttpError(400, 'unsupported_tenant_fields');
        }

        $fields = [];
        if (array_key_exists('businessType', $body)) {
            $businessType = $body['businessType'];
            if (!is_string($businessType)
                || !in_array($businessType, ['coffee_shop', 'restaurant', 'supermarket'], true)) {
                throw new HttpError(400, 'invalid_business_type');
            }
            $fields['business_type'] = $businessType;
        }
        if (array_key_exists('currency', $body)) {
            $currency = $body['currency'];
            if (!is_string($currency) || preg_match('/^[A-Z]{3}$/', $currency) !== 1) {
                throw new HttpError(400, 'invalid_currency');
            }
            $fields['currency'] = $currency;
        }

        if (self::fixtureMode()) {
            $tenants = self::fixtureTenants();
            $index = null;
            foreach ($tenants as $position => $tenant) {
                if (is_array($tenant) && Access::stringValue($tenant['id'] ?? null) === $tenantId) {
                    $index = $position;
                    break;
                }
            }
            if ($index === null) {
                throw new HttpError(404, 'tenant_not_found');
            }
            foreach ($fields as $column => $value) {
                $key = $column === 'business_type' ? 'businessType' : 'currency';
                $tenants[$index][$key] = $value;
            }
            self::writeLocalState('tenants.json', ['tenants' => $tenants]);
            return ApiResult::ok(['success' => true, 'tenant' => $tenants[$index]]);
        }

        if (!$isPlatform) {
            $statusStatement = $pdo->prepare('SELECT status, paid_until AS paidUntil FROM tenants WHERE id = ?');
            $statusStatement->execute([$tenantId]);
            $statusRow = $statusStatement->fetch(PDO::FETCH_ASSOC);
            $paidUntil = self::nullableString($statusRow['paidUntil'] ?? null);
            if (!is_array($statusRow)
                || !in_array(Access::stringValue($statusRow['status'] ?? null), ['ACTIVE', 'TRIAL'], true)
                || ($paidUntil !== null && $paidUntil < gmdate('Y-m-d'))) {
                throw new HttpError(403, 'tenant_not_active');
            }
        }

        $assignments = [];
        $values = [];
        foreach ($fields as $column => $value) {
            $assignments[] = $column . ' = ?';
            $values[] = $value;
        }
        $values[] = $tenantId;
        $update = $pdo->prepare('UPDATE tenants SET ' . implode(', ', $assignments) . ' WHERE id = ?');
        $update->execute($values);

        $statement = $pdo->prepare(self::TENANT_SELECT . ' WHERE t.id = ?');
        $statement->execute([$tenantId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!is_array($row)) {
            throw new HttpError(404, 'tenant_not_found');
        }

        self::audit(
            $pdo,
            Access::stringValue($user['id'] ?? null),
            'tenant.updated',
            'tenant',
            $tenantId,
            ['fields' => $keys]
        );
        return ApiResult::ok(['success' => true, 'tenant' => self::publicTenant($row)]);
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function publicTenant(array $row): array
    {
        $tenant = [
            'id' => Access::stringValue($row['id'] ?? null),
            'name' => Access::stringValue($row['name'] ?? null),
            'adminEmail' => Access::stringValue($row['adminEmail'] ?? null),
            'planId' => Access::stringValue($row['planId'] ?? null),
            'plan' => Access::stringValue($row['plan'] ?? null),
            'paidUntil' => Access::stringValue($row['paidUntil'] ?? null),
            'status' => Access::stringValue($row['status'] ?? null),
            'currency' => Access::stringValue($row['currency'] ?? null),
            'created' => substr(Access::stringValue($row['created'] ?? null), 0, 10),
            'organizationId' => Access::stringValue($row['organizationId'] ?? null),
            'isMultiBranch' => (int) ($row['isMultiBranch'] ?? 0) === 1,
            'geofenceRadiusMeters' => Access::integerValue($row['geofenceRadiusMeters'] ?? null) ?? 100,
            'requireLocationForShift' => (int) ($row['requireLocationForShift'] ?? 0) === 1,
            'businessType' => Access::stringValue($row['businessType'] ?? null) ?: 'coffee_shop'
        ];
        self::addTenantOptionalFields($tenant, $row);
        return $tenant;
    }

    /** @param array<string, mixed> $row @return array<string, mixed> */
    private static function redactedTenant(array $row): array
    {
        $tenant = [
            'id' => Access::stringValue($row['id'] ?? null),
            'name' => Access::stringValue($row['name'] ?? null),
            'adminEmail' => '',
            'planId' => '',
            'plan' => '',
            'paidUntil' => '',
            'status' => '',
            'currency' => Access::stringValue($row['currency'] ?? null),
            'created' => '',
            'organizationId' => Access::stringValue($row['organizationId'] ?? null),
            'isMultiBranch' => (int) ($row['isMultiBranch'] ?? 0) === 1,
            'geofenceRadiusMeters' => Access::integerValue($row['geofenceRadiusMeters'] ?? null) ?? 100,
            'requireLocationForShift' => (int) ($row['requireLocationForShift'] ?? 0) === 1,
            'businessType' => Access::stringValue($row['businessType'] ?? null) ?: 'coffee_shop'
        ];
        $city = trim(Access::stringValue($row['city'] ?? null));
        if ($city !== '') {
            $tenant['city'] = $city;
        }
        $welcome = self::decodeObject($row['welcomeJson'] ?? null);
        if ($welcome !== []) {
            $tenant['welcome'] = $welcome;
        }
        return $tenant;
    }

    /** @param array<string, mixed> $tenant @return array<string, mixed> */
    private static function redactFixtureTenant(array $tenant): array
    {
        $redacted = [
            'id' => Access::stringValue($tenant['id'] ?? null),
            'name' => Access::stringValue($tenant['name'] ?? null),
            'adminEmail' => '',
            'planId' => '',
            'plan' => '',
            'paidUntil' => '',
            'status' => '',
            'currency' => Access::stringValue($tenant['currency'] ?? null),
            'created' => '',
            'organizationId' => Access::stringValue($tenant['organizationId'] ?? null),
            'isMultiBranch' => (bool) ($tenant['isMultiBranch'] ?? false),
            'businessType' => Access::stringValue($tenant['businessType'] ?? null) ?: 'coffee_shop'
        ];
        $city = trim(Access::stringValue($tenant['city'] ?? null));
        if ($city !== '') {
            $redacted['city'] = $city;
        }
        return $redacted;
    }

    /** @param array<string, mixed> $tenant @param array<string, mixed> $row */
    private static function addTenantOptionalFields(array &$tenant, array $row): void
    {
        foreach (['adminPhone', 'city'] as $key) {
            $value = trim(Access::stringValue($row[$key] ?? null));
            if ($value !== '') {
                $tenant[$key] = $value;
            }
        }
        $welcome = self::decodeObject($row['welcomeJson'] ?? null);
        if ($welcome !== []) {
            $tenant['welcome'] = $welcome;
        }
        foreach (['trialStart', 'trialEnd'] as $key) {
            $value = self::nullableString($row[$key] ?? null);
            if ($value !== null) {
                $tenant[$key] = $value;
            }
        }
        foreach (['locationLat', 'locationLng'] as $key) {
            $value = $row[$key] ?? null;
            if ($value !== null && $value !== '') {
                $tenant[$key] = (float) $value;
            }
        }
    }

    /** @return array<string, mixed> */
    private static function body(Request $request, int $maximum): array
    {
        if (strlen($request->rawBody) > $maximum) {
            throw new HttpError(413, 'body_too_large');
        }
        if ($request->rawBody !== '' && $request->body === null) {
            throw new HttpError(400, 'invalid_json');
        }
        return $request->body ?? [];
    }

    private static function requireUser(Request $request): array
    {
        $pdo = self::fixtureMode() ? null : self::db();
        return AuthHandler::requireUser($request, $pdo);
    }

    /** @return array<string, mixed> */
    private static function requirePlatformUser(Request $request): array
    {
        $user = self::requireUser($request);
        if (($user['role'] ?? null) !== 'platform_admin') {
            throw new HttpError(403, 'action_not_allowed');
        }
        return $user;
    }

    private static function db(): PDO
    {
        return Access::requirePdo();
    }

    private static function fixtureMode(): bool
    {
        return Access::fixtureMode();
    }

    /** @return array<string, mixed> */
    private static function fixture(string $key): array
    {
        if (self::$fixtureCache === null) {
            $file = self::FIXTURE_FILE;
            if (!is_file($file)) {
                self::$fixtureCache = [];
            } else {
                try {
                    $decoded = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
                } catch (Throwable) {
                    $decoded = [];
                }
                self::$fixtureCache = is_array($decoded) ? $decoded : [];
            }
        }
        $value = self::$fixtureCache[$key] ?? null;
        return is_array($value) ? $value : [];
    }

    /** @return list<array<string, mixed>> */
    private static function fixturePlans(bool $publishedOnly = true): array
    {
        $plans = [];
        foreach (self::fixture('plans') as $plan) {
            if (is_array($plan) && (string) ($plan['id'] ?? '') !== '') {
                $plans[(string) $plan['id']] = $plan;
            }
        }

        $saved = self::readLocalState('plans.json');
        $overlay = is_array($saved['plans'] ?? null) ? $saved['plans'] : $saved;
        foreach (is_array($overlay) ? $overlay : [] as $plan) {
            if (is_array($plan) && (string) ($plan['id'] ?? '') !== '') {
                $plans[(string) $plan['id']] = $plan;
            }
        }

        $result = [];
        foreach ($plans as $plan) {
            if ($publishedOnly && ($plan['published'] ?? true) === false) {
                continue;
            }
            $result[] = $plan;
        }
        return $result;
    }

    /** @return list<array<string, mixed>> */
    private static function fixtureTenants(): array
    {
        // Mirror the database-backed behaviour of the account-scoped tenant
        // list: fixture tenants first, then saved tenant overlays, then the
        // tenant embedded in every locally registered account so a newly
        // created workspace is immediately reachable after sign-in.
        $tenants = [];
        foreach (self::fixture('tenants') as $tenant) {
            if (is_array($tenant) && (string) ($tenant['id'] ?? '') !== '') {
                $tenants[(string) $tenant['id']] = $tenant;
            }
        }

        $saved = self::readLocalState('tenants.json');
        $overlay = is_array($saved['tenants'] ?? null) ? $saved['tenants'] : $saved;
        foreach (is_array($overlay) ? $overlay : [] as $tenant) {
            if (is_array($tenant) && (string) ($tenant['id'] ?? '') !== '') {
                $tenants[(string) $tenant['id']] = $tenant;
            }
        }

        $auth = self::readLocalState('auth.json');
        $accounts = is_array($auth['users'] ?? null) ? $auth['users'] : [];
        foreach ($accounts as $account) {
            $tenant = is_array($account) ? ($account['tenant'] ?? null) : null;
            if (!is_array($tenant)) {
                continue;
            }
            $tenantId = (string) ($tenant['id'] ?? '');
            if ($tenantId !== '' && !isset($tenants[$tenantId])) {
                $tenants[$tenantId] = $tenant;
            }
        }

        return array_values($tenants);
    }

    /**
     * Fixture-mode plan access for a tenant created at runtime (registration).
     * Mirrors the database-backed tenant/plan join without inventing data.
     *
     * @return array<string, mixed>|null
     */
    private static function fixtureTenantAccess(string $tenantId): ?array
    {
        foreach (self::fixtureTenants() as $tenant) {
            if (Access::stringValue($tenant['id'] ?? null) !== $tenantId) {
                continue;
            }
            $planId = Access::stringValue($tenant['planId'] ?? null);
            if ($planId === '') {
                return null;
            }
            foreach (self::fixturePlans(false) as $plan) {
                if (!is_array($plan) || (string) ($plan['id'] ?? '') !== $planId) {
                    continue;
                }
                $features = is_array($plan['entitlements']['features'] ?? null)
                    ? $plan['entitlements']['features']
                    : [];
                $limits = is_array($plan['entitlements']['limits'] ?? null)
                    ? $plan['entitlements']['limits']
                    : [
                        'max_items' => (int) ($plan['maxItems'] ?? 150),
                        'max_employees' => (int) ($plan['maxEmployees'] ?? 3),
                        'max_branches' => (int) ($plan['maxBranches'] ?? 1),
                        'max_terminals' => (int) ($plan['maxTerminals'] ?? 2)
                    ];
                $paidUntil = Access::stringValue($tenant['paidUntil'] ?? null);
                $daysLeft = 0;
                if ($paidUntil !== '') {
                    $remaining = (int) floor((strtotime($paidUntil . ' 23:59:59 UTC') - time()) / 86400);
                    $daysLeft = max(0, $remaining);
                }
                $status = Access::stringValue($tenant['status'] ?? null);
                return [
                    'tenantId' => $tenantId,
                    'planId' => $planId,
                    'planName' => (string) ($plan['name'] ?? ''),
                    'status' => $status,
                    'billingStatus' => $status === 'TRIAL' ? 'trialing' : 'active',
                    'mode' => $status === 'TRIAL' ? 'trial' : 'full',
                    'trialStart' => null,
                    'trialEnd' => $paidUntil !== '' ? $paidUntil : null,
                    'paidUntil' => $paidUntil,
                    'daysLeft' => $daysLeft,
                    'grandfathered' => false,
                    'entitlements' => ['features' => $features, 'limits' => $limits],
                    'usage' => ['items' => 0, 'employees' => 0]
                ];
            }
            return null;
        }
        return null;
    }

    /** @return array<string, mixed> */
    private static function fixtureContentState(): array
    {
        $state = self::readLocalState('site-content.json');
        if ($state === []) {
            return ['content' => self::fixture('content'), 'version' => 1];
        }
        return $state;
    }

    /** @return array<string, mixed> */
    private static function readLocalState(string $name): array
    {
        $file = self::LOCAL_STATE_DIR . DIRECTORY_SEPARATOR . $name;
        if (!is_file($file)) {
            return [];
        }
        try {
            $decoded = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }

    /** @param array<string, mixed> $state */
    private static function writeLocalState(string $name, array $state): void
    {
        if (!is_dir(self::LOCAL_STATE_DIR)) {
            mkdir(self::LOCAL_STATE_DIR, 0775, true);
        }
        file_put_contents(
            self::LOCAL_STATE_DIR . DIRECTORY_SEPARATOR . $name,
            self::encodeJson($state),
            LOCK_EX
        );
    }

    /** @param array<string, mixed> $details */
    private static function audit(
        PDO $pdo,
        string $actorId,
        string $action,
        string $entityType,
        string $entityId,
        array $details
    ): void {
        $statement = $pdo->prepare(
            'INSERT INTO audit_events (id, tenant_id, actor_id, action, entity_type, entity_id, details_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $statement->execute([
            Ids::uuid(),
            $entityType === 'tenant' ? $entityId : null,
            $actorId,
            $action,
            $entityType,
            $entityId,
            self::encodeJson($details),
            self::nowIso()
        ]);
    }

    /** @return list<string> */
    private static function stringList(mixed $raw): array
    {
        $decoded = self::decodeObject($raw);
        if ($decoded === []) {
            $parsed = is_string($raw) ? json_decode($raw, true) : null;
            if (!is_array($parsed)) {
                return [];
            }
            $decoded = $parsed;
        }
        $values = [];
        foreach ($decoded as $item) {
            if (is_string($item)) {
                $values[] = $item;
            }
        }
        return $values;
    }

    /** @return array<string, int|float> */
    private static function termDiscounts(mixed $raw): array
    {
        $decoded = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : []);
        if (!is_array($decoded)) {
            return [];
        }
        $discounts = [];
        foreach ($decoded as $months => $value) {
            $term = filter_var($months, FILTER_VALIDATE_INT);
            if ($term === false || $term < 1 || $term > 1200) {
                continue;
            }
            if ((!is_int($value) && !is_float($value)) || $value < 0 || $value > 100) {
                continue;
            }
            $discounts[(string) $term] = $value;
        }
        return $discounts;
    }

    /** @return array<string, mixed> */
    private static function decodeObject(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (!is_string($raw) || $raw === '') {
            return [];
        }
        try {
            $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            return [];
        }
        return is_array($decoded) ? $decoded : [];
    }

    /** @param array<string, mixed> $value */
    private static function encodeJson(array $value): string
    {
        return json_encode(
            $value,
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE
        );
    }

    private static function nullableString(mixed $value): ?string
    {
        return $value === null ? null : Access::stringValue($value);
    }

    private static function nowIso(): string
    {
        return gmdate('Y-m-d\TH:i:s.v\Z');
    }
}
