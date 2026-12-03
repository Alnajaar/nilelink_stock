<?php
declare(strict_types=1);

namespace NileLink\Security;

final class Totp
{
    public static function verify(string $secret, string $code, int $window = 1): bool
    {
        if (!preg_match('/^\d{6}$/', $code)) {
            return false;
        }
        $key = self::base32Decode($secret);
        if ($key === '') {
            return false;
        }
        $step = (int) floor(time() / 30);
        for ($offset = -$window; $offset <= $window; $offset += 1) {
            $counter = $step + $offset;
            $binary = pack('N2', ($counter >> 32) & 0xffffffff, $counter & 0xffffffff);
            $hash = Hmac::sha1($key, $binary);
            $position = ord(substr($hash, -1)) & 0x0f;
            $truncated = substr($hash, $position * 2, 8);
            $value = ((hexdec($truncated) & 0x7fffffff) % 1_000_000);
            if (hash_equals(str_pad((string) $value, 6, '0', STR_PAD_LEFT), $code)) {
                return true;
            }
        }
        return false;
    }

    private static function base32Decode(string $secret): string
    {
        $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $secret = strtoupper(rtrim($secret, '='));
        $bits = '';
        foreach (str_split($secret) as $character) {
            $position = strpos($alphabet, $character);
            if ($position === false) {
                return '';
            }
            $bits .= str_pad(decbin($position), 5, '0', STR_PAD_LEFT);
        }
        $bytes = '';
        foreach (str_split($bits, 8) as $chunk) {
            if (strlen($chunk) === 8) {
                $bytes .= chr(bindec($chunk));
            }
        }
        return $bytes;
    }
}
