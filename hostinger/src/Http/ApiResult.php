<?php
declare(strict_types=1);

namespace NileLink\Http;

final class ApiResult
{
    /** @param array<string, mixed> $payload @param array<string, string> $headers */
    public function __construct(
        public readonly array $payload,
        public readonly int $status = 200,
        public readonly array $headers = []
    ) {
    }

    /** @param array<string, mixed> $payload @param array<string, string> $headers */
    public static function ok(array $payload = [], int $status = 200, array $headers = []): self
    {
        return new self($payload, $status, $headers);
    }

    /** @param array<string, mixed> $values @param array<string, string> $headers */
    public static function error(int $status, string $code, array $values = [], array $headers = []): self
    {
        $payload = ['error' => $code];
        if ($values !== []) {
            $payload['values'] = $values;
        }
        return new self($payload, $status, $headers);
    }
}
