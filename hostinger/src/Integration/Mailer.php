<?php
declare(strict_types=1);

namespace NileLink\Integration;

use NileLink\Config;

/**
 * Transactional mail using Resend only.
 *
 * In local E2E mode without a Resend key, messages are appended to
 * hostinger/.local-db/mail.json so the development router can expose them to
 * browser tests. The capture file contains message content only, never the
 * Resend API key or any other configuration secret.
 */
final class Mailer
{
    private const RESEND_ENDPOINT = 'https://api.resend.com/emails';

    /** @param array{to: string, subject: string, html: string, text: string, from?: string} $message */
    public static function send(array $message): array
    {
        $to = trim((string) ($message['to'] ?? ''));
        $subject = (string) ($message['subject'] ?? '');
        $html = (string) ($message['html'] ?? '');
        $text = (string) ($message['text'] ?? '');

        if ($to === '' || $subject === '') {
            return ['sent' => false, 'error' => 'invalid_message'];
        }

        $apiKey = Config::get('RESEND_API_KEY');
        $from = trim((string) ($message['from'] ?? Config::get('MAIL_FROM')));

        if ($apiKey !== '' && $from !== '') {
            try {
                $response = CurlClient::postJson(
                    self::RESEND_ENDPOINT,
                    [
                        'from' => $from,
                        'to' => [$to],
                        'subject' => $subject,
                        'html' => $html,
                        'text' => $text
                    ],
                    ['Authorization' => 'Bearer ' . $apiKey],
                    20
                );
            } catch (\Throwable) {
                return ['sent' => false, 'provider' => 'resend', 'error' => 'email_send_failed'];
            }

            if ($response['status'] < 200 || $response['status'] >= 300) {
                return [
                    'sent' => false,
                    'provider' => 'resend',
                    'error' => 'resend_status_' . $response['status']
                ];
            }
            return ['sent' => true, 'provider' => 'resend'];
        }

        if (self::captureEnabled()) {
            self::capture([
                'to' => $to,
                'subject' => $subject,
                'body' => $text,
                'html' => $html,
                'text' => $text,
                'from' => $from,
                'sentAt' => gmdate('Y-m-d\TH:i:s.v\Z')
            ]);
            return ['sent' => true, 'provider' => 'capture'];
        }

        return ['sent' => false, 'error' => 'email_not_configured'];
    }

    public static function deliveryConfigured(): bool
    {
        if (Config::has('RESEND_API_KEY') && Config::has('MAIL_FROM')) {
            return true;
        }
        return self::captureEnabled();
    }

    public static function realProviderConfigured(): bool
    {
        return Config::has('RESEND_API_KEY') && Config::has('MAIL_FROM');
    }

    public static function verificationEmail(
        string $to,
        string $name,
        string $link,
        string $businessName,
        string $language = 'en'
    ): array {
        $arabic = $language === 'ar';
        $greeting = $arabic ? "مرحبًا {$name}،" : "Hi {$name},";
        $subject = $arabic ? 'تأكيد بريدك الإلكتروني' : 'Verify your email address';
        $message = $arabic
            ? "تم إنشاء مساحة عمل {$businessName}. أكد بريدك الإلكتروني لتفعيل الفترة التجريبية."
            : "Your {$businessName} workspace is ready. Confirm your email address to activate the trial.";
        $button = $arabic ? 'تأكيد البريد الإلكتروني' : 'Verify email';
        $text = implode("\n", [$greeting, '', $message, '', "{$button}: {$link}", '', $link]);
        $direction = $arabic ? 'rtl' : 'ltr';
        $html = '<!doctype html><html lang="' . ($arabic ? 'ar' : 'en') . '" dir="' . $direction . '">'
            . '<body style="margin:0;background:#0f172a;color:#e2e8f0;font-family:Segoe UI,Arial,sans-serif">'
            . '<div style="max-width:560px;margin:0 auto;padding:32px 24px">'
            . '<div style="font-size:20px;font-weight:800;color:#f59e0b">NileLink Stock</div>'
            . '<h1>' . self::escape($subject) . '</h1>'
            . '<p>' . self::escape($greeting) . '</p>'
            . '<p>' . self::escape($message) . '</p>'
            . '<p><a href="' . self::escape($link) . '" style="background:#f59e0b;color:#0f172a;padding:12px 22px;border-radius:12px">'
            . self::escape($button) . '</a></p>'
            . '<p>' . self::escape($link) . '</p>'
            . '</div></body></html>';

        return ['to' => $to, 'subject' => $subject, 'html' => $html, 'text' => $text];
    }

    public static function passwordResetEmail(
        string $to,
        string $name,
        string $link,
        string $businessName
    ): array {
        $subject = 'Reset your NileLink Stock password';
        $message = "A password reset was requested for your {$businessName} account.";
        $text = implode("\n", ["Hi {$name},", '', $message, '', "Reset your password: {$link}", '', $link]);
        $html = '<!doctype html><html lang="en"><body style="margin:0;background:#0f172a;color:#e2e8f0;font-family:Segoe UI,Arial,sans-serif">'
            . '<div style="max-width:560px;margin:0 auto;padding:32px 24px">'
            . '<div style="font-size:20px;font-weight:800;color:#f59e0b">NileLink Stock</div>'
            . '<h1>' . self::escape($subject) . '</h1>'
            . '<p>' . self::escape('Hi ' . $name . ',') . '</p>'
            . '<p>' . self::escape($message) . '</p>'
            . '<p><a href="' . self::escape($link) . '" style="background:#f59e0b;color:#0f172a;padding:12px 22px;border-radius:12px">'
            . self::escape('Reset password') . '</a></p>'
            . '<p>' . self::escape($link) . '</p>'
            . '</div></body></html>';

        return ['to' => $to, 'subject' => $subject, 'html' => $html, 'text' => $text];
    }

    private static function captureEnabled(): bool
    {
        return Config::isLocal() && Config::get('HOSTINGER_E2E_MODE') === '1';
    }

    /** @param array<string, string> $message */
    private static function capture(array $message): void
    {
        $directory = dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . '.local-db';
        if (!is_dir($directory)) {
            mkdir($directory, 0775, true);
        }
        $store = $directory . DIRECTORY_SEPARATOR . 'mail.json';

        $messages = [];
        if (is_file($store)) {
            $decoded = json_decode((string) file_get_contents($store), true);
            if (is_array($decoded)) {
                $messages = array_values(array_filter($decoded, 'is_array'));
            }
        }
        $messages[] = $message;

        file_put_contents(
            $store,
            json_encode($messages, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            LOCK_EX
        );
    }

    private static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
