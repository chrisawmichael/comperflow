import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INGEST_FUNCTIONS, READ_FUNCTIONS, SQL_FUNCTIONS, createFunctionCaller, type SqlFunction } from '../src/db';

function fakePool() {
  const queries: string[] = [];
  return {
    queries,
    pool: {
      async query(sql: string) {
        queries.push(sql);
        return { rows: [{ result: { ok: true } }] };
      },
    } as never,
  };
}

describe('function allowlists', () => {
  it('lets the read allowlist call reads and rejects writes', async () => {
    const { pool, queries } = fakePool();
    const caller = createFunctionCaller(pool, READ_FUNCTIONS);
    assert.deepEqual(await caller.call('api_list_competitions', {}), { ok: true });
    await assert.rejects(caller.call('api_ingest_competition', {}), /unknown database function/);
    assert.equal(queries.length, 1);
  });

  it('lets the ingest allowlist call writes and rejects reads', async () => {
    const { pool, queries } = fakePool();
    const caller = createFunctionCaller(pool, INGEST_FUNCTIONS);
    await caller.call('api_ingest_competition', {});
    await assert.rejects(caller.call('api_list_competitions', {}), /unknown database function/);
    assert.equal(queries.length, 1);
  });

  it('rejects names outside the union and malformed names', async () => {
    const { pool } = fakePool();
    for (const caller of [
      createFunctionCaller(pool),
      createFunctionCaller(pool, READ_FUNCTIONS),
      createFunctionCaller(pool, INGEST_FUNCTIONS),
    ]) {
      await assert.rejects(caller.call('api_drop_everything' as SqlFunction, {}));
      await assert.rejects(caller.call('api_list_labels; DROP TABLE x' as SqlFunction, {}));
    }
  });

  it('keeps SQL_FUNCTIONS as the union of both lists', () => {
    assert.deepEqual(
      [...SQL_FUNCTIONS].sort(),
      [...new Set([...READ_FUNCTIONS, ...INGEST_FUNCTIONS])].sort(),
    );
  });
});
