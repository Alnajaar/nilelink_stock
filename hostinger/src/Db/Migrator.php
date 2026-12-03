<?php
declare(strict_types=1);

namespace NileLink\Db;

use PDO;
use RuntimeException;
use Throwable;

final class Migrator
{
    private const MIGRATION_PATTERN = '/^\d{3}_[A-Za-z0-9_-]+\.sql$/';

    public function __construct(private readonly PDO $connection)
    {
    }

    public function ensureMigrationTable(): void
    {
        $this->connection->exec(
            'CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(16) NOT NULL PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  applied_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        );
    }

    /**
     * @return array{applied: list<string>, pending: list<string>, skipped: list<string>}
     */
    public function run(string $sqlDirectory, bool $dryRun = false): array
    {
        if ($dryRun) {
            $applied = $this->readAppliedVersions();
        } else {
            $this->ensureMigrationTable();
            $applied = $this->readAppliedVersions();
        }

        $files = $this->migrationFiles($sqlDirectory);
        $result = ['applied' => [], 'pending' => [], 'skipped' => []];

        foreach ($files as $version => $path) {
            $checksum = hash_file('sha256', $path);
            if ($checksum === false) {
                throw new RuntimeException('Unable to checksum migration ' . $version . '.');
            }

            if (isset($applied[$version])) {
                if (!hash_equals($applied[$version], $checksum)) {
                    throw new RuntimeException(
                        'Checksum mismatch for migration ' . $version . '. Forward-only migration refused.'
                    );
                }
                $result['skipped'][] = $version;
                continue;
            }

            $statements = SqlScript::readStatements($path);
            if ($dryRun) {
                $result['pending'][] = $version;
                continue;
            }

            foreach ($statements as $index => $sql) {
                try {
                    $this->connection->exec($sql);
                } catch (Throwable $exception) {
                    throw new RuntimeException(
                        'Migration ' . $version . ' failed at statement ' . ($index + 1) . '.',
                        0,
                        $exception
                    );
                }
            }

            $insert = $this->connection->prepare(
                'INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, ?, ?)'
            );
            $insert->execute([$version, $checksum, gmdate('Y-m-d H:i:s')]);
            $result['applied'][] = $version;
        }

        return $result;
    }

    public function hasMigration(string $version): bool
    {
        if (!$this->migrationTableExists()) {
            return false;
        }

        $statement = $this->connection->prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
        $statement->execute([$version]);
        return $statement->fetchColumn() !== false;
    }

    /** @return array<string, string> */
    private function readAppliedVersions(): array
    {
        if (!$this->migrationTableExists()) {
            return [];
        }

        $applied = [];
        $statement = $this->connection->query('SELECT version, checksum FROM schema_migrations');
        foreach ($statement->fetchAll() as $row) {
            $applied[(string) $row['version']] = (string) $row['checksum'];
        }

        return $applied;
    }

    private function migrationTableExists(): bool
    {
        $statement = $this->connection->prepare(
            'SELECT COUNT(*) FROM information_schema.TABLES
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?'
        );
        $statement->execute(['schema_migrations']);
        return (int) $statement->fetchColumn() > 0;
    }

    /** @return array<string, string> */
    private function migrationFiles(string $sqlDirectory): array
    {
        $entries = scandir($sqlDirectory);
        if ($entries === false) {
            throw new RuntimeException('Unable to read the SQL directory.');
        }

        $files = [];
        foreach ($entries as $entry) {
            if (!preg_match(self::MIGRATION_PATTERN, $entry, $matches)) {
                continue;
            }
            $version = $matches[0] === $entry ? explode('_', $entry, 2)[0] : '';
            $files[$version] = rtrim($sqlDirectory, '/\\') . DIRECTORY_SEPARATOR . $entry;
        }

        ksort($files);
        return $files;
    }
}
