<?php
declare(strict_types=1);

namespace NileLink\Tenant;

use NileLink\Config;

/**
 * Optional Resend delivery for support acknowledgements and license codes.
 * Delivery failures are reported as `emailSent: false`; no request body,
 * response body, key, or code is ever written to a log.
 */
final class Mail
{
    public static function licenseCode(
        string $to,
        string $businessName,
        string $planName,
        int $months,
        string $code,
        string $expiresAt,
        string $language
    ): bool {
        $isArabic = str_starts_with($language, 'ar');
        $subject = $isArabic ? 'رمز تفعيل نيل لينك' : 'Your NileLink activation code';
        $text = $isArabic
            ? sprintf("مرحباً %s\nخطة: %s\nالمدة: %d شهراً\nرمز التفعيل: %s\nصالح حتى: %s\n", $businessName, $planName, $months, $code, substr($expiresAt, 0, 10))
            : sprintf("Hello %s\nPlan: %s\nTerm: %d month(s)\nActivation code: %s\nExpires: %s\n", $businessName, $planName, $months, $code, substr($expiresAt, 0, 10));

        return self::send($to, $subject, $text);
    }

    public static function supportAck(
        string $to,
        string $name,
        string $ticketNumber,
        string $subject,
        string $language
    ): bool {
        $isArabic = str_starts_with($language, 'ar');
        $mailSubject = $isArabic ? 'تأكيد تذكرة الدعم ' . $ticketNumber : 'Support ticket ' . $ticketNumber;
        $text = $isArabic
            ? sprintf("مرحباً %s\nاستلمنا تذكرتك: %s\nالموضوع: %s\n", $name, $ticketNumber, $subject)
            : sprintf("Hello %s\nWe received your support ticket: %s\nSubject: %s\n", $name, $ticketNumber, $subject);

        return self::send($to, $mailSubject, $text);
    }

    private static function send(string $to, string $subject, string $text): bool
    {
        $key = Config::get('RESEND_API_KEY');
        $from = Config::get('MAIL_FROM');
        if ($key === '' || $from === '' || $to === '' || !function_exists('curl_init')) {
            return false;
        }

        $payload = json_encode(
            ['from' => $from, 'to' => [$to], 'subject' => $subject, 'text' => $text],
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE
        );
        $handle = curl_init('https://api.resend.com/emails');
        if ($handle === false) {
            return false;
        }
        curl_setopt_array($handle, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $payload,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10
        ]);
        curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        curl_close($handle);

        return $status >= 200 && $status < 300;
    }
}
