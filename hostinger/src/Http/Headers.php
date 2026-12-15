<?php
declare(strict_types=1);

namespace NileLink\Http;

final class Headers
{
    public const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://accounts.google.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://challenges.cloudflare.com https://accounts.google.com https://static.cloudflareinsights.com; frame-src https://challenges.cloudflare.com https://accounts.google.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";

    public const PERMISSIONS_POLICY = 'camera=(self), microphone=(), geolocation=(self), payment=(), usb=()';

    public static function send(): void
    {
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: same-origin');
        header('Permissions-Policy: ' . self::PERMISSIONS_POLICY);
        header('Content-Security-Policy: ' . self::CSP);

        if (self::isHttps()) {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains; preload');
        }
    }

    public static function sendStatic(string $path): void
    {
        if (str_starts_with($path, '/assets/')) {
            header('Cache-Control: public, max-age=31536000, immutable');
            return;
        }

        if ($path === '/sw.js') {
            header('Cache-Control: no-cache, no-store, must-revalidate');
            header('Service-Worker-Allowed: /');
            return;
        }

        if ($path === '/manifest.json' || $path === '/manifest.ar.json' || $path === '/manifest.webmanifest') {
            header('Cache-Control: public, max-age=3600');
            return;
        }

        header('Cache-Control: no-cache, must-revalidate');
    }

    public static function isHttps(): bool
    {
        if (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off') {
            return true;
        }

        return strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    }
}
