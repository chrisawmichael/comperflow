/**
 * Integration tests for competition_questions (migration 20250101001200).
 * Run with `npm run test:db` after `npm run db:apply`.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Client } from 'pg';
import type {
  Competition,
  EntryQuestion,
  ExtractedCompetitionDraft,
  IngestCompetitionResponse,
} from '../../libs/shared-models';

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/comp_pulse_test';
const MIGRATIONS_DIR = join(__dirname, '..', '..', 'supabase', 'migrations');
const MIGRATION = join(MIGRATIONS_DIR, '20250101001200_competition_questions.sql');
/** Every migration after MIGRATION. Re-running MIGRATION replaces functions they redefine, so they are re-applied after it, in order. */
const LATER_MIGRATIONS = readdirSync(MIGRATIONS_DIR)
  .filter((file) => file.endsWith('.sql') && file > '20250101001200_competition_questions.sql')
  .sort()
  .map((file) => join(MIGRATIONS_DIR, file));

let db: Client;

async function call<T>(fn: string, payload: Record<string, unknown> = {}): Promise<T> {
  const result = await db.query<{ result: T }>(`SELECT ${fn}($1::jsonb) AS result`, [JSON.stringify(payload)]);
  return result.rows[0].result;
}

function q(question: string | null, answer: string | null, kind: EntryQuestion['kind'] = 'question'): EntryQuestion {
  return { question, answer, kind };
}

function draft(entryQuestions: readonly EntryQuestion[], title = 'DBTest Questions'): ExtractedCompetitionDraft {
  return {
    title,
    description: 'A test listing created by the question tests.',
    url: `https://dbtest.example.com/${randomUUID()}`,
    endDate: null,
    labels: ['other'],
    entryFrequency: 'one-off',
    prizeValue: null,
    prizeDescription: null,
    entryQuestions,
  };
}

async function ingest(entryQuestions: readonly EntryQuestion[], title?: string): Promise<IngestCompetitionResponse> {
  return call<IngestCompetitionResponse>('api_ingest_competition', {
    source: 'qtest',
    draft: draft(entryQuestions, title),
  });
}

async function fill(competitionId: string, entryQuestions: readonly EntryQuestion[]) {
  return call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
    competitionId,
    draft: draft(entryQuestions),
  });
}

async function review(competitionId: string, overrides: Record<string, unknown>) {
  return call<{ competition: Competition }>('api_review_competition', { competitionId, action: 'save', overrides });
}

const BOOM = [
  q("Who sang the UK's 1969 Eurovision entry?", 'Lulu'),
  q('Which Prime Minister followed Harold Wilson in 1970?', 'Edward Heath'),
  q('The single Baker Street came from which album?', 'City to City'),
  q('"Dad, do you know the piano\'s on my foot" was a line from a TV ad for which company?', 'PG Tips'),
];

before(async () => {
  db = new Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
});
beforeEach(async () => {
  await db.query("DELETE FROM competitions WHERE source LIKE 'qtest%'");
});
after(async () => {
  await db.query("DELETE FROM competitions WHERE source LIKE 'qtest%'");
  await db.end();
});

describe('competition_questions schema', () => {
  it('has dropped the old columns', async () => {
    const result = await db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'competitions' AND column_name IN ('entry_question', 'entry_answer')",
    );
    assert.equal(result.rowCount, 0);
  });

  it('is safe to run the migration twice and leaves rows unchanged', async () => {
    const { competitionId } = await ingest(BOOM);
    const sql = await readFile(MIGRATION, 'utf8');
    await db.query(sql);
    await db.query(sql);
    for (const file of LATER_MIGRATIONS) {
      await db.query(await readFile(file, 'utf8'));
    }
    const rows = await db.query('SELECT count(*)::int AS n FROM competition_questions WHERE competition_id = $1', [
      competitionId,
    ]);
    assert.equal(rows.rows[0].n, 4);
  });

  it('removes the rows with the competition', async () => {
    const { competitionId } = await ingest(BOOM);
    await call('api_delete_competition', { competitionId });
    const rows = await db.query('SELECT 1 FROM competition_questions WHERE competition_id = $1', [competitionId]);
    assert.equal(rows.rowCount, 0);
  });

  it('gives anon and authenticated no table privilege and no helper EXECUTE', async () => {
    const roles = await db.query("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')");
    for (const { rolname } of roles.rows as { rolname: string }[]) {
      const table = await db.query(
        "SELECT has_table_privilege($1, 'competition_questions', 'SELECT, INSERT, UPDATE, DELETE') AS allowed",
        [rolname],
      );
      assert.equal(table.rows[0].allowed, false, `${rolname} table access`);
      for (const fn of [
        'competition_question_key(text)',
        'competition_questions_normalise(jsonb)',
        'competition_questions_json(uuid)',
        'competition_questions_fill(uuid, jsonb)',
        'competition_questions_replace(uuid, jsonb)',
      ]) {
        const exec = await db.query("SELECT has_function_privilege($1, $2, 'EXECUTE') AS allowed", [rolname, fn]);
        assert.equal(exec.rows[0].allowed, false, `${rolname} execute ${fn}`);
      }
    }
    const rls = await db.query("SELECT relrowsecurity FROM pg_class WHERE relname = 'competition_questions'");
    assert.equal(rls.rows[0].relrowsecurity, true);
  });
});

describe('ingest', () => {
  it('stores an ordered list and returns it in competition_json', async () => {
    const result = await ingest(BOOM);
    assert.deepEqual(result.competition.entryQuestions, BOOM);
    const detail = await call<{ competition: Competition }>('api_get_competition', {
      competitionId: result.competitionId,
    });
    assert.deepEqual(detail.competition.entryQuestions, BOOM);
  });

  it('trims, drops empty rows and repeated questions, and caps at 10', async () => {
    const many = Array.from({ length: 14 }, (_, i) => q(`Question number ${String.fromCharCode(97 + i)}?`, `A${i}`));
    const result = await ingest([
      q('  Padded?  ', ' yes '),
      q(null, null),
      q('padded', 'other'),
      q('   ', '   '),
      ...many,
    ]);
    const list = result.competition.entryQuestions;
    assert.equal(list.length, 10);
    assert.deepEqual(list[0], q('Padded?', 'yes'));
    assert.equal(list[1].question, 'Question number a?');
  });

  it('reads an unknown kind as question and keeps a tie-breaker', async () => {
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'qtest',
      draft: {
        ...draft([]),
        entryQuestions: [
          { question: 'Odd kind?', answer: 'x', kind: 'mystery' },
          { question: 'Finish the sentence: I love this because...', answer: null, kind: 'tiebreaker' },
        ],
      },
    });
    assert.deepEqual(result.competition.entryQuestions, [
      q('Odd kind?', 'x'),
      q('Finish the sentence: I love this because...', null, 'tiebreaker'),
    ]);
  });

  it('gives an empty list when entryQuestions is missing or not an array', async () => {
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'qtest',
      draft: { ...draft([]), entryQuestions: 'nope' },
    });
    assert.deepEqual(result.competition.entryQuestions, []);
  });
});

describe('fill', () => {
  it('adds only the missing questions on a second Boom Radio capture', async () => {
    const { competitionId } = await ingest(BOOM);
    const reworded = [
      q("who sang the uk's 1969 eurovision entry? Options: Lulu / Sandie Shaw / Cilla Black", null),
      q('Which Prime Minister followed Harold Wilson in 1970', null),
      q('The single "Baker Street" came from which album?', 'Wrong'),
      q('"Dad, do you know the piano\'s on my foot" was a line from a TV ad for which company?', null),
      q('Finish the sentence: I love Boom Radio because...', null, 'tiebreaker'),
    ];
    const second = await fill(competitionId, reworded);
    assert.deepEqual(second.filled, ['entryQuestions']);
    assert.deepEqual(second.competition.entryQuestions, [
      ...BOOM,
      q('Finish the sentence: I love Boom Radio because...', null, 'tiebreaker'),
    ]);
    const third = await fill(competitionId, reworded);
    assert.deepEqual(third.filled, []);
  });

  it('fills an answer only when the row has none, and never overwrites', async () => {
    const { competitionId } = await ingest([q('Capital of France?', null), q('Capital of Spain?', 'Madrid')]);
    const result = await fill(competitionId, [q('Capital of France?', 'Paris'), q('Capital of Spain?', 'Lisbon')]);
    assert.deepEqual(result.filled, ['entryQuestions']);
    assert.deepEqual(result.competition.entryQuestions, [q('Capital of France?', 'Paris'), q('Capital of Spain?', 'Madrid')]);
  });

  it('lets a question adopt an answer-only row and skips answer-only items otherwise', async () => {
    const { competitionId } = await ingest([q(null, 'CEWE PHOTOBOOK')]);
    const adopted = await fill(competitionId, [q('Which product is the prize?', 'CEWE PHOTOBOOK')]);
    assert.deepEqual(adopted.competition.entryQuestions, [q('Which product is the prize?', 'CEWE PHOTOBOOK')]);
    const skipped = await fill(competitionId, [q(null, 'Something else')]);
    assert.deepEqual(skipped.filled, []);
  });

  it('stores an answer-only entry from a forum capture of a new listing, and fills it into an existing one with no rows', async () => {
    const first = await ingest([q(null, 'All of the above')]);
    assert.deepEqual(first.competition.entryQuestions, [q(null, 'All of the above')]);
    const { competitionId } = await ingest([]);
    const filled = await fill(competitionId, [q(null, 'All of the above')]);
    assert.deepEqual(filled.filled, ['entryQuestions']);
    assert.deepEqual(filled.competition.entryQuestions, [q(null, 'All of the above')]);
    const again = await fill(competitionId, [q(null, 'All of the above')]);
    assert.deepEqual(again.filled, []);
  });
  it('stops appending at 10 rows', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => q(`Filler question ${String.fromCharCode(97 + i)}?`, null));
    const { competitionId } = await ingest(ten);
    const result = await fill(competitionId, [q('One question too many?', 'x')]);
    assert.deepEqual(result.filled, []);
    assert.equal(result.competition.entryQuestions.length, 10);
  });
});

describe('review save', () => {
  it('replaces, reorders and clears the list', async () => {
    const { competitionId } = await ingest(BOOM);
    const replaced = await review(competitionId, { entryQuestions: [q('Only one?', 'yes')] });
    assert.deepEqual(replaced.competition.entryQuestions, [q('Only one?', 'yes')]);
    const reordered = await review(competitionId, { entryQuestions: [BOOM[2], BOOM[0], q('Last?', null, 'tiebreaker')] });
    assert.deepEqual(reordered.competition.entryQuestions, [BOOM[2], BOOM[0], q('Last?', null, 'tiebreaker')]);
    const untouched = await review(competitionId, { title: 'DBTest Renamed' });
    assert.equal(untouched.competition.entryQuestions.length, 3);
    const cleared = await review(competitionId, { entryQuestions: [] });
    assert.deepEqual(cleared.competition.entryQuestions, []);
  });

  it('rejects a list that is not an array with 22023', async () => {
    const { competitionId } = await ingest(BOOM);
    await assert.rejects(review(competitionId, { entryQuestions: 'nope' }), (error: { code?: string }) => {
      assert.equal(error.code, '22023');
      return true;
    });
    const detail = await call<{ competition: Competition }>('api_get_competition', { competitionId });
    assert.equal(detail.competition.entryQuestions.length, 4);
  });
});
