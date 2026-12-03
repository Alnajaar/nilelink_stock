<?php
declare(strict_types=1);

function optionValue(array $arguments, string $name, string $default = ''): string
{
    foreach ($arguments as $argument) {
        if (str_starts_with($argument, '--' . $name . '=')) {
            return substr($argument, strlen($name) + 3);
        }
    }
    return $default;
}

$baseUrl = rtrim(optionValue($argv, 'url', 'http://127.0.0.1:8787'), '/');

/** @return array{status: int, headers: array<string, string>, body: string} */
function request(string $url, string $method = 'GET'): array
{
    $handle = curl_init($url);
    if ($handle === false) {
        throw new RuntimeException('Unable to initialize HTTP client.');
    }

    $headers = [];
    curl_setopt_array($handle, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HEADERFUNCTION => static function ($handle, string $header) use (&$headers): int {
            $length = strlen($header);
            $position = strpos($header, ':');
            if ($position !== false) {
                $headers[strtolower(trim(substr($header, 0, $position)))] = trim(substr($header, $position + 1));
            }
            return $length;
        },
        CURLOPT_TIMEOUT => 10
    ]);

    $body = curl_exec($handle);
    if ($body === false) {
        $error = curl_error($handle);
        curl_close($handle);
        throw new RuntimeException('HTTP request failed: ' . $error);
    }

    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    curl_close($handle);
    return ['status' => $status, 'headers' => $headers, 'body' => $body];
}

$failures = [];
$check = static function (string $label, bool $condition) use (&$failures): void {
    echo ($condition ? 'PASS ' : 'FAIL ') . $label . PHP_EOL;
    if (!$condition) {
        $failures[] = $label;
    }
};

try {
    $health = request($baseUrl . '/api/health');
    $payload = json_decode($health['body'], true);
    $check('health is JSON', str_contains($health['headers']['content-type'] ?? '', 'application/json'));
    $check('health has a status', is_array($payload) && is_string($payload['status'] ?? null));
    $check('health status is allowed', is_array($payload) && in_array($payload['status'], ['ready', 'degraded'], true));

    $missing = request($baseUrl . '/api/definitely-not-a-route');
    $check('unknown API route is JSON 404', $missing['status'] === 404
        && str_contains($missing['headers']['content-type'] ?? '', 'application/json')
        && (json_decode($missing['body'], true)['error'] ?? '') === 'route_not_found');

    $preflight = request($baseUrl . '/api/health', 'OPTIONS');
    $check('OPTIONS is JSON 405', $preflight['status'] === 405
        && (json_decode($preflight['body'], true)['error'] ?? '') === 'cors_not_supported');

    $direct = request($baseUrl . '/api.php');
    $check('direct api.php is JSON 404', $direct['status'] === 404
        && (json_decode($direct['body'], true)['error'] ?? '') === 'route_not_found');

    $shell = request($baseUrl . '/');
    $check('SPA shell is served', $shell['status'] === 200
        && str_contains($shell['headers']['content-security-policy'] ?? '', "default-src 'self'")
        && str_contains($shell['headers']['permissions-policy'] ?? '', 'camera=(self)')
        && str_contains($shell['headers']['permissions-policy'] ?? '', 'geolocation=(self)'));

    $serviceWorker = request($baseUrl . '/sw.js');
    $check('service worker headers', $serviceWorker['status'] === 200
        && ($serviceWorker['headers']['service-worker-allowed'] ?? '') === '/');

    $manifest = request($baseUrl . '/manifest.json');
    $check('manifest is JSON', $manifest['status'] === 200
        && str_contains($manifest['headers']['content-type'] ?? '', 'json'));
} catch (Throwable $exception) {
    fwrite(STDERR, 'Smoke failed: ' . $exception->getMessage() . PHP_EOL);
    exit(1);
}

if ($failures !== []) {
    fwrite(STDERR, 'Smoke failed: ' . count($failures) . ' check(s) failed.' . PHP_EOL);
    exit(1);
}

echo 'Hostinger smoke passed at ' . $baseUrl . PHP_EOL;
exit(0);
