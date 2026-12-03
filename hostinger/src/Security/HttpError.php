<?php
declare(strict_types=1);

namespace NileLink\Security;

use RuntimeException;

final class HttpError extends RuntimeException
{
    /** @param array<string, mixed> $values */
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        public readonly array $values = []
    ) {
        parent::__construct($errorCode, $status);
    }
}
