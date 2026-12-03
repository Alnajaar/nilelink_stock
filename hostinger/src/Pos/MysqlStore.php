<?php
declare(strict_types=1);

namespace NileLink\Pos;

use NileLink\Security\HttpError;
use PDO;
use Throwable;

/** MySQL implementation of the POS table store. */
final class MysqlStore extends Store
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    public function isLocal(): bool
    {
        return false;
    }

    public function transaction(callable $operation): mixed
    {
        $this->pdo->beginTransaction();
        try {
            $result = $operation($this);
            $this->pdo->commit();
            return $result;
        } catch (Throwable $error) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $error;
        }
    }

    public function select(string $table, array $criteria = [], array $options = []): array
    {
        $definition = self::definition($table);
        $where = [];
        $bindings = [];
        foreach ($criteria as $key => $value) {
            $column = self::column($table, (string) $key);
            if ($value === null) {
                $where[] = $this->quote($column) . ' IS NULL';
                continue;
            }
            if (is_array($value)) {
                if ($value === []) {
                    $where[] = '1 = 0';
                    continue;
                }
                $marks = [];
                foreach ($value as $item) {
                    $marks[] = '?';
                    $bindings[] = $item;
                }
                $where[] = $this->quote($column) . ' IN (' . implode(', ', $marks) . ')';
                continue;
            }
            $where[] = $this->quote($column) . ' = ?';
            $bindings[] = $value;
        }
        $sql = 'SELECT * FROM ' . $this->quote($definition['table']);
        if ($where !== []) {
            $sql .= ' WHERE ' . implode(' AND ', $where);
        }
        $order = [];
        foreach ($options['order'] ?? [] as $entry) {
            if (!is_array($entry) || !isset($entry[0])) {
                continue;
            }
            $column = self::column($table, (string) $entry[0]);
            $direction = strtoupper((string) ($entry[1] ?? 'ASC')) === 'DESC' ? 'DESC' : 'ASC';
            $order[] = $this->quote($column) . ' ' . $direction;
        }
        if ($order !== []) {
            $sql .= ' ORDER BY ' . implode(', ', $order);
        }
        if (isset($options['limit'])) {
            $sql .= ' LIMIT ' . max(0, (int) $options['limit']);
        }
        $statement = $this->pdo->prepare($sql);
        $statement->execute($bindings);
        $rows = $statement->fetchAll(PDO::FETCH_ASSOC);
        return array_map(static fn(array $row): array => self::normalize($table, $row), is_array($rows) ? $rows : []);
    }

    public function insert(string $table, array $row): void
    {
        $values = self::denormalize($table, $row);
        if ($values === []) {
            return;
        }
        $columns = array_map(fn(string $column): string => $this->quote($column), array_keys($values));
        $marks = array_fill(0, count($values), '?');
        $sql = 'INSERT INTO ' . $this->quote(self::definition($table)['table'])
            . ' (' . implode(', ', $columns) . ') VALUES (' . implode(', ', $marks) . ')';
        $statement = $this->pdo->prepare($sql);
        $statement->execute(array_values($values));
    }

    public function update(string $table, array $criteria, array $values): int
    {
        $columns = self::denormalize($table, $values);
        if ($columns === []) {
            return 0;
        }
        $sets = [];
        $bindings = [];
        foreach ($columns as $column => $value) {
            $sets[] = $this->quote($column) . ' = ?';
            $bindings[] = $value;
        }
        [$where, $criteriaBindings] = $this->where($table, $criteria);
        if ($where === '') {
            throw new HttpError(500, 'request_failed');
        }
        $sql = 'UPDATE ' . $this->quote(self::definition($table)['table'])
            . ' SET ' . implode(', ', $sets) . ' WHERE ' . $where;
        $statement = $this->pdo->prepare($sql);
        $statement->execute([...$bindings, ...$criteriaBindings]);
        return $statement->rowCount();
    }

    public function delete(string $table, array $criteria): int
    {
        [$where, $bindings] = $this->where($table, $criteria);
        if ($where === '') {
            throw new HttpError(500, 'request_failed');
        }
        $sql = 'DELETE FROM ' . $this->quote(self::definition($table)['table']) . ' WHERE ' . $where;
        $statement = $this->pdo->prepare($sql);
        $statement->execute($bindings);
        return $statement->rowCount();
    }

    public function upsert(string $table, array $row, array $assignments = []): void
    {
        $values = self::denormalize($table, $row);
        $keys = self::PRIMARY_KEYS[$table] ?? [];
        if ($values === [] || $keys === []) {
            throw new HttpError(500, 'request_failed');
        }
        $columns = array_map(fn(string $column): string => $this->quote($column), array_keys($values));
        $marks = array_fill(0, count($values), '?');
        $updates = [];
        foreach ($values as $key => $value) {
            $column = self::column($table, $key);
            if (in_array($key, $keys, true)) {
                continue;
            }
            $mode = $assignments[$key] ?? 'value';
            $updates[] = $mode === 'increment'
                ? $this->quote($column) . ' = ' . $this->quote($column) . ' + VALUES(' . $this->quote($column) . ')'
                : $this->quote($column) . ' = VALUES(' . $this->quote($column) . ')';
        }
        if ($updates === []) {
            $updates[] = $this->quote(self::column($table, $keys[0])) . ' = VALUES('
                . $this->quote(self::column($table, $keys[0])) . ')';
        }
        $sql = 'INSERT INTO ' . $this->quote(self::definition($table)['table'])
            . ' (' . implode(', ', $columns) . ') VALUES (' . implode(', ', $marks) . ')'
            . ' ON DUPLICATE KEY UPDATE ' . implode(', ', $updates);
        $statement = $this->pdo->prepare($sql);
        $statement->execute(array_values($values));
    }

    public function rateHit(
        string $scope,
        string $subject,
        int $maxAttempts,
        int $windowSeconds,
        string $errorCode
    ): void {
        $hash = hash('sha256', $subject);
        $now = time();
        $rows = $this->select('rateLimits', ['scope' => $scope, 'subjectHash' => $hash]);
        $row = $rows[0] ?? null;
        $started = $row === null ? $now : (int) ($row['windowStartedAt'] ?? 0);
        $attempts = $row === null ? 0 : (int) ($row['attempts'] ?? 0);
        if ($row === null || $started + $windowSeconds <= $now) {
            $attempts = 1;
            $started = $now;
        } else {
            $attempts++;
        }
        $this->upsert('rateLimits', [
            'scope' => $scope,
            'subjectHash' => $hash,
            'windowStartedAt' => $started,
            'expiresAt' => $started + $windowSeconds,
            'attempts' => $attempts
        ]);
        if ($attempts > $maxAttempts) {
            throw new HttpError(429, $errorCode);
        }
    }

    public function rateClear(string $scope, string $subject): void
    {
        $this->delete('rateLimits', ['scope' => $scope, 'subjectHash' => hash('sha256', $subject)]);
    }

    /** @param array<string,mixed> $criteria @return array{0:string,1:list<mixed>} */
    private function where(string $table, array $criteria): array
    {
        $parts = [];
        $bindings = [];
        foreach ($criteria as $key => $value) {
            $column = $this->quote(self::column($table, (string) $key));
            if ($value === null) {
                $parts[] = $column . ' IS NULL';
                continue;
            }
            $parts[] = $column . ' = ?';
            $bindings[] = $value;
        }
        return [implode(' AND ', $parts), $bindings];
    }

    private function quote(string $identifier): string
    {
        return '`' . str_replace('`', '``', $identifier) . '`';
    }
}
