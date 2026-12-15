<?php

declare(strict_types=1);

namespace App\Services;

/**
 * Minimal SMTP client for plain-text mail: implicit TLS on port 465, STARTTLS elsewhere when
 * the server offers it, AUTH PLAIN or LOGIN.
 */
final class Smtp
{
    /** @var resource|null */
    private $socket = null;

    public function __construct(
        private readonly string $host,
        private readonly int $port,
        private readonly string $user,
        private readonly string $pass,
        private readonly int $timeout = 30
    ) {
    }

    public function send(string $from, string $to, string $subject, string $text): void
    {
        $remote = ($this->port === 465 ? 'ssl://' : 'tcp://') . $this->host . ':' . $this->port;
        $context = stream_context_create(['ssl' => ['peer_name' => $this->host, 'verify_peer' => true, 'verify_peer_name' => true]]);
        $socket = @stream_socket_client($remote, $errno, $errstr, $this->timeout, STREAM_CLIENT_CONNECT, $context);
        if (!$socket) {
            throw new \RuntimeException("SMTP connection to $remote failed: $errstr ($errno)");
        }
        $this->socket = $socket;
        stream_set_timeout($socket, $this->timeout);

        try {
            $this->expect([220]);
            $capabilities = $this->ehlo();

            if ($this->port !== 465 && preg_match('/^250[ -]STARTTLS\b/mi', $capabilities)) {
                $this->command('STARTTLS', [220]);
                $method = STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT
                    | (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT') ? STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT : 0);
                if (!@stream_socket_enable_crypto($socket, true, $method)) {
                    throw new \RuntimeException('SMTP STARTTLS negotiation failed');
                }
                $capabilities = $this->ehlo();
            }

            preg_match('/^250[ -]AUTH[ =](.*)$/mi', $capabilities, $auth);
            if (in_array('PLAIN', preg_split('/\s+/', strtoupper(trim($auth[1] ?? ''))) ?: [], true)) {
                $this->command('AUTH PLAIN ' . base64_encode("\0{$this->user}\0{$this->pass}"), [235]);
            } else {
                $this->command('AUTH LOGIN', [334]);
                $this->command(base64_encode($this->user), [334]);
                $this->command(base64_encode($this->pass), [235]);
            }

            $this->command('MAIL FROM:<' . self::address($from) . '>', [250]);
            $this->command('RCPT TO:<' . self::address($to) . '>', [250, 251]);
            $this->command('DATA', [354]);
            $this->write($this->message($from, $to, $subject, $text) . "\r\n.\r\n");
            $this->expect([250]);
            try {
                $this->command('QUIT', [221]);
            } catch (\Throwable) {
                // The message is already accepted.
            }
        } finally {
            fclose($socket);
            $this->socket = null;
        }
    }

    private function message(string $from, string $to, string $subject, string $text): string
    {
        $headerValue = static fn (string $value): string => str_replace(["\r", "\n"], ' ', $value);
        $encodedSubject = preg_match('/[^\x20-\x7e]/', $subject)
            ? '=?UTF-8?B?' . base64_encode($headerValue($subject)) . '?='
            : $headerValue($subject);
        $domain = substr((string) strrchr(self::address($from), '@'), 1) ?: 'localhost';

        $headers = [
            'Date: ' . date('r'),
            'From: ' . $headerValue($from),
            'To: ' . $headerValue($to),
            'Subject: ' . $encodedSubject,
            'Message-ID: <' . bin2hex(random_bytes(16)) . '@' . $domain . '>',
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: base64',
        ];
        return implode("\r\n", $headers) . "\r\n\r\n" . rtrim(chunk_split(base64_encode($text), 76, "\r\n"));
    }

    /** "Your Store <orders@your-store.com>" -> orders@your-store.com */
    private static function address(string $value): string
    {
        $address = preg_match('/<([^>]+)>/', $value, $m) ? $m[1] : $value;
        return trim(str_replace(["\r", "\n", '<', '>'], '', $address));
    }

    private function ehlo(): string
    {
        $name = gethostname() ?: 'localhost';
        return $this->command('EHLO ' . $name, [250]);
    }

    /** @param list<int> $expected */
    private function command(string $line, array $expected): string
    {
        $this->write($line . "\r\n");
        return $this->expect($expected);
    }

    private function write(string $data): void
    {
        if (@fwrite($this->socket, $data) === false) {
            throw new \RuntimeException('SMTP write failed');
        }
    }

    /** @param list<int> $expected */
    private function expect(array $expected): string
    {
        $response = '';
        while (($line = fgets($this->socket, 2048)) !== false) {
            $response .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') {
                break;
            }
        }
        $code = (int) substr($response, 0, 3);
        if (!in_array($code, $expected, true)) {
            $reply = trim($response) ?: 'no reply (timeout or connection closed)';
            throw new \RuntimeException("SMTP error: $reply");
        }
        return $response;
    }
}
