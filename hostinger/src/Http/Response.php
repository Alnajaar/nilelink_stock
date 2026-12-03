<?php
declare(strict_types=1);

namespace NileLink\Http;

final class Response
{
    /** @param array<string, mixed> $payload @param array<string, string> $headers */
    public static function json(array $payload, int $status = 200, array $headers = []): never
    {
        Headers::send();
        http_response_code($status);
        foreach ($headers as $name => $value) {
            header($name . ': ' . $value, false);
        }
        header('Content-Type: application/json; charset=utf-8');
        if (!array_key_exists('Cache-Control', $headers)) {
            header('Cache-Control: no-store');
        }

        $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        header('Content-Length: ' . strlen($body));
        echo $body;
        exit;
    }

    /** @param array<string, string> $headers */
    public static function html(string $markup, int $status = 200, array $headers = []): never
    {
        Headers::send();
        http_response_code($status);
        foreach ($headers as $name => $value) {
            header($name . ': ' . $value, false);
        }
        header('Content-Type: text/html; charset=utf-8');
        if (!array_key_exists('Cache-Control', $headers)) {
            header('Cache-Control: no-store');
        }

        header('Content-Length: ' . strlen($markup));
        echo $markup;
        exit;
    }
}
