<?php

declare(strict_types=1);

namespace App\Http;

/** Thrown to end a request with an HTTP error status and a JSON { error } body. */
final class HttpError extends \RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}
