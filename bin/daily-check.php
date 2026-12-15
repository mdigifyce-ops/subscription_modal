<?php

declare(strict_types=1);

// Syncs subscriptions with Razorpay and creates missing Shopify orders: php bin/daily-check.php
// Run it every day at 09:00 India time (03:30 UTC), e.g. with cron:
//   30 3 * * * php /path/to/subscription/bin/daily-check.php >> /dev/null 2>&1

if (PHP_SAPI !== 'cli') {
    exit(1);
}

try {
    require dirname(__DIR__) . '/src/bootstrap.php';
    $summary = App\Jobs\DailyCheck::run();
    echo json_encode($summary, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
} catch (App\ConfigError $error) {
    fwrite(STDERR, $error->getMessage() . "\n");
    exit(1);
} catch (Throwable $error) {
    App\Logger::error('Daily check crashed', ['err' => $error]);
    exit(1);
}
