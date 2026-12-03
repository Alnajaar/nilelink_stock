<?php
declare(strict_types=1);

namespace NileLink\Integration;

use NileLink\Security\HttpError;

/**
 * Small curl wrapper shared by the Resend, Turnstile and Google integrations.
 *
 * Responses are returned as data so callers can map provider failures to their
 * own stable API errors. No request or response contents are logged.
 */
final class CurlClient
{
    /**
     * @param array<string, string> $headers
     * @return array{status: int, body: string}
     */
    public static function request(
        string $method,
        string $url,
        array $headers = [],
        ?string $body = null,
        int $timeoutSeconds = 15
    ): array {
        $handle = curl_init($url);
        if ($handle === false) {
            throw new HttpError(503, 'upstream_unavailable');
        }

        $headerLines = [];
        foreach ($headers as $name => $value) {
            $headerLines[] = $name . ': ' . $value;
        }

        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => strtoupper($method),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => max(1, min(10, $timeoutSeconds)),
            CURLOPT_TIMEOUT => max(1, min(60, $timeoutSeconds)),
            CURLOPT_HTTPHEADER => $headerLines,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2
        ]);

        $response = curl_exec($handle);
        if ($response === false) {
            curl_close($handle);
            throw new HttpError(503, 'upstream_unavailable');
        }

        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        curl_close($handle);

        return ['status' => $status, 'body' => (string) $response];
    }

    /**
     * @param array<string, string> $headers
     * @return array{status: int, body: string}
     */
    public static function get(string $url, array $headers = [], int $timeoutSeconds = 15): array
    {
        return self::request('GET', $url, $headers, null, $timeoutSeconds);
    }

    /**
     * @param array<string, string|int|float|bool> $fields
     * @param array<string, string> $headers
     * @return array{status: int, body: string}
     */
    public static function postForm(string $url, array $fields, array $headers = [], int $timeoutSeconds = 15): array
    {
        $headers['Content-Type'] = 'application/x-www-form-urlencoded';
        return self::request('POST', $url, $headers, http_build_query($fields), $timeoutSeconds);
    }

    /**
     * @param array<string, mixed> $payload
     * @param array<string, string> $headers
     * @return array{status: int, body: string}
     */
    public static function postJson(string $url, array $payload, array $headers = [], int $timeoutSeconds = 15): array
    {
        $headers['Content-Type'] = 'application/json';
        $encoded = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        return self::request('POST', $url, $headers, $encoded, $timeoutSeconds);
    }
}
