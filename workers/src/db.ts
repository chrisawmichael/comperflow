/**
 * Database bridge: the only code in the workers package that talks to Postgres.
 *
 * What it is: a thin JSON-in / JSON-out wrapper over the `api_*` functions in
 * supabase/migrations/20250101000100_functions.sql. The API (api.ts), capture
 * service (capture.ts) and CLI pipeline (pipeline.ts) all go through it, so no
 * SQL exists anywhere else in the app.
 *
 * How to use it:
 *   const pool = createPool();                  // reads DATABASE_URL
 *   const db = createFunctionCaller(pool);
 *   const page = await db.call('api_list_competitions', { limit: 20 });
 *
 * Safety: only names in SQL_FUNCTIONS can be called, and the payload always
 * travels as a single bound jsonb parameter, so callers cannot inject SQL.
 */
import { Pool } from 'pg';

/**
 * Local Supabase Postgres (`supabase start`, port 54322). Override with the
 * DATABASE_URL environment variable, e.g. for a hosted database.
 */
export const DEFAULT_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/** Functions read-api may call: queries only. */
export const READ_FUNCTIONS = [
  'api_list_competitions',
  'api_get_competition',
  'api_auth_identity',
  'api_export_my_data',
  'api_review_queue',
  'api_dashboard_stats',
  'api_label_suggestions',
  'api_list_labels',
  'api_list_competition_types',
  'api_list_forums',
] as const;

/** Functions ingest-api may call: every write, plus the identity lookup used for admin checks. */
export const INGEST_FUNCTIONS = [
  'api_ingest_competition',
  'api_attach_forum_source',
  'api_fill_competition_gaps',
  'api_set_tracking',
  'api_delete_account',
  'api_review_competition',
  'api_delete_competition',
  'api_add_comment',
  'api_auth_identity',
] as const;

/** Every function the application may invoke through the JSON bridge (union of both services). */
export const SQL_FUNCTIONS = [...new Set([...READ_FUNCTIONS, ...INGEST_FUNCTIONS])] as [
  (typeof READ_FUNCTIONS)[number] | (typeof INGEST_FUNCTIONS)[number],
  ...((typeof READ_FUNCTIONS)[number] | (typeof INGEST_FUNCTIONS)[number])[],
];

export type SqlFunction = (typeof SQL_FUNCTIONS)[number];

/** Calls one allowlisted database function and returns its parsed JSON result. */
export interface FunctionCaller {
  call<T>(fn: SqlFunction, payload?: Record<string, unknown>): Promise<T>;
}

/** Second guard on function names: plain lowercase identifiers only. */
const FUNCTION_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

/** Creates the shared connection pool (max 10 connections, 30s idle timeout). Create one per process. */
export function createPool(connectionString = process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL): Pool {
  return new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
}

/**
 * Builds a FunctionCaller on a pool. Runs `SELECT <fn>($1::jsonb)`; the function
 * name is validated against the allowlist (default: all functions; each service passes its own) (it cannot be a bound parameter) and
 * the payload is bound. Database errors (e.g. SQLSTATE 22023) propagate to the
 * caller, which maps them to HTTP errors.
 */
export function createFunctionCaller(
  pool: Pick<Pool, 'query'>,
  allowed: readonly string[] = SQL_FUNCTIONS,
): FunctionCaller {
  return {
    async call<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
      if (!FUNCTION_PATTERN.test(fn) || !allowed.includes(fn)) {
        throw new Error(`Refusing to call unknown database function: ${fn}`);
      }
      const result = await pool.query<{ result: T }>(`SELECT ${fn}($1::jsonb) AS result`, [
        JSON.stringify(payload),
      ]);
      return result.rows[0].result;
    },
  };
}
