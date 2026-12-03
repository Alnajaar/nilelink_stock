<?php
declare(strict_types=1);

require __DIR__ . '/../config/bootstrap.php';

$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
$path = parse_url($uri, PHP_URL_PATH);
$path = is_string($path) && $path !== '' ? $path : '/';

if (str_starts_with($path, '/api')) {
    // Local-only E2E hooks. These live in the dev router so they are never
    // compiled into the Hostinger deploy bundle.
    if (\NileLink\Config::get('HOSTINGER_E2E_MODE') === '1') {
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $fixtureFile = __DIR__ . '/../tests/fixtures/e2e-fixtures.json';
        $fixtures = is_file($fixtureFile)
            ? json_decode((string) file_get_contents($fixtureFile), true)
            : [];
        $fixtures = is_array($fixtures) ? $fixtures : [];
        $fixture = static fn(string $key): array => is_array($fixtures[$key] ?? null) ? $fixtures[$key] : [];

        $sessionRole = isset($_COOKIE['nilelink_e2e_session'])
            ? (string) $_COOKIE['nilelink_e2e_session']
            : null;
        $sessionUserFor = static function (string $roleKey) use ($fixture): ?array {
            $users = $fixture('users');
            $user = $users[$roleKey] ?? null;
            if (!is_array($user)) {
                return null;
            }
            return [
                'id' => (string) ($user['id'] ?? ''),
                'email' => (string) ($user['email'] ?? ''),
                'name' => (string) ($user['name'] ?? ''),
                'role' => (string) ($user['role'] ?? ''),
                'tenantId' => $roleKey === 'platform_admin' ? null : 'nile-flagship',
                'emailVerified' => true
            ];
        };
        $sessionUser = $sessionRole !== null ? $sessionUserFor($sessionRole) : null;
        $defaultPreferences = ['language' => 'en', 'numerals' => 'latn', 'calendar' => 'gregory'];
        $readBody = static function (): array {
            $body = json_decode((string) file_get_contents('php://input'), true);
            return is_array($body) ? $body : [];
        };
        $setSessionCookie = static function (string $roleKey): void {
            setcookie('nilelink_e2e_session', $roleKey, [
                'expires' => time() + 86_400,
                'path' => '/',
                'httponly' => true,
                'samesite' => 'Lax'
            ]);
        };
        $signedSessionPresent = isset($_COOKIE['nl_session'])
            && str_starts_with((string) $_COOKIE['nl_session'], 'v2.');

        $localStateDir = __DIR__ . '/../.local-db';
        $tenantStateFile = $localStateDir . '/tenants.json';
        $readTenantState = static function () use ($tenantStateFile): array {
            $saved = is_file($tenantStateFile)
                ? json_decode((string) file_get_contents($tenantStateFile), true)
                : [];
            $tenants = is_array($saved) ? ($saved['tenants'] ?? $saved) : [];
            return is_array($tenants) ? $tenants : [];
        };
        $effectiveTenants = static function () use ($fixture, $readTenantState): array {
            $tenants = array_values($fixture('tenants'));
            foreach ($readTenantState() as $tenant) {
                if (!is_array($tenant)) {
                    continue;
                }
                $tenantId = (string) ($tenant['id'] ?? '');
                if ($tenantId === '') {
                    continue;
                }
                $replaced = false;
                foreach ($tenants as $index => $existing) {
                    if (is_array($existing) && (string) ($existing['id'] ?? '') === $tenantId) {
                        $tenants[$index] = $tenant;
                        $replaced = true;
                        break;
                    }
                }
                if (!$replaced) {
                    $tenants[] = $tenant;
                }
            }
            return array_values($tenants);
        };

        if ($path === '/api/e2e/pos/reset' && $method === 'POST') {
            $body = $readBody();
            $registerOpen = ($body['registerOpen'] ?? true) !== false;
            if (class_exists('\\NileLink\\Pos\\LocalState')) {
                \NileLink\Pos\LocalState::reset($registerOpen);
            }
            if (class_exists('\\NileLink\\Workforce\\LocalState')) {
                \NileLink\Workforce\LocalState::reset();
            }
            if (class_exists('\\NileLink\\Inventory\\FixtureStore')) {
                \NileLink\Inventory\FixtureStore::resetOverlay($fixtureFile);
            }
            if (is_file($tenantStateFile)) {
                unlink($tenantStateFile);
            }
            \NileLink\Http\Response::json(['success' => true, 'registerOpen' => $registerOpen]);
        }

        if ($path === '/api/e2e/mail' && $method === 'GET') {
            $store = __DIR__ . '/../.local-db/mail.json';
            $messages = is_file($store) ? json_decode((string) file_get_contents($store), true) : [];
            $messages = is_array($messages) ? $messages : [];
            $to = strtolower((string) ($_GET['to'] ?? ''));
            $emails = array_values(array_filter(
                $messages,
                static fn($message): bool => is_array($message)
                    && strtolower((string) ($message['to'] ?? '')) === $to
            ));
            \NileLink\Http\Response::json(['emails' => $emails]);
        }

        if ($path === '/api/auth/pin' && $method === 'POST') {
            $body = $readBody();
            $pos = $fixture('pos');
            $tenantId = (string) ($body['tenantId'] ?? '');
            if ($tenantId === '' || $tenantId !== (string) ($pos['tenantId'] ?? '')) {
                \NileLink\Http\Response::json(['error' => 'invalid_tenant'], 400);
            }
            $pin = (string) ($body['pin'] ?? '');
            $pins = is_array($pos['pins'] ?? null) ? $pos['pins'] : [];
            $roleKey = null;
            foreach ($pins as $candidateRole => $candidatePin) {
                if ($pin !== '' && hash_equals((string) $candidatePin, $pin)) {
                    $roleKey = (string) $candidateRole;
                    if ($roleKey === 'employeeB') {
                        $roleKey = 'employee';
                    }
                    break;
                }
            }
            $user = $roleKey !== null ? $sessionUserFor($roleKey) : null;
            if ($user === null) {
                \NileLink\Http\Response::json(['error' => 'pin_incorrect'], 401);
            }
            $setSessionCookie((string) $roleKey);
            \NileLink\Http\Response::json(['user' => $user]);
        }

        if ($path === '/api/e2e/session' && $method === 'POST') {
            $body = $readBody();
            $roleKey = isset($body['role']) ? (string) $body['role'] : '';
            $user = $sessionUserFor($roleKey);
            if ($user === null) {
                \NileLink\Http\Response::json(['error' => 'unknown_role'], 400);
            }
            $setSessionCookie($roleKey);
            \NileLink\Http\Response::json(['user' => $user]);
        }

        if ($path === '/api/auth/me' && $method === 'GET' && !$signedSessionPresent) {
            if ($sessionUser === null) {
                \NileLink\Http\Response::json(['error' => 'authentication_required'], 401);
            }
            \NileLink\Http\Response::json(['user' => $sessionUser]);
        }

        foreach (['/api/auth/logout', '/api/auth/signout'] as $logoutPath) {
            if ($path === $logoutPath && $method === 'POST') {
                setcookie('nilelink_e2e_session', '', [
                    'expires' => time() - 3600,
                    'path' => '/',
                    'httponly' => true,
                    'samesite' => 'Lax'
                ]);
                \NileLink\Http\Response::json(['success' => true]);
            }
        }

        if ($path === '/api/me/preferences' && $method === 'GET') {
            if ($sessionRole === null) {
                \NileLink\Http\Response::json(['error' => 'authentication_required'], 401);
            }
            $store = __DIR__ . '/../.local-db/preferences.json';
            $saved = is_file($store) ? json_decode((string) file_get_contents($store), true) : [];
            $saved = is_array($saved) ? $saved : [];
            $preferences = $saved[$sessionRole] ?? $defaultPreferences;
            \NileLink\Http\Response::json(['preferences' => is_array($preferences) ? $preferences : $defaultPreferences]);
        }

        if ($path === '/api/me/preferences' && $method === 'PUT') {
            if ($sessionRole === null) {
                \NileLink\Http\Response::json(['error' => 'authentication_required'], 401);
            }
            $body = json_decode((string) file_get_contents('php://input'), true);
            $body = is_array($body) ? $body : [];
            $preferences = [
                'language' => ($body['language'] ?? '') === 'ar' ? 'ar' : 'en',
                'numerals' => ($body['numerals'] ?? '') === 'arab' ? 'arab' : 'latn',
                'calendar' => ($body['calendar'] ?? '') === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
            ];
            $directory = __DIR__ . '/../.local-db';
            if (!is_dir($directory)) {
                mkdir($directory, 0777, true);
            }
            $store = $directory . '/preferences.json';
            $saved = is_file($store) ? json_decode((string) file_get_contents($store), true) : [];
            $saved = is_array($saved) ? $saved : [];
            $saved[$sessionRole] = $preferences;
            file_put_contents($store, json_encode($saved), LOCK_EX);
            \NileLink\Http\Response::json(['preferences' => $preferences]);
        }

        if ($path === '/api/auth/config' && $method === 'GET') {
            \NileLink\Http\Response::json(['turnstileSiteKey' => null, 'googleClientId' => null]);
        }

        if ($path === '/api/plans' && $method === 'GET') {
            \NileLink\Http\Response::json(['plans' => $fixture('plans')]);
        }

        if ($path === '/api/content' && $method === 'GET') {
            \NileLink\Http\Response::json(['content' => $fixture('content')]);
        }

        // The built app is not in Vite DEV mode, so it cannot seed a terminal
        // from localStorage. Shared workspace links use this public lookup, and
        // the committed fixture ids are intentionally not UUIDs.
        if ($path === '/api/tenant/lookup' && $method === 'GET') {
            $tenantId = (string) ($_GET['tenantId'] ?? '');
            foreach ($effectiveTenants() as $tenant) {
                if ((string) ($tenant['id'] ?? '') !== $tenantId) {
                    continue;
                }
                $lookup = [
                    'id' => $tenantId,
                    'name' => (string) ($tenant['name'] ?? ''),
                    'plan' => (string) ($tenant['plan'] ?? ''),
                    'planId' => (string) ($tenant['planId'] ?? ''),
                    'paidUntil' => (string) ($tenant['paidUntil'] ?? ''),
                    'status' => (string) ($tenant['status'] ?? ''),
                    'currency' => (string) ($tenant['currency'] ?? ''),
                    'created' => (string) ($tenant['created'] ?? ''),
                    'organizationId' => (string) ($tenant['organizationId'] ?? ''),
                    'isMultiBranch' => ($tenant['isMultiBranch'] ?? false) === true,
                    'businessType' => (string) ($tenant['businessType'] ?? 'coffee_shop')
                ];
                if (trim((string) ($tenant['city'] ?? '')) !== '') {
                    $lookup['city'] = (string) $tenant['city'];
                }
                \NileLink\Http\Response::json(['success' => true, 'tenant' => $lookup]);
            }
            \NileLink\Http\Response::json(['error' => 'workspace_not_found'], 404);
        }

        if ($path === '/api/tenants' && $method === 'GET' && !$signedSessionPresent) {
            \NileLink\Http\Response::json(['success' => true, 'tenants' => $effectiveTenants()]);
        }

        if ($method === 'PUT' && preg_match('#^/api/tenants/([^/]+)$#', $path, $matches) === 1) {
            $tenantId = rawurldecode((string) $matches[1]);
            $body = $readBody();
            if (array_diff(array_keys($body), ['businessType', 'currency']) !== []) {
                \NileLink\Http\Response::json(['error' => 'unsupported_tenant_fields'], 400);
            }
            $tenants = $effectiveTenants();
            $index = null;
            foreach ($tenants as $position => $tenant) {
                if (is_array($tenant) && (string) ($tenant['id'] ?? '') === $tenantId) {
                    $index = $position;
                    break;
                }
            }
            if ($index === null) {
                \NileLink\Http\Response::json(['error' => 'tenant_not_found'], 404);
            }
            if (array_key_exists('businessType', $body)) {
                $businessType = (string) $body['businessType'];
                if (!in_array($businessType, ['coffee_shop', 'restaurant', 'supermarket'], true)) {
                    \NileLink\Http\Response::json(['error' => 'invalid_business_type'], 400);
                }
                $tenants[$index]['businessType'] = $businessType;
            }
            if (array_key_exists('currency', $body)) {
                $currency = (string) $body['currency'];
                if (preg_match('/^[A-Z]{3}$/', $currency) !== 1) {
                    \NileLink\Http\Response::json(['error' => 'invalid_currency'], 400);
                }
                $tenants[$index]['currency'] = $currency;
            }
            if (!is_dir($localStateDir)) {
                mkdir($localStateDir, 0777, true);
            }
            file_put_contents($tenantStateFile, json_encode(['tenants' => $tenants]), LOCK_EX);
            \NileLink\Http\Response::json(['success' => true, 'tenant' => $tenants[$index]]);
        }

        if ($path === '/api/inventory' && $method === 'GET') {
            \NileLink\Http\Response::json(['items' => $fixture('inventory')]);
        }

        if ($path === '/api/workforce/employees' && $method === 'GET') {
            \NileLink\Http\Response::json(['employees' => $fixture('employees')]);
        }

        if ($path === '/api/suppliers' && $method === 'GET') {
            \NileLink\Http\Response::json(['suppliers' => $fixture('suppliers')]);
        }

        if ($path === '/api/tenant/entitlements' && $method === 'GET') {
            \NileLink\Http\Response::json(['entitlements' => $fixture('entitlements')]);
        }
    }

    require __DIR__ . '/../api.php';
    return true;
}

if (\NileLink\Config::get('HOSTINGER_E2E_MODE') === '1' && $path === '/sw.js') {
    // Match the existing E2E server: a no-op worker avoids service-worker
    // fetches that prevent `networkidle` from settling in local tests.
    \NileLink\Http\Headers::send();
    \NileLink\Http\Headers::sendStatic('/sw.js');
    header('Content-Type: application/javascript; charset=utf-8');
    echo 'self.addEventListener("install", () => self.skipWaiting());' . "\n";
    echo 'self.addEventListener("activate", () => self.clients.claim());' . "\n";
    return true;
}

$root = realpath(__DIR__ . '/../../dist');
if ($root === false) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'dist/ is missing. Run npm run build first.';
    return true;
}

$requested = realpath($root . $path);
$isFile = $requested !== false && str_starts_with($requested, $root . DIRECTORY_SEPARATOR) && is_file($requested);

\NileLink\Http\Headers::send();

if ($isFile) {
    \NileLink\Http\Headers::sendStatic($path);

    $mimeTypes = [
        'css' => 'text/css; charset=utf-8',
        'html' => 'text/html; charset=utf-8',
        'ico' => 'image/x-icon',
        'js' => 'application/javascript; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'map' => 'application/json; charset=utf-8',
        'mjs' => 'application/javascript; charset=utf-8',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'svg' => 'image/svg+xml',
        'txt' => 'text/plain; charset=utf-8',
        'webmanifest' => 'application/manifest+json',
        'webp' => 'image/webp',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2'
    ];
    $extension = strtolower(pathinfo($requested, PATHINFO_EXTENSION));
    $mime = $mimeTypes[$extension] ?? mime_content_type($requested);
    header('Content-Type: ' . ($mime === false ? 'application/octet-stream' : $mime));
    readfile($requested);
    return true;
}

$index = $root . DIRECTORY_SEPARATOR . 'index.html';
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache, must-revalidate');

if (\NileLink\Config::get('HOSTINGER_E2E_MODE') === '1') {
    // Sandboxed E2E runs have no reliable outbound access to Google Fonts.
    // Dropping only the remote font links keeps `networkidle` deterministic.
    $html = (string) file_get_contents($index);
    $html = preg_replace('/\\s*<link[^>]*fonts\\.googleapis\\.com[^>]*>/i', '', $html) ?? $html;
    echo $html;
} else {
    readfile($index);
}
return true;
