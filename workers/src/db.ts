import { Pool } from 'pg';

export const DEFAULT_DATABASE_URL = 'postgres://comp_pulse:comp_pulse@localhost:5432/comp_pulse';

/** Functions the application is allowed to invoke through the JSON bridge. */
export const SQL_FUNCTIONS = [
  'api_ingest_competition',
  'api_attach_forum_source',
  'api_list_competitions',
  'api_get_competition',
  'api_set_tracking',
  'api_review_queue',
  'api_review_competition',
  'api_dashboard_stats',
  'api_add_comment',
  'api_list_labels',
  'api_list_competition_types',
  'api_list_forums',
] as const;

export type SqlFunction = (typeof SQL_FUNCTIONS)[number];

export interface FunctionCaller {
  call<T>(fn: SqlFunction, payload?: Record<string, unknown>): Promise<T>;
}

const FUNCTION_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

export function createPool(connectionString = process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL): Pool {
  return new Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
}

export function createFunctionCaller(pool: Pool): FunctionCaller {
  return {
    async call<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
      if (!FUNCTION_PATTERN.test(fn) || !(SQL_FUNCTIONS as readonly string[]).includes(fn)) {
        throw new Error(`Refusing to call unknown database function: ${fn}`);
      }
      const result = await pool.query<{ result: T }>(`SELECT ${fn}($1::jsonb) AS result`, [
        JSON.stringify(payload),
      ]);
      return result.rows[0].result;
    },
  };
}
