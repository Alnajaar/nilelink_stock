import type { AuthEnv, D1Database, D1Statement } from './security';

/**
 * Local-only D1 metering for the Workers Free capacity run.
 *
 * D1 only exposes `meta.rows_read` / `meta.rows_written` on result objects, and
 * `first()` returns the row without its meta. The wrapper therefore routes
 * `first()` through `all()` during the load test so every query reports real
 * D1 counters. It is enabled only when the local dev-auth bypass is already on,
 * and never changes production behaviour.
 */

export interface D1MeterStats {
  rowsRead: number;
  rowsWritten: number;
  statements: number;
}

interface D1MetaLike {
  meta?: {
    rows_read?: unknown;
    rows_written?: unknown;
  };
}

const ORIGINALS = new WeakMap<object, D1Statement>();

export interface MeteredRequest<T extends AuthEnv> {
  env: T;
  stats: D1MeterStats;
  finish(response: Response): Response;
}

export function beginD1Metering<T extends AuthEnv>(env: T): MeteredRequest<T> | null {
  // Belt and braces: a published worker must never expose this code path, even
  // if somebody accidentally sets POS_METER_D1 in a Pages dashboard.
  if (env.ALLOW_INSECURE_AUTH !== '1' || env.POS_METER_D1 !== '1' || !env.DB) return null;

  const stats: D1MeterStats = { rowsRead: 0, rowsWritten: 0, statements: 0 };
  const record = (result: unknown): void => {
    stats.statements += 1;
    const meta = (result as D1MetaLike)?.meta;
    if (meta && typeof meta.rows_read === 'number' && Number.isFinite(meta.rows_read)) {
      stats.rowsRead += meta.rows_read;
    }
    if (meta && typeof meta.rows_written === 'number' && Number.isFinite(meta.rows_written)) {
      stats.rowsWritten += meta.rows_written;
    }
  };

  const wrapStatement = (sql: string, statement: D1Statement): D1Statement => {
    const wrapped: D1Statement = {
      bind(...values: unknown[]): D1Statement {
        return wrapStatement(sql, statement.bind(...values));
      },
      async first<K>(): Promise<K | null> {
        const result = await statement.all<K>();
        record(result);
        return result.results[0] ?? null;
      },
      async all<K>(): Promise<{ results: K[]; success: boolean; meta?: {
        changes?: number; duration?: number; rows_read?: number; rows_written?: number;
      } }> {
        const result = await statement.all<K>();
        record(result);
        return result;
      },
      async run(): Promise<unknown> {
        const result = await statement.run();
        record(result);
        return result;
      }
    };
    ORIGINALS.set(wrapped, statement);
    return wrapped;
  };

  const database: D1Database = {
    prepare(sql: string): D1Statement {
      return wrapStatement(sql, env.DB!.prepare(sql));
    },
    async batch(statements: D1Statement[]): Promise<unknown[]> {
      const originals = statements.map(statement => ORIGINALS.get(statement as object) ?? statement);
      const results = await env.DB!.batch(originals);
      for (const result of results) record(result);
      return results;
    }
  };

  return {
    env: { ...env, DB: database },
    stats,
    finish(response: Response): Response {
      const decorated = new Response(response.body, response);
      decorated.headers.set('x-d1-rows-read', String(stats.rowsRead));
      decorated.headers.set('x-d1-rows-written', String(stats.rowsWritten));
      decorated.headers.set('x-d1-statements', String(stats.statements));
      return decorated;
    }
  };
}
