/**
 * Applies the Supabase migrations and seed to the isolated test database.
 * The dev database is managed by `supabase db reset`. Safe to run repeatedly.
 *
 *   npm run db:apply
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

/** Directory of this file; used to find the repo's supabase/ folder. */
const HERE = dirname(fileURLToPath(import.meta.url));
const SUPABASE_DIR = join(HERE, '..', '..', 'supabase');

const DEFAULT_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const DEFAULT_TEST_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/comp_pulse_test';

/** Applied in order: the auth stub (no-op on real Supabase), then the migrations oldest first, then the seed. */
const SQL_FILES = [
  join('..', 'database', 'tools', 'auth-stub.sql'),
  join('migrations', '20250101000000_schema.sql'),
  join('migrations', '20250101000100_functions.sql'),
  join('migrations', '20250101000200_promoter_tier2.sql'),
  join('migrations', '20250101000300_listing_details.sql'),
  join('migrations', '20250101000400_published_management.sql'),
  join('migrations', '20250101000500_fill_gaps.sql'),
  join('migrations', '20250101000600_fill_gaps_answer_only.sql'),
  join('migrations', '20250101000700_route_listings.sql'),
  join('migrations', '20250101000800_sort_direction.sql'),
  join('migrations', '20250101000900_sibling_routes.sql'),
  join('migrations', '20250101001000_auth_profiles.sql'),
  join('migrations', '20250101001100_account_data.sql'),
  join('migrations', '20250101001200_competition_questions.sql'),
  join('migrations', '20250101001300_draw_date.sql'),
  join('migrations', '20250101001400_channel_merge_reason.sql'),
  'seed.sql',
];
/** Test-only sample data. Loaded into the test database only, never the dev database. */
const TEST_ONLY_FILES = [join('..', 'database', 'tests', 'sample-data.sql')];

/** Extracts the database name from a connection string. */
function databaseName(connectionString: string): string {
  const parsed = new URL(connectionString);
  return decodeURIComponent(parsed.pathname.replace(/^\//, ''));
}

/** Creates the target database if missing (connects to `postgres` to do so). Name is validated before use in DDL. */
async function ensureDatabase(connectionString: string): Promise<void> {
  const name = databaseName(connectionString);
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw new Error(`Unsafe database name: ${name}`);
  }

  const maintenance = new URL(connectionString);
  maintenance.pathname = '/postgres';
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`  created database ${name}`);
    }
  } finally {
    await client.end();
  }
}

/** Runs every SQL file against one database. Files are idempotent, so re-running is safe. */
async function applyTo(connectionString: string, files: string[]): Promise<void> {
  const name = databaseName(connectionString);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    // Older migrations re-run here define SQL functions over columns a later migration drops.
    await client.query('SET check_function_bodies = off');
    for (const file of files) {
      const sql = await readFile(join(SUPABASE_DIR, file), 'utf8');
      await client.query(sql);
      console.log(`  ${name} ← ${file}`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Entry point. Targets DATABASE_URL (the dev database) and TEST_DATABASE_URL
 * (comp_pulse_test). Requires `npm run db:up` to be running first.
 */
async function main(): Promise<void> {
  const devUrl = process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL;
  const testUrl = process.env['TEST_DATABASE_URL'] ?? DEFAULT_TEST_DATABASE_URL;
  await ensureDatabase(devUrl);
  await applyTo(devUrl, SQL_FILES);
  await ensureDatabase(testUrl);
  await applyTo(testUrl, [...SQL_FILES, ...TEST_ONLY_FILES]);
  console.log('Database ready.');
}

main().catch((error: unknown) => {
  console.error('Database apply failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
