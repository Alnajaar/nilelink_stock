<?php
declare(strict_types=1);

namespace NileLink\Pos;

use NileLink\Security\HttpError;

/**
 * File-backed POS store used only by the local development router. It mirrors
 * the normalized MySQL tables so the handlers behave identically in both
 * environments.
 */
final class LocalStore extends Store
{
    private int $depth = 0;
    /** @var array<string,mixed>|null */
    private ?array $transactionState = null;

    public function isLocal(): bool
    {
        return true;
    }

    public function transaction(callable $operation): mixed
    {
        if ($this->depth > 0) {
            return $operation($this);
        }
        $this->transactionState = LocalState::load();
        $this->depth++;
        try {
            $result = $operation($this);
            if (is_array($this->transactionState)) {
                LocalState::save($this->transactionState);
            }
            return $result;
        } finally {
            $this->depth--;
            $this->transactionState = null;
        }
    }

    public function select(string $table, array $criteria = [], array $options = []): array
    {
        $rows = $this->allRows($table);
        $filtered = [];
        foreach ($rows as $row) {
            if (self::matches($row, $criteria)) {
                $filtered[] = $row;
            }
        }
        $order = $options['order'] ?? [];
        if ($order !== []) {
            usort($filtered, static function (array $left, array $right) use ($order): int {
                foreach ($order as $entry) {
                    if (!is_array($entry) || !isset($entry[0])) {
                        continue;
                    }
                    $key = (string) $entry[0];
                    $a = $left[$key] ?? null;
                    $b = $right[$key] ?? null;
                    if (is_numeric($a) && is_numeric($b)) {
                        $comparison = (float) $a <=> (float) $b;
                    } else {
                        $comparison = strcasecmp((string) $a, (string) $b);
                    }
                    if ($comparison !== 0) {
                        return strtoupper((string) ($entry[1] ?? 'ASC')) === 'DESC'
                            ? -$comparison
                            : $comparison;
                    }
                }
                return 0;
            });
        }
        if (isset($options['limit'])) {
            $filtered = array_slice($filtered, 0, max(0, (int) $options['limit']));
        }
        return $filtered;
    }

    public function insert(string $table, array $row): void
    {
        $this->edit(static function (array &$state) use ($table, $row): void {
            self::writeRow($state, $table, $row);
        });
    }

    public function update(string $table, array $criteria, array $values): int
    {
        return (int) $this->edit(static function (array &$state) use ($table, $criteria, $values): int {
            $count = 0;
            foreach (self::writableRows($state, $table) as $index => $row) {
                if (!self::matches($row, $criteria)) {
                    continue;
                }
                self::writeRow($state, $table, array_merge($row, $values), $index);
                $count++;
            }
            return $count;
        });
    }

    public function delete(string $table, array $criteria): int
    {
        return (int) $this->edit(static function (array &$state) use ($table, $criteria): int {
            $rows = self::writableRows($state, $table);
            $remove = [];
            foreach ($rows as $index => $row) {
                if (self::matches($row, $criteria)) {
                    $remove[] = $index;
                }
            }
            foreach (array_reverse($remove) as $index) {
                self::removeRow($state, $table, $index);
            }
            return count($remove);
        });
    }

    public function upsert(string $table, array $row, array $assignments = []): void
    {
        $this->edit(static function (array &$state) use ($table, $row, $assignments): void {
            $keys = self::PRIMARY_KEYS[$table] ?? [];
            $criteria = [];
            foreach ($keys as $key) {
                $criteria[$key] = $row[$key] ?? null;
            }
            $rows = self::writableRows($state, $table);
            foreach ($rows as $index => $existing) {
                if (!self::matches($existing, $criteria)) {
                    continue;
                }
                $merged = $row;
                foreach ($existing as $key => $value) {
                    if (!array_key_exists($key, $merged)) {
                        $merged[$key] = $value;
                    }
                }
                foreach ($assignments as $key => $mode) {
                    if ($mode === 'increment') {
                        $merged[$key] = (int) ($existing[$key] ?? 0) + (int) ($row[$key] ?? 0);
                    }
                }
                self::writeRow($state, $table, $merged, $index);
                return;
            }
            self::writeRow($state, $table, $row);
        });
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
        $exceeded = (bool) $this->edit(static function (array &$state) use ($scope, $hash, $now, $maxAttempts, $windowSeconds): bool {
            $rows = $state['rateLimits'] ?? [];
            $index = null;
            foreach ($rows as $position => $row) {
                if (is_array($row) && ($row['scope'] ?? null) === $scope && ($row['subjectHash'] ?? null) === $hash) {
                    $index = $position;
                    break;
                }
            }
            $row = $index === null ? [] : $rows[$index];
            $started = (int) ($row['windowStartedAt'] ?? 0);
            $attempts = (int) ($row['attempts'] ?? 0);
            if ($index === null || $started + $windowSeconds <= $now) {
                $attempts = 1;
                $started = $now;
            } else {
                $attempts++;
            }
            $updated = [
                'scope' => $scope,
                'subjectHash' => $hash,
                'windowStartedAt' => $started,
                'expiresAt' => $started + $windowSeconds,
                'attempts' => $attempts
            ];
            if ($index === null) {
                $rows[] = $updated;
            } else {
                $rows[$index] = $updated;
            }
            $state['rateLimits'] = $rows;
            return $attempts > $maxAttempts;
        });
        if ($exceeded) {
            throw new HttpError(429, $errorCode);
        }
    }

    public function rateClear(string $scope, string $subject): void
    {
        $this->delete('rateLimits', ['scope' => $scope, 'subjectHash' => hash('sha256', $subject)]);
    }

    /** @param callable(array<string,mixed>):mixed $operation */
    private function edit(callable $operation): mixed
    {
        if ($this->depth > 0 && is_array($this->transactionState)) {
            $state =& $this->transactionState;
            return $operation($state);
        }
        return LocalState::mutate($operation);
    }

    /** @return list<array<string,mixed>> */
    private function allRows(string $table): array
    {
        $state = $this->depth > 0 && is_array($this->transactionState)
            ? $this->transactionState
            : LocalState::load();
        if ($table === 'branches') {
            $rows = [];
            foreach ($state['branches'] ?? [] as $group) {
                if (!is_array($group)) {
                    continue;
                }
                foreach ($group as $branch) {
                    if (is_array($branch)) {
                        $rows[] = $branch;
                    }
                }
            }
            return $rows;
        }
        if ($table === 'settings') {
            $rows = [];
            foreach ($state['settings'] ?? [] as $tenantId => $settings) {
                if (!is_array($settings)) {
                    continue;
                }
                $defaults = Support::defaultSettings();
                $view = Support::settingsView($settings);
                unset($defaults['lastChange']);
                $row = array_merge($defaults, $view, $settings, ['tenantId' => (string) $tenantId]);
                $row['lastChangeJson'] = $settings['lastChangeJson'] ?? null;
                $rows[] = $row;
            }
            return $rows;
        }
        $key = $table === 'inventory' ? 'products' : $table;
        $rows = $state[$key] ?? [];
        if (!is_array($rows)) {
            return [];
        }
        if ($table === 'users' || $table === 'tenants') {
            return array_values(array_filter($rows, 'is_array'));
        }
        return array_values(array_filter($rows, 'is_array'));
    }

    /**
     * @param array<string,mixed> $state
     * @return list<array<string,mixed>>
     */
    private static function writableRows(array &$state, string $table): array
    {
        if ($table === 'settings') {
            $rows = [];
            foreach ($state['settings'] ?? [] as $tenantId => $settings) {
                if (is_array($settings)) {
                    $rows[] = array_merge($settings, ['tenantId' => (string) $tenantId]);
                }
            }
            return $rows;
        }
        $key = $table === 'inventory' ? 'products' : $table;
        $rows = $state[$key] ?? [];
        return is_array($rows) ? array_values(array_filter($rows, 'is_array')) : [];
    }

    /** @param array<string,mixed> $state */
    private static function writeRow(array &$state, string $table, array $row, ?int $index = null): void
    {
        unset($row['lastChange']);
        if ($table === 'settings') {
            $tenantId = (string) ($row['tenantId'] ?? '');
            unset($row['tenantId']);
            if (!is_array($state['settings'] ?? null)) {
                $state['settings'] = [];
            }
            $state['settings'][$tenantId] = $row;
            return;
        }
        $key = $table === 'inventory' ? 'products' : $table;
        if (!is_array($state[$key] ?? null)) {
            $state[$key] = [];
        }
        if ($index !== null) {
            $state[$key][$index] = $row;
            return;
        }
        $state[$key][] = $row;
    }

    /** @param array<string,mixed> $state */
    private static function removeRow(array &$state, string $table, int $index): void
    {
        $key = $table === 'inventory' ? 'products' : $table;
        if (is_array($state[$key] ?? null) && array_key_exists($index, $state[$key])) {
            unset($state[$key][$index]);
            $state[$key] = array_values($state[$key]);
        }
    }

    /** @param array<string,mixed> $row @param array<string,mixed> $criteria */
    private static function matches(array $row, array $criteria): bool
    {
        foreach ($criteria as $key => $value) {
            if (is_array($value)) {
                if (!in_array($row[$key] ?? null, $value, false)) {
                    return false;
                }
                continue;
            }
            if (($row[$key] ?? null) != $value) {
                return false;
            }
        }
        return true;
    }
}
