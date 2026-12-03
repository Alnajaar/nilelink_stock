<?php
declare(strict_types=1);

namespace NileLink\Security;

final class Password
{
    private const ITERATIONS = 100_000;
    private const LENGTH = 64;

    /** @return array{hash: string, salt: string} */
    public static function hash(string $password, ?string $salt = null): array
    {
        $salt ??= self::randomToken(16);
        return [
            'hash' => hash_pbkdf2('sha256', $password, $salt, self::ITERATIONS, self::LENGTH),
            'salt' => $salt
        ];
    }

    public static function verify(string $password, string $salt, string $expected): bool
    {
        return Hmac::equals(self::hash($password, $salt)['hash'], $expected);
    }

    public static function randomToken(int $bytes = 32): string
    {
        return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
    }
}
