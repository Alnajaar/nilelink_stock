<?php
declare(strict_types=1);

namespace NileLink\Security;

final class Password
{
    private const ITERATIONS = 600_000;
    private const LEGACY_ITERATIONS = 100_000;
    private const LENGTH = 64;
    private const SALT_PREFIX = 'pbkdf2-sha256$';

    /** @return array{hash: string, salt: string} */
    public static function hash(string $password, ?string $salt = null): array
    {
        $salt ??= self::SALT_PREFIX . self::ITERATIONS . '$' . self::randomToken(16);
        [$saltValue, $iterations] = self::saltParameters($salt);
        return [
            'hash' => hash_pbkdf2('sha256', $password, $saltValue, $iterations, self::LENGTH),
            'salt' => $salt
        ];
    }

    public static function verify(string $password, string $salt, string $expected): bool
    {
        return Hmac::equals(self::hash($password, $salt)['hash'], $expected);
    }

    public static function needsRehash(string $salt): bool
    {
        [, $iterations] = self::saltParameters($salt);
        return $iterations < self::ITERATIONS;
    }

    /** @return array{string, int} */
    private static function saltParameters(string $salt): array
    {
        if (preg_match('/^pbkdf2-sha256\$(\d+)\$(.+)$/', $salt, $matches) === 1) {
            $iterations = (int) $matches[1];
            if ($iterations >= self::LEGACY_ITERATIONS && $iterations <= self::ITERATIONS) {
                return [$matches[2], $iterations];
            }
        }
        return [$salt, self::LEGACY_ITERATIONS];
    }

    public static function randomToken(int $bytes = 32): string
    {
        return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '=');
    }
}
