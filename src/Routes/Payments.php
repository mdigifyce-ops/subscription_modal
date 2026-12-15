<?php

declare(strict_types=1);

namespace App\Routes;

use App\Config;
use App\Http\Fields;
use App\Http\Request;
use App\Http\Response;
use App\Logger;
use App\Services\Razorpay;
use App\Services\RazorpayError;

/** One-time payments with Razorpay Standard Checkout (the subscription flow lives in CreateSubscription). */
final class Payments
{
    /** POST /api/create-order */
    public static function createOrder(Request $request): void
    {
        $body = $request->body() ?? [];
        $fields = new Fields();

        $amount = $body['amount'] ?? null;
        $number = is_int($amount) || is_float($amount) || (is_string($amount) && is_numeric(trim($amount)))
            ? (float) $amount
            : null;
        if ($number === null) {
            $fields->fail('amount', 'Invalid input: expected number');
        } elseif (floor($number) !== $number) {
            $fields->fail('amount', 'must be a whole number of paise');
        } elseif ($number < 100) {
            $fields->fail('amount', 'must be at least 100 paise (₹1)');
        } elseif ($number > 50_000_000) {
            $fields->fail('amount', 'must be at most 50,000,000 paise (₹5,00,000)');
        }
        $currency = $body['currency'] ?? 'INR';
        if ($currency !== 'INR') {
            $fields->fail('currency', 'Invalid input: expected "INR"');
        }
        if (!$fields->ok()) {
            Response::json(['error' => 'Invalid request', 'fields' => $fields->errors()], 400);
            return;
        }

        $amount = (int) $number;
        $receipt = 'rcpt_' . (int) (microtime(true) * 1000) . '_' . bin2hex(random_bytes(4));

        try {
            $order = Razorpay::createOrder($amount, $currency, $receipt);
        } catch (RazorpayError $error) {
            if ($error->statusCode === 401) {
                Logger::error('Razorpay rejected the API keys: check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
                Response::json(['error' => 'Payment provider authentication failed'], 401);
                return;
            }
            Logger::error('Razorpay order creation failed', ['err' => $error]);
            Response::json(['error' => 'Could not create the order'], 500);
            return;
        }

        Logger::info('Created Razorpay order', ['orderId' => $order['id'], 'amount' => $amount]);
        // key_id is public and needed by the checkout modal; the key secret never leaves the server.
        Response::json([
            'order_id' => $order['id'],
            'amount' => $order['amount'],
            'currency' => $order['currency'],
            'key_id' => Config::str('RAZORPAY_KEY_ID'),
        ], 201);
    }

    /** POST /api/verify-payment */
    public static function verify(Request $request): void
    {
        $body = $request->body() ?? [];
        $values = [];
        foreach (['razorpay_order_id', 'razorpay_payment_id', 'razorpay_signature'] as $key) {
            $value = $body[$key] ?? null;
            $values[$key] = is_string($value) ? trim($value) : '';
        }
        if (in_array('', $values, true)) {
            Response::json([
                'success' => false,
                'error' => 'razorpay_order_id, razorpay_payment_id and razorpay_signature are required',
            ], 400);
            return;
        }
        ['razorpay_order_id' => $orderId, 'razorpay_payment_id' => $paymentId, 'razorpay_signature' => $signature] = $values;

        if (!Razorpay::verifyOrderSignature($orderId, $paymentId, $signature)) {
            Logger::warn('Payment signature mismatch', ['orderId' => $orderId, 'paymentId' => $paymentId]);
            Response::json(['success' => false, 'error' => 'Payment verification failed'], 400);
            return;
        }

        Logger::info('Payment verified', ['orderId' => $orderId, 'paymentId' => $paymentId]);
        Response::json(['success' => true, 'order_id' => $orderId, 'payment_id' => $paymentId]);
    }
}
