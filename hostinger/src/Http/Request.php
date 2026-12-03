<?php
declare(strict_types=1);

namespace NileLink\Http;

final class Request
{
    public string $method;
    public string $path;
    /** @var array<string, string> */
    public array $query;
    /** @var array<string, string> */
    public array $headers;
    public string $rawBody;
    /** @var array<string, mixed>|null */
    public ?array $body;

    /** @param array<string, string> $query @param array<string, string> $headers */
    private function __construct(string $method, string $path, array $query, array $headers, string $rawBody, ?array $body)
    {
        $this->method = $method;
        $this->path = $path;
        $this->query = $query;
        $this->headers = $headers;
        $this->rawBody = $rawBody;
        $this->body = $body;
    }

    public static function fromGlobals(): self
    {
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
        $path = parse_url($uri, PHP_URL_PATH);
        $path = is_string($path) && $path !== '' ? $path : '/';

        $query = [];
        $queryString = parse_url($uri, PHP_URL_QUERY);
        if (is_string($queryString) && $queryString !== '') {
            parse_str($queryString, $parsed);
            if (is_array($parsed)) {
                foreach ($parsed as $key => $value) {
                    if (is_scalar($value)) {
                        $query[(string) $key] = (string) $value;
                    }
                }
            }
        }

        $headers = [];
        if (function_exists('getallheaders')) {
            foreach (getallheaders() as $key => $value) {
                $headers[strtolower((string) $key)] = (string) $value;
            }
        } else {
            foreach ($_SERVER as $key => $value) {
                if (!str_starts_with((string) $key, 'HTTP_')) {
                    continue;
                }
                $name = strtolower(str_replace('_', '-', substr((string) $key, 5)));
                $headers[$name] = (string) $value;
            }
        }

        $rawBody = file_get_contents('php://input');
        $rawBody = $rawBody === false ? '' : $rawBody;

        $body = null;
        if ($rawBody !== '' && str_contains(strtolower($headers['content-type'] ?? ''), 'application/json')) {
            $decoded = json_decode($rawBody, true);
            if (is_array($decoded)) {
                $body = $decoded;
            }
        }

        return new self($method, $path, $query, $headers, $rawBody, $body);
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    /** @return array<string, mixed> */
    public function jsonBody(): array
    {
        return $this->body ?? [];
    }
}
