# Subscriptions (PHP)

Razorpay subscriptions that create paid Shopify orders. Plain PHP, no framework and no Composer packages.
The previous Node/TypeScript version is kept in `legacy-node/` for reference.

## Requirements

PHP 8.1 or newer with the `pdo_pgsql`, `curl`, `openssl` and `mbstring` extensions, and PostgreSQL
(a local server or Supabase, see below).

## Setup

1. Copy `.env.example` to `.env` and fill it in (an `.env` from the Node version works as it is).
2. Create the tables: `php bin/migrate.php`. On a database the Node version already set up, this changes nothing.
3. Point the web server's document root at `public/`.
   - Apache: `public/.htaccess` sends every request to `public/index.php`.
   - nginx: `root /path/to/subscription/public; location / { try_files $uri /index.php$is_args$args; }` plus the usual PHP-FPM block.
   - Local development: `php -S localhost:3000 -t public public/index.php`
4. Make `storage/` writable by the web server (logs and rate-limit counters).
5. Schedule the daily check for 09:00 India time (03:30 UTC):
   `30 3 * * * php /path/to/subscription/bin/daily-check.php > /dev/null 2>&1`
6. Set `APP_ENV=production` in production.

## Supabase

1. In the Supabase dashboard open your project, click **Connect**, and copy the **Transaction pooler** string
   (host `aws-0-<region>.pooler.supabase.com`, port `6543`, user `postgres.<project-ref>`).
   Put your database password in it (URL-encode characters like `@`, `#`, `/`) and use it as `DATABASE_URL`.
   - Don't use the "Direct connection" (`db.<ref>.supabase.co`): it is IPv6-only, which many servers can't reach.
   - The **Session pooler** (same host, port `5432`) also works.
2. Run `php bin/migrate.php`. It creates the tables and enables row-level security on them, so Supabase's
   public Data API (anon key) cannot read customer data. The app itself is unaffected.
3. Use the `postgres` user from the connection string: the app needs to own the tables.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Status and database check |
| POST | `/api/subscriptions` | Storefront starts a subscription |
| POST | `/api/subscriptions/callback` | Razorpay Checkout redirect after authorization |
| POST | `/api/create-order`, `/api/verify-payment` | One-time payments (demo page: `/checkout.html`) |
| POST | `/webhooks/razorpay` | Razorpay webhooks |
| GET | `/admin` | Admin page (HTTP Basic auth, password `ADMIN_PASSWORD`) |

## Layout

- `public/index.php`: front controller and routes
- `src/Routes/`: request handlers
- `src/Services/`: Razorpay, Shopify, email (built-in SMTP client) and order creation
- `src/Jobs/DailyCheck.php`: daily sync, also runnable from `/admin`
- `migrations/`: SQL files applied by `bin/migrate.php`
