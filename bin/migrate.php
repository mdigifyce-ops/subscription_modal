<?php

declare(strict_types=1);

// Creates or updates the database tables: php bin/migrate.php
// Run it once after deploying, and again whenever migrations/ gets a new file.

if (PHP_SAPI !== 'cli') {
    exit(1);
}

try {
    require dirname(__DIR__) . '/src/bootstrap.php';
    $applied = App\Db::migrate(APP_ROOT . '/migrations');
    echo $applied ? 'Applied: ' . implode(', ', $applied) . "\n" : "Database is up to date.\n";
} catch (App\ConfigError $error) {
    fwrite(STDERR, $error->getMessage() . "\n");
    exit(1);
} catch (Throwable $error) {
    fwrite(STDERR, 'Migration failed: ' . $error->getMessage() . "\n");
    exit(1);
}
