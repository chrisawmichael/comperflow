/**
 * Applies schema, functions and seed data to the local database and to the
 * isolated test database. Safe to run repeatedly.
 *
 *   npm run db:apply
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATABASE_DIR = join(HERE, '..');

const DEFAULT_DATABASE_URL = 'postgres://comp_pulse:comp_pulse@localhost:5432/comp_pulse';
const DEFAULT_TEST_DATABASE_URL = 'postgres://comp_pulse:comp_pulse@localhost:5432/comp_pulse_test';

const SQL_FILES = ['schema.sql', join('functions', 'index.sql'), 'seed.sql'];

function databaseName(connectionString: string): string {
  const parsed = new URL(connectionString);
  return decodeURIComponent(parsed.pathname.replace(/^\//, ''));
}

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

async function applyTo(connectionString: string): Promise<void> {
  const name = databaseName(connectionString);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    for (const file of SQL_FILES) {
      const sql = await readFile(join(DATABASE_DIR, file), 'utf8');
      await client.query(sql);
      console.log(`  ${name} ← ${file}`);
    }
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const targets = [
    process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL,
    process.env['TEST_DATABASE_URL'] ?? DEFAULT_TEST_DATABASE_URL,
  ];

  for (const target of targets) {
    await ensureDatabase(target);
    await applyTo(target);
  }
  console.log('Database ready.');
}

main().catch((error: unknown) => {
  console.error('Database apply failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
