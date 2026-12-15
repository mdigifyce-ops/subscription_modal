<?php

declare(strict_types=1);

namespace App;

/** Writes one JSON object per line to LOG_FILE (and to stderr when run from the command line). */
final class Logger
{
    private const LEVELS = ['debug' => 20, 'info' => 30, 'warn' => 40, 'error' => 50];

    public static function debug(string $message, array $context = []): void
    {
        self::write('debug', $message, $context);
    }

    public static function info(string $message, array $context = []): void
    {
        self::write('info', $message, $context);
    }

    public static function warn(string $message, array $context = []): void
    {
        self::write('warn', $message, $context);
    }

    public static function error(string $message, array $context = []): void
    {
        self::write('error', $message, $context);
    }

    private static function write(string $level, string $message, array $context): void
    {
        $minimum = Config::isProduction() ? 'info' : 'debug';
        if (self::LEVELS[$level] < self::LEVELS[$minimum]) {
            return;
        }

        $entry = ['time' => gmdate('Y-m-d\TH:i:s\Z'), 'level' => $level, 'msg' => $message] + self::clean($context);
        $line = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";

        $file = Config::str('LOG_FILE');
        $dir = dirname($file);
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
        if (@file_put_contents($file, $line, FILE_APPEND | LOCK_EX) === false) {
            error_log(rtrim($line));
        }
        if (PHP_SAPI === 'cli') {
            fwrite(STDERR, $line);
        }
    }

    /** Stack trace without call arguments, which can hold passwords and keys. */
    private static function trace(\Throwable $error): string
    {
        $lines = ['at ' . $error->getFile() . ':' . $error->getLine()];
        foreach ($error->getTrace() as $i => $frame) {
            $call = ($frame['class'] ?? '') . ($frame['type'] ?? '') . $frame['function'] . '()';
            $where = isset($frame['file']) ? $frame['file'] . '(' . ($frame['line'] ?? 0) . ')' : '[internal]';
            $lines[] = "#$i $where: $call";
        }
        return implode("\n", $lines);
    }

    /** Expands exceptions and hides anything that looks like a secret. */
    private static function clean(array $context): array
    {
        $out = [];
        foreach ($context as $key => $value) {
            if (is_string($key) && preg_match('/pass|secret|token|authorization/i', $key)) {
                $out[$key] = '[Redacted]';
            } elseif ($value instanceof \Throwable) {
                $out[$key] = [
                    'type' => $value::class,
                    'message' => $value->getMessage(),
                    'stack' => self::trace($value),
                ];
            } elseif (is_array($value)) {
                $out[$key] = self::clean($value);
            } else {
                $out[$key] = $value;
            }
        }
        return $out;
    }
}
