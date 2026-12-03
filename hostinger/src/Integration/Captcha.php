<?php
declare(strict_types=1);

namespace NileLink\Integration;

use NileLink\Config;
use NileLink\Http\Request;
use NileLink\Security\HttpError;
use Throwable;

/** Cloudflare Turnstile verification for registration. */
final class Captcha
{
    private const SITE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

    public static function verifyRegistration(Request $request, mixed $token): void
    {
        $secret = Config::get('TURNSTILE_SECRET_KEY');
        if ($secret === '') {
            if (Config::devAuthBypassEnabled()) {
                return;
            }
            throw new HttpError(503, 'verification_unavailable');
        }

        if (!is_string($token) || strlen($token) < 10 || strlen($token) > 2048) {
            throw new HttpError(400, 'verification_required');
        }

        $fields = ['secret' => $secret, 'response' => $token];
        $remoteIp = self::clientIp($request);
        if ($remoteIp !== null) {
            $fields['remoteip'] = $remoteIp;
        }

        try {
            $response = CurlClient::postForm(self::SITE_VERIFY_URL, $fields, [], 10);
        } catch (Throwable) {
            throw new HttpError(503, 'verification_unavailable');
        }

        if ($response['status'] < 200 || $response['status'] >= 300) {
            throw new HttpError(503, 'verification_unavailable');
        }

        try {
            $result = json_decode($response['body'], true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable) {
            throw new HttpError(400, 'invalid_verification');
        }
        if (!is_array($result)) {
            throw new HttpError(400, 'invalid_verification');
        }

        $expectedHost = strtolower((string) ($request->header('host') ?? ''));
        $expectedHost = preg_replace('/:\d+$/', '', $expectedHost) ?? '';
        $actualHost = strtolower((string) ($result['hostname'] ?? ''));
        if (($result['success'] ?? false) !== true
            || ($expectedHost !== '' && $actualHost !== $expectedHost)
            || ($result['action'] ?? null) !== 'register') {
            throw new HttpError(400, 'invalid_verification');
        }
    }

    /**
     * CF-Connecting-IP is only used when the deployment explicitly opts in.
     * The opt-in is a local config value, never a client-supplied header.
     */
    private static function clientIp(Request $request): ?string
    {
        if (self::trustCfConnectingIp()) {
            $forwarded = $request->header('cf-connecting-ip');
            if ($forwarded !== null && filter_var($forwarded, FILTER_VALIDATE_IP) !== false) {
                return $forwarded;
            }
        }

        $remote = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
        return $remote !== '' && filter_var($remote, FILTER_VALIDATE_IP) !== false ? $remote : null;
    }

    private static function trustCfConnectingIp(): bool
    {
        return Config::get('TRUST_CF_CONNECTING_IP') === '1'
            || getenv('TRUST_CF_CONNECTING_IP') === '1';
    }
}
