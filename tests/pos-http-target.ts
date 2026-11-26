/**
 * Where the POS HTTP suite runs.
 *
 * Two targets implement the same interface:
 *   - `shim`     the production handler on node:sqlite, in one process;
 *   - `workerd`  `wrangler pages dev` on a real D1 database over real HTTP.
 *
 * The scenario in `pos-http-scenario.ts` only knows this interface, so the same
 * assertions run against both. Database checks that the browser cannot see go
 * through `query`, which reads the real miniflare SQLite file with
 * `wrangler d1 execute --local --json`.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { createPosBackend } from '../scripts/e2e-pos-backend';

export interface PosCallInit extends RequestInit {
  token?: string;
  overrideToken?: string;
}

export interface PosTarget {
  /** Shown in test output so a failure says which runtime broke. */
  label: string;
  call(path: string, init?: PosCallInit): Promise<Response>;
  query<T>(sql: string, ...params: Array<string | number>): Promise<T[]>;
  /** Runs a statement that must be rejected, e.g. an append-only guard. */
  execExpectError(sql: string, pattern: RegExp): Promise<void>;
  close(): Promise<void>;
}

export function hasExternalTarget(): boolean {
  return Boolean(process.env.POS_HTTP_BASE_URL);
}

export async function createTarget(): Promise<PosTarget> {
  const baseUrl = process.env.POS_HTTP_BASE_URL;
  return baseUrl ? createWorkerdTarget(baseUrl) : createShimTarget();
}

/* ------------------------------------------------------------------ *
 * node:sqlite shim
 * ------------------------------------------------------------------ */

async function createShimTarget(): Promise<PosTarget> {
  const backend = await createPosBackend();
  return {
    label: 'node:sqlite shim',
    call: (path, init = {}) => backend.call(path, init),
    async query<T>(sql: string, ...params: Array<string | number>): Promise<T[]> {
      return backend.sqlite.prepare(sql).all(...params) as T[];
    },
    async execExpectError(sql: string, pattern: RegExp): Promise<void> {
      assert.throws(() => backend.sqlite.prepare(sql).run(), pattern);
    },
    close: () => backend.close()
  };
}

/* ------------------------------------------------------------------ *
 * wrangler pages dev + real D1
 * ------------------------------------------------------------------ */

function sqlLiteral(value: string | number): string {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError(`Unsafe integer binding: ${value}`);
    return String(value);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

/** Interpolates `?` placeholders with escaped literals, in order. */
export function bindSql(sql: string, params: Array<string | number>): string {
  const parts = sql.split('?');
  if (parts.length - 1 !== params.length) {
    throw new Error(`Placeholder count ${parts.length - 1} != ${params.length} bindings`);
  }
  return parts.map((part, index) => (index === 0 ? part : `${sqlLiteral(params[index - 1])}${part}`)).join('');
}

interface D1Result {
  status: number;
  output: string;
}

function runD1Command(sql: string): D1Result {
  const directory = mkdtempSync(join(tmpdir(), 'pos-d1-'));
  const file = join(directory, 'statement.sql');
  writeFileSync(file, sql, 'utf8');
  const persist = resolve(process.env.POS_D1_PERSIST ?? '.wrangler/workerd-http');
  const database = process.env.POS_D1_DATABASE ?? 'nilelink-stock-production';
  const wranglerBin = resolve('node_modules/wrangler/bin/wrangler.js');
  try {
    // `node <wrangler.js> ...` with an argument array: no shell, so a workspace
    // path with a space survives intact.
    const result = spawnSync(process.execPath, [
      wranglerBin, 'd1', 'execute', database,
      '--local', '--persist-to', persist, '--json', '--file', file
    ], { encoding: 'utf8', cwd: process.cwd(), timeout: 180_000, env: process.env });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    return { status: result.status ?? 1, output };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function parseD1Rows<T>(output: string): T[] {
  const start = output.indexOf('[');
  const end = output.lastIndexOf(']');
  if (start === -1 || end === -1) throw new Error(`wrangler d1 execute returned no JSON:\n${output}`);
  const parsed = JSON.parse(output.slice(start, end + 1)) as Array<{ results?: T[] }>;
  return parsed.flatMap(entry => entry.results ?? []);
}

function isTransientSocketError(error: unknown): boolean {
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  const codes = ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET'];
  return codes.some(code =>
    (error as { code?: string } | null)?.code === code ||
    (cause as { code?: string } | null)?.code === code
  );
}

async function createWorkerdTarget(baseUrl: string): Promise<PosTarget> {
  return {
    label: `wrangler pages dev ${baseUrl}`,
    async call(path, init = {}) {
      const headers = new Headers(init.headers);
      headers.set('origin', baseUrl);
      // The D1 assertions shell out to wrangler and pause the test client. A
      // pooled socket can be closed by wrangler during that gap, so do not
      // reuse connections against the local dev server.
      headers.set('connection', 'close');
      if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
      if (init.token) headers.set('authorization', `Bearer ${init.token}`);
      if (init.overrideToken) headers.set('x-pos-manager-override', init.overrideToken);
      const trace = process.env.POS_TRACE_HTTP === '1';
      const method = init.method ?? 'GET';
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (trace) console.error(`[http:start] ${attempt} ${method} ${path}`);
        const started = Date.now();
        try {
          const response = await fetch(`${baseUrl}${path}`, {
            method,
            headers,
            body: init.body
          });
          if (trace) console.error(`[http:done] ${Date.now() - started}ms ${method} ${path}`);
          return response;
        } catch (error) {
          if (trace) console.error(`[http:error] ${Date.now() - started}ms ${method} ${path}: ${String(error)}`);
          if (attempt === 2 || !isTransientSocketError(error)) throw error;
        }
      }
      throw new Error(`unreachable: ${method} ${path}`);
    },
    async query<T>(sql: string, ...params: Array<string | number>): Promise<T[]> {
      const trace = process.env.POS_TRACE_HTTP === '1';
      if (trace) console.error(`[d1:start] ${sql.replace(/\s+/g, ' ').slice(0, 120)}`);
      const started = Date.now();
      const result = runD1Command(bindSql(sql, params));
      if (trace) console.error(`[d1:done] ${Date.now() - started}ms ${sql.replace(/\s+/g, ' ').slice(0, 80)}`);
      assert.equal(result.status, 0, `D1 query failed:\n${sql}\n${result.output}`);
      return parseD1Rows<T>(result.output);
    },
    async execExpectError(sql: string, pattern: RegExp): Promise<void> {
      const result = runD1Command(sql);
      assert.notEqual(result.status, 0, `D1 accepted a statement it should reject:\n${sql}`);
      assert.match(result.output, pattern);
    },
    async close() {
      // The server is owned by the runner script.
    }
  };
}
