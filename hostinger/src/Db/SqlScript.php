<?php
declare(strict_types=1);

namespace NileLink\Db;

use RuntimeException;

final class SqlScript
{
    /**
     * Split a MySQL script into executable statements. DELIMITER directives are
     * consumed by this parser so compound trigger bodies can contain semicolons.
     *
     * @return list<string>
     */
    public static function statements(string $sql): array
    {
        $statements = [];
        $buffer = '';
        $length = strlen($sql);
        $delimiter = ';';
        $quote = '';
        $lineComment = false;
        $blockComment = false;

        for ($index = 0; $index < $length; $index++) {
            $character = $sql[$index];
            $next = $index + 1 < $length ? $sql[$index + 1] : '';

            if ($lineComment) {
                if ($character === "\n" || $character === "\r") {
                    $lineComment = false;
                    $buffer .= $character;
                }
                continue;
            }

            if ($blockComment) {
                if ($character === '*' && $next === '/') {
                    $blockComment = false;
                    $index++;
                }
                continue;
            }

            if ($quote !== '') {
                $buffer .= $character;
                if ($character === '\\' && $quote !== '`' && $next !== '') {
                    $buffer .= $next;
                    $index++;
                    continue;
                }
                if ($character === $quote) {
                    if ($next === $quote && $quote !== '`') {
                        $buffer .= $next;
                        $index++;
                        continue;
                    }
                    $quote = '';
                }
                continue;
            }

            if (trim($buffer) === '' && self::isDelimiterDirective($sql, $index)) {
                $newline = strcspn($sql, "\r\n", $index);
                $directive = substr($sql, $index, $newline);
                $parts = preg_split('/\s+/', trim($directive));
                $delimiter = $parts[1] ?? ';';
                $index += $newline - 1;
                $buffer = '';
                continue;
            }

            if ($character === '-' && $next === '-' && ($index + 2 >= $length || $sql[$index + 2] === ' ' || $sql[$index + 2] === "\t")) {
                $lineComment = true;
                $index++;
                continue;
            }

            if ($character === '#') {
                $lineComment = true;
                continue;
            }

            if ($character === '/' && $next === '*') {
                $blockComment = true;
                $index++;
                continue;
            }

            if ($character === "'" || $character === '"' || $character === '`') {
                $quote = $character;
                $buffer .= $character;
                continue;
            }

            if (str_starts_with(substr($sql, $index), $delimiter)) {
                $statement = trim($buffer);
                if ($statement !== '') {
                    $statements[] = $statement;
                }
                $buffer = '';
                $index += strlen($delimiter) - 1;
                continue;
            }

            $buffer .= $character;
        }

        if ($quote !== '' || $blockComment) {
            throw new RuntimeException('SQL script ended inside an unterminated quote or comment.');
        }

        $statement = trim($buffer);
        if ($statement !== '') {
            $statements[] = $statement;
        }

        return $statements;
    }

    /** @return list<string> */
    public static function readStatements(string $path): array
    {
        $contents = file_get_contents($path);
        if ($contents === false) {
            throw new RuntimeException('Unable to read SQL file.');
        }

        return self::statements($contents);
    }

    private static function isDelimiterDirective(string $sql, int $index): bool
    {
        return strncasecmp(substr($sql, $index, 10), 'DELIMITER ', 10) === 0;
    }
}
