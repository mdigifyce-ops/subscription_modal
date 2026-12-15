<?php

declare(strict_types=1);

namespace App\Routes;

use App\Config;
use App\Db;
use App\Http\Request;
use App\Http\Response;
use App\Logger;
use App\Services\Razorpay;

/**
 * POST /api/subscriptions/callback: Razorpay Checkout posts here (form-encoded) after the customer
 * authorizes the subscription. This only confirms the redirect; payments and orders are handled by the webhook.
 */
final class Callback
{
    public static function handle(Request $request): void
    {
        $body = $request->body() ?? [];
        $paymentId = $body['razorpay_payment_id'] ?? null;
        $subscriptionId = $body['razorpay_subscription_id'] ?? null;
        $signature = $body['razorpay_signature'] ?? null;

        $valid = is_string($paymentId) && is_string($subscriptionId) && is_string($signature)
            && Razorpay::verifyCheckoutSignature($paymentId, $subscriptionId, $signature);

        if (!$valid) {
            Logger::warn('Checkout callback failed or had an invalid signature', ['subscriptionId' => $subscriptionId]);
            Response::redirect(Config::str('STORE_URL') . '/?subscription=failed');
            return;
        }

        Db::run(
            'UPDATE "subscription" SET "status" = \'authenticated\', "updatedAt" = now()
             WHERE "razorpaySubscriptionId" = ? AND "status" = \'created\'',
            [$subscriptionId]
        );
        Response::redirect(Config::str('STORE_URL') . '/?subscription=success');
    }
}
