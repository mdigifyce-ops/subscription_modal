<?php

declare(strict_types=1);

namespace App\Services;

use App\Config;
use App\Logger;

final class Email
{
    public static function sendSubscriptionStarted(string $to, string $name): void
    {
        self::send(
            $to,
            'Your subscription is active',
            "Hi $name,\n\nYour subscription is now active. "
            . "We'll send an order confirmation each time a payment goes through.\n\n" . Config::str('STORE_URL')
        );
    }

    public static function sendPaymentReceipt(string $to, string $name, int $amountPaise, string $orderName): void
    {
        self::send(
            $to,
            "Payment received: order $orderName",
            "Hi $name,\n\nWe received your subscription payment of " . self::rupees($amountPaise)
            . " and created order $orderName. It will ship soon.\n\n" . Config::str('STORE_URL')
        );
    }

    public static function sendPaymentProblem(string $to, string $name): void
    {
        self::send(
            $to,
            'Problem with your subscription payment',
            "Hi $name,\n\nWe couldn't collect your latest subscription payment. "
            . "Razorpay will retry it; please make sure your payment method is active and has funds.\n\n" . Config::str('STORE_URL')
        );
    }

    public static function sendSubscriptionCancelled(string $to, string $name): void
    {
        self::send(
            $to,
            'Your subscription has been cancelled',
            "Hi $name,\n\nYour subscription has been cancelled and you won't be charged again.\n\n" . Config::str('STORE_URL')
        );
    }

    public static function sendAdminAlert(string $subject, string $text): void
    {
        self::send(Config::get('ADMIN_EMAIL'), "[Subscriptions] $subject", $text);
    }

    /** Sends an email. Failures are logged and never thrown, so email trouble cannot break payments. */
    private static function send(?string $to, string $subject, string $text): void
    {
        if (!$to) {
            return;
        }
        $host = Config::get('SMTP_HOST');
        $user = Config::get('SMTP_USER');
        $pass = Config::get('SMTP_PASS');
        if (!$host || !$user || !$pass) {
            Logger::info('Email (not sent: SMTP_HOST, SMTP_USER or SMTP_PASS is not set)', compact('to', 'subject', 'text'));
            return;
        }
        try {
            (new Smtp($host, Config::int('SMTP_PORT'), $user, $pass))->send((string) Config::get('EMAIL_FROM'), $to, $subject, $text);
        } catch (\Throwable $error) {
            Logger::error('Failed to send email', ['err' => $error, 'to' => $to, 'subject' => $subject]);
        }
    }

    private static function rupees(int $paise): string
    {
        return '₹' . number_format($paise / 100, 2, '.', '');
    }
}
