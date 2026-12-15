<?php

declare(strict_types=1);

namespace App\Routes;

use App\Config;
use App\Http\Fields;
use App\Http\Request;
use App\Http\Response;
use App\Logger;
use App\Repo;
use App\Services\Razorpay;
use App\Services\RazorpayError;
use App\Services\Shopify;

/** POST /api/subscriptions: the storefront starts a subscription. */
final class CreateSubscription
{
    public static function handle(Request $request): void
    {
        $body = $request->body();
        $fields = new Fields();
        $input = is_array($body) ? self::validate($body, $fields) : null;
        if ($input === null || !$fields->ok()) {
            Response::json(['error' => 'Invalid request', 'fields' => $fields->errors()], 400);
            return;
        }

        try {
            $plan = Razorpay::fetchPlan($input['planId']);
        } catch (RazorpayError $error) {
            if ($error->statusCode !== 400 && $error->statusCode !== 404) {
                throw $error;
            }
            $plan = null;
        }
        $variant = Shopify::getVariant($input['shopifyVariantId']);

        if (!$plan) {
            Response::json(['error' => 'Unknown plan'], 400);
            return;
        }
        if (!$variant || !$variant['availableForSale']) {
            Response::json(['error' => 'This product is not available'], 400);
            return;
        }
        // The client picks both ids, so make sure the plan charges exactly the product's price.
        $variantPaise = (int) round((float) $variant['price'] * 100);
        if (($plan['item']['currency'] ?? null) !== 'INR' || (int) ($plan['item']['amount'] ?? -1) !== $variantPaise) {
            Logger::warn('Plan amount does not match variant price', ['planId' => $input['planId'], 'variantId' => $variant['id']]);
            Response::json(['error' => 'This plan does not match the selected product'], 400);
            return;
        }

        $rzSubscription = Razorpay::createSubscription($input['planId'], [
            'email' => $input['email'],
            'shopify_variant_id' => $variant['id'],
        ]);

        $id = Repo::insertSubscription([
            'razorpaySubscriptionId' => $rzSubscription['id'],
            'planId' => $input['planId'],
            'shopifyVariantId' => Shopify::toVariantGid($input['shopifyVariantId']),
            'name' => $input['name'],
            'email' => $input['email'],
            'phone' => $input['phone'],
            'shippingAddress' => $input['shippingAddress'],
            'status' => $rzSubscription['status'],
        ]);
        Logger::info('Created subscription', ['id' => $id, 'razorpaySubscriptionId' => $rzSubscription['id']]);

        // `checkout` can be passed straight to `new Razorpay(options).open()` on the storefront.
        Response::json([
            'subscriptionId' => $rzSubscription['id'],
            'shortUrl' => $rzSubscription['short_url'] ?? null,
            'checkout' => [
                'key' => Config::str('RAZORPAY_KEY_ID'),
                'subscription_id' => $rzSubscription['id'],
                'name' => $variant['productTitle'],
                'description' => $variant['title'] === 'Default Title' ? $variant['productTitle'] : $variant['title'],
                'callback_url' => Config::str('APP_URL') . '/api/subscriptions/callback',
                'prefill' => ['name' => $input['name'], 'email' => $input['email'], 'contact' => $input['phone']],
            ],
        ], 201);
    }

    /** Accepts 98765 43210, 09876543210, +91 98765-43210, ... and returns +919876543210. */
    private static function normaliseIndianPhone(string $raw): string
    {
        $digits = (string) preg_replace('/[\s()-]/', '', $raw);
        $local = (string) preg_replace('/^(\+91|91|0)(?=\d{10}$)/', '', $digits);
        return '+91' . $local;
    }

    private static function validate(array $body, Fields $f): array
    {
        $name = $f->length($f->string($body, 'name', 'name'), 'name', 2, 100);

        $email = $f->string($body, 'email', 'email');
        if ($email !== null) {
            $email = strtolower($email);
            if (filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
                $f->fail('email', 'Invalid email address');
            }
        }

        $phone = null;
        if (!isset($body['phone'])) {
            $f->fail('phone', 'Required');
        } elseif (!is_string($body['phone'])) {
            $f->fail('phone', 'Invalid input: expected string');
        } else {
            $phone = $f->pattern(self::normaliseIndianPhone($body['phone']), 'phone', '/^\+91[6-9]\d{9}$/', 'must be a 10-digit Indian mobile number');
        }

        $planId = $f->pattern($f->string($body, 'planId', 'planId'), 'planId', '/^plan_[A-Za-z0-9]+$/', 'must be a Razorpay plan id (plan_...)');
        $variantId = $f->pattern(
            $f->string($body, 'shopifyVariantId', 'shopifyVariantId'),
            'shopifyVariantId',
            '#^(gid://shopify/ProductVariant/)?\d+$#',
            'must be a Shopify variant id'
        );

        $address = null;
        $a = $body['shippingAddress'] ?? null;
        if (!is_array($a) || array_is_list($a) && $a !== []) {
            $f->fail('shippingAddress', $a === null ? 'Required' : 'Invalid input: expected object');
        } else {
            $k = 'shippingAddress';
            $address = [
                'address1' => $f->length($f->string($a, 'address1', $k), $k, 3, 200),
                'city' => $f->length($f->string($a, 'city', $k), $k, 2, 100),
                'provinceCode' => $f->pattern(
                    ($p = $f->string($a, 'provinceCode', $k)) === null ? null : strtoupper($p),
                    $k,
                    '/^[A-Z]{2,3}$/',
                    'must be the state code, e.g. MH or KA'
                ),
                'zip' => $f->pattern($f->string($a, 'zip', $k), $k, '/^\d{6}$/', 'must be a 6-digit PIN code'),
                'countryCode' => 'IN',
            ];
            $address2 = $f->length($f->string($a, 'address2', $k, true), $k, 0, 200);
            if ($address2 !== null) {
                $address = ['address1' => $address['address1'], 'address2' => $address2] + $address;
            }
            if (isset($a['countryCode']) && $a['countryCode'] !== 'IN') {
                $f->fail($k, 'Invalid input: expected "IN"');
            }
        }

        return [
            'name' => $name,
            'email' => $email,
            'phone' => $phone,
            'planId' => $planId,
            'shopifyVariantId' => $variantId,
            'shippingAddress' => $address,
        ];
    }
}
