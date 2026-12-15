<?php

declare(strict_types=1);

namespace App\Http;

/** Collects validation messages per field, in the { field: [messages] } shape the old API returned. */
final class Fields
{
    /** @var array<string, list<string>> */
    private array $errors = [];

    public function fail(string $field, string $message): void
    {
        $this->errors[$field][] = $message;
    }

    public function ok(): bool
    {
        return !$this->errors;
    }

    /** @return array<string, list<string>>|\stdClass */
    public function errors(): array|\stdClass
    {
        return $this->errors ?: new \stdClass();
    }

    /** Returns the trimmed string, or null after recording an error when it is missing or not a string. */
    public function string(array $data, string $key, string $field, bool $optional = false): ?string
    {
        if (!array_key_exists($key, $data) || $data[$key] === null) {
            if (!$optional) {
                $this->fail($field, 'Required');
            }
            return null;
        }
        if (!is_string($data[$key])) {
            $this->fail($field, 'Invalid input: expected string');
            return null;
        }
        return trim($data[$key]);
    }

    public function length(?string $value, string $field, int $min, int $max): ?string
    {
        if ($value === null) {
            return null;
        }
        $length = mb_strlen($value);
        if ($length < $min) {
            $this->fail($field, "Too short: must have at least $min characters");
        } elseif ($length > $max) {
            $this->fail($field, "Too long: must have at most $max characters");
        }
        return $value;
    }

    public function pattern(?string $value, string $field, string $regex, string $message): ?string
    {
        if ($value !== null && !preg_match($regex, $value)) {
            $this->fail($field, $message);
        }
        return $value;
    }
}
