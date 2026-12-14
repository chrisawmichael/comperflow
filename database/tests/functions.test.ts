/**
 * Integration tests against the real pgvector container.
 * Run with `npm run db:test` (alias: `npm run test:db`).
 *
 * A dedicated `comperflow_test` database is used so the demo data stays clean.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Client } from 'pg';
import { canonicalizeUrl } from '../../libs/ingest-core/canonicalize';
import { URL_FIXTURES } from '../../libs/ingest-core/specs/url-fixtures';
import type {
  Competition,
  DashboardStats,
  DedupEvent,
  ExtractedCompetitionDraft,
  IngestCompetitionResponse,
  ListCompetitionsResponse,
  ReviewQueueResponse,
  SetTrackingResponse,
} from '../../libs/shared-models';

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/comperflow_test';

const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
const SEEDED_GAMING_ID = '20000000-0000-4000-8000-000000000004';

let db: Client;

async function call<T>(fn: string, payload: Record<string, unknown> = {}): Promise<T> {
  const result = await db.query<{ result: T }>(`SELECT ${fn}($1::jsonb) AS result`, [JSON.stringify(payload)]);
  return result.rows[0].result;
}

/** Creates an auth user (the trigger creates the profile) and returns its id. */
async function createAuthUser(
  email: string,
  options: { metadata?: Record<string, unknown>; confirmed?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, email_confirmed_at)
     VALUES ($1, 'authenticated', 'authenticated', $2, $3::jsonb, ${options.confirmed === false ? 'NULL' : 'now()'})`,
    [id, email, JSON.stringify(options.metadata ?? {})],
  );
  return id;
}
/** Runs queries as the `authenticated` role with the given user's JWT subject, inside a rolled-back transaction. */
async function asAuthenticated<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE authenticated');
    await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId })]);
    return await work();
  } finally {
    await db.query('ROLLBACK');
  }
}
async function cleanup(): Promise<void> {
  await db.query("DELETE FROM competitions WHERE source LIKE 'dbtest%'");
  await db.query("DELETE FROM auth.users WHERE email LIKE 'dbtest%'");

  // Restore the demo user's tracking so tests are order-independent.
  await db.query(
    `INSERT INTO competition_tracking (user_id, competition_id, state) VALUES
       ($1, '20000000-0000-4000-8000-000000000004', 'entered'),
       ($1, '20000000-0000-4000-8000-000000000005', 'ignored'),
       ($1, '20000000-0000-4000-8000-000000000007', 'entered')
     ON CONFLICT (user_id, competition_id) DO UPDATE SET state = EXCLUDED.state`,
    [DEMO_USER_ID],
  );
}

function embedding(activeIndex: number): number[] {
  const vector = new Array<number>(768).fill(0);
  vector[activeIndex] = 1;
  return vector;
}

function draft(overrides: Partial<ExtractedCompetitionDraft> = {}): ExtractedCompetitionDraft {
  return {
    title: 'DBTest win a luxury spa weekend',
    description: 'A test listing created by the database integration suite.',
    url: `https://dbtest.example.com/${randomUUID()}`,
    endDate: null,
    labels: ['holidays'],
    entryFrequency: 'one-off',
    prizeValue: 500,
    prizeDescription: 'A spa weekend for two',
    entryQuestions: [],
    ...overrides,
  };
}

before(async () => {
  db = new Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
});

beforeEach(async () => {
  await cleanup();
});

after(async () => {
  await cleanup();
  await db.end();
});

describe('canonicalize_url (SQL) matches the TypeScript implementation', () => {
  it('produces identical canonical URLs for every shared fixture', async () => {
    for (const fixture of URL_FIXTURES) {
      const result = await db.query<{ canonical: string }>('SELECT canonicalize_url($1) AS canonical', [
        fixture.input,
      ]);
      assert.equal(result.rows[0].canonical, fixture.canonical, `SQL canonicalization of ${fixture.input}`);
      assert.equal(result.rows[0].canonical, canonicalizeUrl(fixture.input), `TS canonicalization of ${fixture.input}`);
    }
  });

  it('computes the same SHA-256 hash as Node', async () => {
    const url = 'https://www.DBTest.example.com/win/?utm_source=x&fbclid=y';
    const expected = createHash('sha256').update(canonicalizeUrl(url), 'utf8').digest('hex');
    const result = await db.query<{ hash: string }>('SELECT url_sha256($1) AS hash', [url]);
    assert.equal(result.rows[0].hash, expected);
  });

  it('rejects unsupported protocols', async () => {
    await assert.rejects(db.query("SELECT canonicalize_url('ftp://example.com/x')"), /Unsupported URL protocol/);
  });
  it('rejects a mailto link without one plain address or with a broken subject', async () => {
    for (const bad of ['mailto:', 'mailto:nope', 'mailto:a@b.com,c@d.com', 'mailto:a@b.com?subject=%E0%A4%A']) {
      await assert.rejects(db.query('SELECT canonicalize_url($1)', [bad]), /Invalid URL/, bad);
    }
  });
  it('lists the same competition once for one mailto address and subject, and apart for another week', async () => {
    const week49 = draft({ url: 'mailto:Crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049' });
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-mailto-1',
      draft: week49,
    });
    assert.equal(first.decision, 'inserted');
    assert.equal(first.competition?.url, week49.url);
    const again = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-mailto-2',
      draft: { ...week49, title: 'DBTest crossword again', url: 'mailto:crossword@radiotimes.com?subject=CROSSWORD+WEEK+49' },
    });
    assert.equal(again.decision, 'duplicate');
    assert.equal(again.tier, 1);
    const next = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-mailto-3',
      draft: { ...week49, title: 'DBTest crossword next week', url: 'mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2050' },
    });
    assert.equal(next.decision, 'inserted');
  });
});

describe('api_ingest_competition — dedup funnel', () => {
  it('inserts a new listing as PENDING', async () => {
    const input = draft();
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-1',
      draft: input,
    });

    assert.equal(result.decision, 'inserted');
    assert.equal(result.tier, null);
    assert.equal(result.channelAppended, false);
    assert.ok(result.competition);
    assert.equal(result.competition.status, 'pending');
    assert.equal(result.competition.trackingState, 'neutral');
    assert.equal(result.competition.channelCount, 1);
  });

  it('stores entry details and ignores out-of-range values', async () => {
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-details',
      draft: draft({
        url: 'https://dbtest.example.com/details',
        competitionType: 'instagram',
        startDate: '2099-01-01',
        winnersCount: 3,
        minAge: 18,
        eligibility: 'UK residents only',
        purchaseRequired: false,
        accountRequired: true,
        entryRequirements: ['Follow @acme', 'Tag a friend', 'Follow @acme', '  '],
        termsUrl: 'https://dbtest.example.com/terms',
      }),
    });
    const c = result.competition!;
    assert.equal(c.competitionType, 'instagram');
    assert.equal(c.startDate, '2099-01-01');
    assert.equal(c.winnersCount, 3);
    assert.equal(c.minAge, 18);
    assert.equal(c.eligibility, 'UK residents only');
    assert.equal(c.purchaseRequired, false);
    assert.equal(c.accountRequired, true);
    assert.deepEqual([...(c.entryRequirements ?? [])].sort(), ['Follow @acme', 'Tag a friend']);
    assert.equal(c.termsUrl, 'https://dbtest.example.com/terms');
    const bad = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-details-bad',
      draft: draft({
        url: 'https://dbtest.example.com/details-bad',
        winnersCount: 0,
        minAge: 500,
        termsUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(bad.competition!.winnersCount, null);
    assert.equal(bad.competition!.minAge, null);
    assert.equal(bad.competition!.termsUrl, null);
    assert.equal(bad.competition!.purchaseRequired, null);
  });
  it('Tier 1: collapses tracking-parameter variants onto one record', async () => {
    const first = draft({
      url: 'https://dbtest.example.com/tier-one?utm_source=newsletter',
    });
    const inserted = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t1-a',
      draft: first,
    });

    const variant = draft({
      url: 'https://www.dbtest.example.com/tier-one/?fbclid=abcdef&utm_campaign=spring',
    });
    const duplicate = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t1-b',
      draft: variant,
    });

    assert.equal(duplicate.competitionId, inserted.competitionId);
    assert.equal(duplicate.decision, 'duplicate');
    assert.equal(duplicate.tier, 1);
    // A pure tracking variant shares the same canonical channel, so no duplicate
    // channel row is created — the raw variant is kept in the audit trail instead.
    assert.equal(duplicate.channelAppended, false);

    const counts = await db.query<{ competitions: string; channels: string }>(
      `SELECT
         (SELECT count(*) FROM competitions WHERE canonical_url = canonicalize_url($1)) AS competitions,
         (SELECT count(*) FROM competition_channels WHERE competition_id = $2) AS channels`,
      [first.url, inserted.competitionId],
    );
    assert.equal(counts.rows[0].competitions, '1');
    assert.equal(counts.rows[0].channels, '1');
  });

  it('Tier 2: merges listings from the same promoter, date and website with alike titles', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-a',
      draft: draft({
        title: 'Win a Hampers Galore voucher',
        promoter: 'Acme Foods Ltd',
        endDate: '2099-12-31',
        url: 'https://dbtest.example.com/promoter-a',
      }),
      embedding: embedding(4),
    });
    const same = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-b',
      draft: draft({
        title: 'Totally different wording',
        promoter: 'acme foods ltd.',
        endDate: '2099-12-31',
        url: 'https://www.dbtest.example.com/promoter-b',
      }),
      embedding: embedding(4),
    });
    assert.equal(same.decision, 'merged');
    assert.equal(same.tier, 2);
    assert.equal(same.competitionId, first.competitionId);
    assert.equal(same.channelAppended, true);
    assert.equal(same.similarity, 1);
    // The same promoter and closing date with an unrelated title is a different prize.
    const differentPrize = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-e',
      draft: draft({
        title: 'Win a cosy night candle',
        promoter: 'Acme Foods Ltd',
        endDate: '2099-12-31',
        url: 'https://dbtest.example.com/promoter-e',
      }),
      embedding: embedding(5),
    });
    assert.equal(differentPrize.decision, 'inserted');
    assert.notEqual(differentPrize.competitionId, first.competitionId);
    // Without an embedding the titles cannot be compared, so tier 2 never merges.
    const noEmbedding = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-f',
      draft: draft({
        title: 'Win a Hampers Galore voucher',
        promoter: 'Acme Foods Ltd',
        endDate: '2099-12-31',
        url: 'https://dbtest.example.com/promoter-f',
      }),
    });
    assert.equal(noEmbedding.decision, 'inserted');
    const otherDate = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-c',
      draft: draft({
        promoter: 'Acme Foods Ltd',
        endDate: '2099-11-30',
        url: 'https://dbtest.example.com/promoter-c',
      }),
    });
    assert.equal(otherDate.decision, 'inserted');
    const noPromoter = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2p-d',
      draft: draft({
        promoter: null,
        endDate: '2099-12-31',
        url: 'https://dbtest.example.com/promoter-d',
      }),
    });
    assert.equal(noPromoter.decision, 'inserted');
  });
  it('Tier 3: clusters semantically similar listings at 85% cosine similarity', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2-a',
      draft: draft({
        title: 'Win a luxury spa weekend',
        url: 'https://dbtest.example.com/semantic-a',
      }),
      embedding: embedding(0),
    });

    const nearDuplicate = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2-b',
      draft: draft({
        title: 'Luxury spa weekend for two',
        url: 'https://dbtest.example.com/semantic-b',
      }),
      embedding: embedding(0),
    });

    assert.equal(nearDuplicate.decision, 'merged');
    assert.equal(nearDuplicate.tier, 3);
    assert.equal(nearDuplicate.competitionId, first.competitionId);
    assert.ok((nearDuplicate.similarity ?? 0) >= 0.85);

    const distinct = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-t2-c',
      draft: draft({
        title: 'A completely unrelated caravan competition',
        url: 'https://dbtest.example.com/semantic-c',
      }),
      embedding: embedding(1),
    });
    assert.equal(distinct.decision, 'inserted');
    assert.equal(distinct.tier, null);
  });

  it('never merges listings whose entry links are on different websites (tiers 2 and 3)', async () => {
    // One prize run by a publisher on several of its sites: each site has its own form and draw.
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-site-a',
      draft: draft({
        title: 'Win a kids beanbag',
        promoter: 'Site Publisher Ltd',
        endDate: '2099-10-31',
        url: 'https://comps.site-one.example.com/beanbag/1.php',
      }),
      embedding: embedding(3),
    });
    const otherSite = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-site-b',
      draft: draft({
        title: 'Win a kids beanbag',
        promoter: 'Site Publisher Ltd',
        endDate: '2099-10-31',
        url: 'https://comps.site-two.example.com/beanbag/2.php',
      }),
      embedding: embedding(3),
    });
    assert.equal(otherSite.decision, 'inserted');
    assert.notEqual(otherSite.competitionId, first.competitionId);
    // Subdomains are compared whole: another host on the same domain is another site.
    const otherHost = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-site-c',
      draft: draft({
        title: 'Win a kids beanbag',
        promoter: 'Site Publisher Ltd',
        endDate: '2099-10-31',
        url: 'https://competitions.site-one.example.com/beanbag/3.php',
      }),
      embedding: embedding(3),
    });
    assert.equal(otherHost.decision, 'inserted');
    // The same site, ignoring www., still merges.
    const sameSite = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-site-d',
      draft: draft({
        title: 'Win a kids beanbag',
        promoter: 'Site Publisher Ltd',
        endDate: '2099-10-31',
        url: 'https://www.comps.site-one.example.com/beanbag/4.php',
      }),
      embedding: embedding(3),
    });
    assert.equal(sameSite.decision, 'merged');
    assert.equal(sameSite.competitionId, first.competitionId);
  });
  it('reads the website of http(s) and mailto: links', async () => {
    const sites = await db.query<{ web: string | null; mail: string | null; same: boolean; differ: boolean }>(
      `SELECT entry_site('https://www.Example.com/a?b=1') AS web,
              entry_site('mailto:enter@Prizes.example.com?subject=WIN') AS mail,
              same_entry_site('https://example.com/a', 'https://www.example.com/b') AS same,
              same_entry_site('https://a.example.com/x', 'https://b.example.com/x') AS differ`,
    );
    assert.equal(sites.rows[0].web, 'example.com');
    assert.equal(sites.rows[0].mail, 'prizes.example.com');
    assert.equal(sites.rows[0].same, true);
    assert.equal(sites.rows[0].differ, false);
  });
  it('rejects embeddings of the wrong dimension', async () => {
    await assert.rejects(
      call('api_ingest_competition', {
        source: 'dbtest',
        draft: draft(),
        embedding: [1, 0, 0],
      }),
      /768 dimensions/,
    );
  });
});

describe('api_set_tracking — tri-state lifecycle', () => {
  it('entered → ignored → neutral removes the row completely', async () => {
    const saved = await call<SetTrackingResponse>('api_set_tracking', {
      userId: DEMO_USER_ID,
      competitionId: SEEDED_GAMING_ID,
      state: 'entered',
    });
    assert.equal(saved.trackingState, 'entered');
    const entered = await db.query<{ state: string }>(
      'SELECT state::text FROM competition_tracking WHERE user_id = $1 AND competition_id = $2',
      [DEMO_USER_ID, SEEDED_GAMING_ID],
    );
    assert.equal(entered.rows[0].state, 'entered');

    const ignored = await call<SetTrackingResponse>('api_set_tracking', {
      userId: DEMO_USER_ID,
      competitionId: SEEDED_GAMING_ID,
      state: 'ignored',
    });
    assert.equal(ignored.trackingState, 'ignored');

    const neutral = await call<SetTrackingResponse>('api_set_tracking', {
      userId: DEMO_USER_ID,
      competitionId: SEEDED_GAMING_ID,
      state: 'neutral',
    });
    assert.equal(neutral.trackingState, 'neutral');

    const rows = await db.query(
      'SELECT 1 FROM competition_tracking WHERE user_id = $1 AND competition_id = $2',
      [DEMO_USER_ID, SEEDED_GAMING_ID],
    );
    assert.equal(rows.rowCount, 0);
  });

  it('returns the listing as stored, in the shape of a list item', async () => {
    const userId = await createAuthUser('dbtest-readback@example.com');
    const saved = await call<SetTrackingResponse>('api_set_tracking', {
      userId,
      competitionId: SEEDED_GAMING_ID,
      state: 'ignored',
    });
    const listed = await call<ListCompetitionsResponse>('api_list_competitions', { userId, limit: 500 });
    const item = listed.items.find((candidate) => candidate.id === SEEDED_GAMING_ID);
    assert.ok(item);
    assert.equal(saved.id, SEEDED_GAMING_ID);
    assert.equal(saved.trackingState, 'ignored');
    assert.ok(Array.isArray(saved.siblings));
    assert.deepEqual(saved, item);
    const reverted = await call<SetTrackingResponse>('api_set_tracking', {
      userId,
      competitionId: SEEDED_GAMING_ID,
      state: 'neutral',
    });
    assert.equal(reverted.trackingState, 'neutral');
    assert.deepEqual({ ...reverted, trackingState: 'ignored' }, saved);
  });
  it('scopes tracking per user', async () => {
    const userId = await createAuthUser('dbtest-user@example.com');

    await call('api_set_tracking', {
      userId,
      competitionId: SEEDED_GAMING_ID,
      state: 'ignored',
    });

    const states = await db.query<{ demo: string | null; other: string | null }>(
      `SELECT
         (SELECT state::text FROM competition_tracking WHERE user_id = $1 AND competition_id = $3) AS demo,
         (SELECT state::text FROM competition_tracking WHERE user_id = $2 AND competition_id = $3) AS other`,
      [DEMO_USER_ID, userId, SEEDED_GAMING_ID],
    );
    assert.equal(states.rows[0].demo, 'entered');
    assert.equal(states.rows[0].other, 'ignored');
  });

  it('rejects unknown states and competitions', async () => {
    await assert.rejects(
      call('api_set_tracking', { userId: DEMO_USER_ID, competitionId: SEEDED_GAMING_ID, state: 'unselected' }),
      /Invalid tracking state/,
    );
    await assert.rejects(
      call('api_set_tracking', { userId: DEMO_USER_ID, competitionId: randomUUID(), state: 'entered' }),
      /Unknown competition/,
    );
  });
});

describe('auth profiles and RLS', () => {
  it('creates a profile with the full_name metadata as display name', async () => {
    const id = await createAuthUser('dbtest-profile@example.com', { metadata: { full_name: 'Pat Tester' } });
    const row = await db.query<{ email: string; display_name: string }>(
      'SELECT email, display_name FROM users WHERE id = $1',
      [id],
    );
    assert.equal(row.rows[0].email, 'dbtest-profile@example.com');
    assert.equal(row.rows[0].display_name, 'Pat Tester');
  });
  it('falls back to name metadata, then the email local part', async () => {
    const named = await createAuthUser('dbtest-named@example.com', { metadata: { name: 'Named Person' } });
    const bare = await createAuthUser('dbtest-bare@example.com');
    const rows = await db.query<{ id: string; display_name: string }>(
      'SELECT id, display_name FROM users WHERE id = ANY($1::uuid[])',
      [[named, bare]],
    );
    const byId = new Map(rows.rows.map((r) => [r.id, r.display_name]));
    assert.equal(byId.get(named), 'Named Person');
    assert.equal(byId.get(bare), 'dbtest-bare');
  });
  it('syncs the profile email when the auth email changes', async () => {
    const id = await createAuthUser('dbtest-before@example.com');
    await db.query("UPDATE auth.users SET email = 'dbtest-after@example.com' WHERE id = $1", [id]);
    const row = await db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [id]);
    assert.equal(row.rows[0].email, 'dbtest-after@example.com');
  });
  it('deleting an auth user removes the profile, tracking and comments', async () => {
    const id = await createAuthUser('dbtest-cascade@example.com');
    await call('api_set_tracking', { userId: id, competitionId: SEEDED_GAMING_ID, state: 'entered' });
    await db.query('INSERT INTO competition_comments (competition_id, user_id, content) VALUES ($1, $2, $3)', [
      SEEDED_GAMING_ID,
      id,
      'dbtest comment',
    ]);
    await db.query('DELETE FROM auth.users WHERE id = $1', [id]);
    for (const table of ['users WHERE id', 'competition_tracking WHERE user_id', 'competition_comments WHERE user_id']) {
      const rows = await db.query(`SELECT 1 FROM ${table} = $1`, [id]);
      assert.equal(rows.rowCount, 0, table);
    }
  });
  it('rejects a profile with no auth user', async () => {
    await assert.rejects(
      db.query("INSERT INTO users (id, email, display_name) VALUES ($1, 'dbtest-orphan@example.com', 'Orphan')", [
        randomUUID(),
      ]),
      /users_id_auth_fk/,
    );
  });
  it('api_auth_identity reports verified, unverified and unknown users', async () => {
    const verified = await createAuthUser('dbtest-verified@example.com');
    const unverified = await createAuthUser('dbtest-unverified@example.com', { confirmed: false });
    assert.deepEqual(await call('api_auth_identity', { userId: verified }), {
      id: verified,
      email: 'dbtest-verified@example.com',
      emailVerified: true,
    });
    assert.deepEqual(await call('api_auth_identity', { userId: unverified }), {
      id: unverified,
      email: 'dbtest-unverified@example.com',
      emailVerified: false,
    });
    assert.equal(await call('api_auth_identity', { userId: randomUUID() }), null);
  });
  it('anon and authenticated cannot execute api_* functions', async () => {
    for (const role of ['anon', 'authenticated']) {
      const result = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege($1, 'api_set_tracking(jsonb)', 'EXECUTE') AS allowed",
        [role],
      );
      assert.equal(result.rows[0].allowed, false, role);
    }
  });
  it('RLS limits an authenticated user to their own tracking rows', async () => {
    const other = await createAuthUser('dbtest-rls@example.com');
    await call('api_set_tracking', { userId: other, competitionId: SEEDED_GAMING_ID, state: 'ignored' });
    const seen = await asAuthenticated(other, async () => {
      const rows = await db.query<{ user_id: string }>('SELECT user_id FROM competition_tracking');
      return rows.rows.map((r) => r.user_id);
    });
    assert.deepEqual(seen, [other]);
  });
  it('RLS stops an authenticated user commenting as someone else', async () => {
    const other = await createAuthUser('dbtest-rls-comment@example.com');
    await assert.rejects(
      asAuthenticated(other, () =>
        db.query('INSERT INTO competition_comments (competition_id, user_id, content) VALUES ($1, $2, $3)', [
          SEEDED_GAMING_ID,
          DEMO_USER_ID,
          'impersonation',
        ]),
      ),
      /row-level security/,
    );
    const own = await asAuthenticated(other, () =>
      db.query('INSERT INTO competition_comments (competition_id, user_id, content) VALUES ($1, $2, $3)', [
        SEEDED_GAMING_ID,
        other,
        'own comment',
      ]),
    );
    assert.equal(own.rowCount, 1);
  });
});
describe('account data', () => {
  const addComment = async (userId: string, content: string, parentId: string | null = null): Promise<string> => {
    const row = await db.query<{ id: string }>(
      'INSERT INTO competition_comments (competition_id, user_id, content, parent_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [SEEDED_GAMING_ID, userId, content, parentId],
    );
    return row.rows[0].id;
  };
  const rowCount = async (sql: string, id: string): Promise<number> => (await db.query(sql, [id])).rowCount ?? 0;
  it('deletes only the caller and leaves another user untouched', async () => {
    const a = await createAuthUser('dbtest-del-a@example.com');
    const b = await createAuthUser('dbtest-del-b@example.com');
    for (const id of [a, b]) {
      await call('api_set_tracking', { userId: id, competitionId: SEEDED_GAMING_ID, state: 'entered' });
    }
    await addComment(a, 'dbtest a comment');
    await addComment(b, 'dbtest b comment');
    const result = await call<{ deleted: boolean; commentsDeleted: number; repliesDeleted: number; trackingDeleted: number }>(
      'api_delete_account',
      { userId: a, confirmEmail: '  DBTEST-del-a@Example.com ' },
    );
    assert.deepEqual(result, { deleted: true, commentsDeleted: 1, repliesDeleted: 0, trackingDeleted: 1 });
    assert.equal(await rowCount('SELECT 1 FROM auth.users WHERE id = $1', a), 0);
    assert.equal(await rowCount('SELECT 1 FROM users WHERE id = $1', a), 0);
    assert.equal(await rowCount('SELECT 1 FROM competition_tracking WHERE user_id = $1', a), 0);
    assert.equal(await rowCount('SELECT 1 FROM competition_comments WHERE user_id = $1', a), 0);
    assert.equal(await rowCount('SELECT 1 FROM auth.users WHERE id = $1', b), 1);
    assert.equal(await rowCount('SELECT 1 FROM users WHERE id = $1', b), 1);
    assert.equal(await rowCount('SELECT 1 FROM competition_tracking WHERE user_id = $1', b), 1);
    assert.equal(await rowCount('SELECT 1 FROM competition_comments WHERE user_id = $1', b), 1);
  });
  it('removes replies under the user comments and the user replies under others', async () => {
    const a = await createAuthUser('dbtest-thread-a@example.com');
    const b = await createAuthUser('dbtest-thread-b@example.com');
    const aTop = await addComment(a, 'dbtest a top');
    const bReply = await addComment(b, 'dbtest b reply to a', aTop);
    await addComment(a, 'dbtest a deep reply', bReply);
    const bTop = await addComment(b, 'dbtest b top');
    await addComment(a, 'dbtest a reply to b', bTop);
    const result = await call<{ commentsDeleted: number; repliesDeleted: number }>('api_delete_account', {
      userId: a,
      confirmEmail: 'dbtest-thread-a@example.com',
    });
    assert.equal(result.commentsDeleted, 3);
    assert.equal(result.repliesDeleted, 1);
    const left = await db.query<{ id: string }>('SELECT id FROM competition_comments WHERE user_id = $1', [b]);
    assert.deepEqual(left.rows.map((r) => r.id), [bTop]);
  });
  it('rejects a wrong confirmation email and deletes nothing', async () => {
    const id = await createAuthUser('dbtest-wrong@example.com');
    await assert.rejects(
      call('api_delete_account', { userId: id, confirmEmail: 'someone-else@example.com' }),
      (error: { code?: string }) => error.code === '22023',
    );
    await assert.rejects(
      call('api_delete_account', { userId: id }),
      (error: { code?: string }) => error.code === '22023',
    );
    assert.equal(await rowCount('SELECT 1 FROM auth.users WHERE id = $1', id), 1);
  });
  it('reports deleted:false for an unknown user and on a second call', async () => {
    const unknown = await call<{ deleted: boolean }>('api_delete_account', {
      userId: randomUUID(),
      confirmEmail: 'x@example.com',
    });
    assert.equal(unknown.deleted, false);
    const id = await createAuthUser('dbtest-twice@example.com');
    const first = await call<{ deleted: boolean }>('api_delete_account', {
      userId: id,
      confirmEmail: 'dbtest-twice@example.com',
    });
    const second = await call<{ deleted: boolean }>('api_delete_account', {
      userId: id,
      confirmEmail: 'dbtest-twice@example.com',
    });
    assert.equal(first.deleted, true);
    assert.equal(second.deleted, false);
  });
  it('exports only the caller data, with sign-in methods and no password hash', async () => {
    const a = await createAuthUser('dbtest-exp-a@example.com', { metadata: { full_name: 'Exp A' } });
    const b = await createAuthUser('dbtest-exp-b@example.com');
    await db.query(
      "INSERT INTO auth.identities (user_id, provider, provider_id) VALUES ($1, 'google', 'google-sub-a')",
      [a],
    );
    await call('api_set_tracking', { userId: a, competitionId: SEEDED_GAMING_ID, state: 'entered' });
    await call('api_set_tracking', { userId: b, competitionId: SEEDED_GAMING_ID, state: 'ignored' });
    const own = await addComment(a, 'dbtest export own comment');
    await addComment(b, 'dbtest export other comment');
    await call('api_report_competition', { competitionId: SEEDED_GAMING_ID, userId: a, reason: 'dead-link', note: 'dbtest export own report' });
    await call('api_report_competition', { competitionId: SEEDED_GAMING_ID, userId: b, reason: 'spam', note: 'dbtest export other report' });
    const data = await call<{
      profile: { id: string; email: string; displayName: string };
      signIn: { methods: { provider: string; providerId: string }[] };
      tracking: { competitionId: string; state: string }[];
      comments: { id: string; content: string }[];
      reports: { reason: string; note: string | null }[];
    }>('api_export_my_data', { userId: a });
    assert.equal(data.profile.id, a);
    assert.equal(data.profile.email, 'dbtest-exp-a@example.com');
    assert.equal(data.profile.displayName, 'Exp A');
    assert.deepEqual(data.signIn.methods.map((m) => [m.provider, m.providerId]), [['google', 'google-sub-a']]);
    assert.deepEqual(data.tracking.map((t) => t.state), ['entered']);
    assert.deepEqual(data.comments.map((c) => c.id), [own]);
    assert.deepEqual(data.reports.map((r) => [r.reason, r.note]), [['dead-link', 'dbtest export own report']]);
    const text = JSON.stringify(data);
    assert.ok(!text.includes('dbtest-exp-b'));
    assert.ok(!text.includes('dbtest export other comment'));
    assert.ok(!text.includes('dbtest export other report'));
    assert.ok(!text.includes('encrypted_password'));
  });
  it('returns null when exporting an unknown user', async () => {
    assert.equal(await call('api_export_my_data', { userId: randomUUID() }), null);
  });
  it('anon and authenticated cannot execute the account functions', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['api_export_my_data(jsonb)', 'api_delete_account(jsonb)']) {
        const result = await db.query<{ allowed: boolean }>(
          'SELECT has_function_privilege($1, $2, \'EXECUTE\') AS allowed',
          [role, fn],
        );
        assert.equal(result.rows[0].allowed, false, `${role} ${fn}`);
      }
    }
  });
});
describe('backoffice review workflow', () => {
  it('publishes without an end date, then approves with overrides', async () => {
    const inserted = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-review-1',
      draft: draft({ title: 'DBTest Review Candidate', endDate: null }),
    });
    const id = inserted.competitionId;

    const noDate = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'approve',
    });
    assert.equal(noDate.competition.status, 'live');
    assert.equal(noDate.competition.endDate, null);
    await call('api_review_competition', { competitionId: id, action: 'reopen' });
    const approved = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'approve',
      overrides: {
        title: 'DBTest Approved Listing',
        labels: ['tech'],
        endDate: '2032-01-15',
      },
    });

    assert.equal(approved.competition.status, 'live');
    assert.equal(approved.competition.title, 'DBTest Approved Listing');
    assert.deepEqual(
      approved.competition.labels.map((label) => label.slug),
      ['tech'],
    );
    assert.equal(approved.competition.endDate, '2032-01-15');
    assert.ok(approved.competition.publishedAt);

    const rejected = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'reject',
    });
    assert.equal(rejected.competition.status, 'rejected');

    const reopened = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'reopen',
    });
    assert.equal(reopened.competition.status, 'pending');
    assert.equal(reopened.competition.publishedAt, null);
  });

  it('saves edits to a live listing without changing its status, and deletes it', async () => {
    const inserted = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-save-delete-1',
      draft: draft({ title: 'DBTest Save Delete', endDate: '2032-02-02' }),
    });
    const id = inserted.competitionId;
    await call('api_review_competition', { competitionId: id, action: 'approve' });
    const saved = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'save',
      overrides: { title: 'DBTest Saved Title', prizeValue: 250 },
    });
    assert.equal(saved.competition.status, 'live');
    assert.equal(saved.competition.title, 'DBTest Saved Title');
    assert.equal(saved.competition.prizeValue, 250);
    const cleared = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: id,
      action: 'save',
      overrides: { endDate: null },
    });
    assert.equal(cleared.competition.status, 'live');
    assert.equal(cleared.competition.endDate, null);
    const deleted = await call<{ deleted: boolean; id: string; title: string }>('api_delete_competition', {
      competitionId: id,
    });
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.title, 'DBTest Saved Title');
    await assert.rejects(call('api_delete_competition', { competitionId: id }), /unknown competition/i);
  });
  it('fills only the empty fields of an existing listing', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-fill-1',
      draft: draft({ title: 'DBTest Fill Gaps', endDate: '2032-03-03', prizeValue: 100 }),
    });
    const id = first.competitionId;
    const result = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: draft({
        title: 'DBTest Fill Gaps',
        endDate: '2040-01-01',
        prizeValue: 999,
        entryQuestions: [{ question: 'Which city is the capital of France?', answer: 'Paris', kind: 'question' }],
      }),
    });
    assert.deepEqual(result.filled, ['entryQuestions']);
    assert.deepEqual(result.competition.entryQuestions, [
      { question: 'Which city is the capital of France?', answer: 'Paris', kind: 'question' },
    ]);
    assert.equal(result.competition.endDate, '2032-03-03');
    assert.equal(result.competition.prizeValue, 100);
    const again = await call<{ filled: string[] }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: draft({
        title: 'DBTest Fill Gaps',
        entryQuestions: [{ question: 'Which city is the capital of France?', answer: 'Lyon', kind: 'question' }],
      }),
    });
    assert.deepEqual(again.filled, []);
    await assert.rejects(
      call('api_fill_competition_gaps', { competitionId: randomUUID(), draft: draft({}) }),
      /unknown competition/i,
    );
  });
  it('adds the entry steps a listing lacks without rewriting the ones it has', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-requirements-1',
      draft: draft({ title: 'DBTest Entry Steps', entryRequirements: ['Follow @acme'] }),
    });
    const filled = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: first.competitionId,
      draft: draft({
        title: 'DBTest Entry Steps',
        // The first step differs only in case, so it is the same step; the second is new.
        entryRequirements: ['follow @ACME', 'Share this post to your Story and tag @acme'],
      }),
    });
    assert.deepEqual(filled.filled, ['entryRequirements']);
    assert.deepEqual(filled.competition.entryRequirements, [
      'Follow @acme',
      'Share this post to your Story and tag @acme',
    ]);
    const again = await call<{ filled: string[] }>('api_fill_competition_gaps', {
      competitionId: first.competitionId,
      draft: draft({ title: 'DBTest Entry Steps', entryRequirements: ['Share this post to your Story and tag @acme'] }),
    });
    assert.deepEqual(again.filled, []);
  });

  it('keeps an answer-only capture and lets a later capture add the question', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-answer-only-1',
      draft: draft({ title: 'DBTest Answer Only', entryQuestions: [{ question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' }] }),
    });
    const created = await call<{ competition: Competition }>('api_get_competition', {
      competitionId: first.competitionId,
    });
    assert.deepEqual(created.competition.entryQuestions, [{ question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' }]);
    const filled = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: first.competitionId,
      draft: draft({ title: 'DBTest Answer Only', entryQuestions: [{ question: 'Which product is the prize?', answer: null, kind: 'question' }] }),
    });
    assert.deepEqual(filled.filled, ['entryQuestions']);
    assert.deepEqual(filled.competition.entryQuestions, [
      { question: 'Which product is the prize?', answer: 'CEWE PHOTOBOOK', kind: 'question' },
    ]);
  });
  it('keeps different entry routes as separate listings but merges the same route', async () => {
    const common = { endDate: '2032-05-05', promoter: 'DBTest Newbridge', prizeValue: 200 };
    const insta = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-route-ig',
      draft: draft({ ...common, title: 'DBTest Ornaments (Instagram)', competitionType: 'instagram' }),
      embedding: embedding(6),
    });
    const face = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-route-fb',
      draft: draft({ ...common, title: 'DBTest Ornaments (Facebook)', competitionType: 'facebook' }),
      embedding: embedding(6),
    });
    assert.equal(insta.decision, 'inserted');
    assert.equal(face.decision, 'inserted');
    assert.notEqual(insta.competitionId, face.competitionId);

    const again = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-route-ig-2',
      draft: draft({ ...common, title: 'DBTest Ornaments (Instagram)', competitionType: 'instagram' }),
      embedding: embedding(6),
    });
    assert.equal(again.decision, 'merged');
    assert.equal(again.tier, 2);
    assert.equal(again.competitionId, insta.competitionId);
  });

  it("treats an 'other' entry type as unknown, so it never blocks a merge", async () => {
    const common = { endDate: '2032-06-06', promoter: 'DBTest Other Route', prizeValue: 340 };
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-route-other',
      draft: draft({ ...common, title: 'DBTest Winter Day Out', competitionType: 'other' }),
      embedding: embedding(7),
    });
    const second = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-route-form',
      draft: draft({ ...common, title: 'DBTest Winter Day Out', competitionType: 'simple-form' }),
      embedding: embedding(7),
    });
    assert.equal(first.decision, 'inserted');
    assert.equal(second.decision, 'merged');
    assert.equal(second.tier, 2);
    assert.equal(second.competitionId, first.competitionId);
  });
  it('only archives live or rejected listings', async () => {
    const inserted = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-review-2',
      draft: draft({ title: 'DBTest Archive Candidate', endDate: '2032-02-20' }),
    });

    await assert.rejects(
      call('api_review_competition', { competitionId: inserted.competitionId, action: 'archive' }),
      /Cannot archive/,
    );

    const archived = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: inserted.competitionId,
      action: 'approve',
    });
    assert.equal(archived.competition.status, 'live');

    const archivedResult = await call<{ competition: Competition }>('api_review_competition', {
      competitionId: inserted.competitionId,
      action: 'archive',
    });
    assert.equal(archivedResult.competition.status, 'archived');
  });

  it('returns a paged, searchable review queue', async () => {
    const inserted = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-review-3',
      draft: draft({ title: 'DBTest Needle Listing' }),
    });

    const queue = await call<ReviewQueueResponse>('api_review_queue', { search: 'Needle' });
    assert.ok(queue.total >= 1);
    assert.ok(queue.items.some((item) => item.id === inserted.competitionId));
    assert.ok(queue.items.every((item) => item.status === 'pending'));

    const live = await call<ReviewQueueResponse>('api_review_queue', { status: 'live', limit: 100 });
    assert.ok(live.total >= 10);
    assert.ok(live.items.every((item) => item.status === 'live'));
  });
});

describe('public directory API', () => {
  it('lists only live, unexpired competitions with tracking counts', async () => {
    const payload = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      limit: 100,
    });

    assert.ok(payload.total >= 10);
    assert.ok(payload.items.every((item) => item.status === 'live'));
    assert.ok(payload.items.every((item) => item.endDate === null || item.endDate >= isoToday()));
    assert.equal(payload.counts.all, payload.total);
    assert.ok(payload.counts.entered >= 2);
    assert.ok(payload.counts.ignored >= 1);
    assert.ok(payload.labelFacets.length > 0);
    assert.ok(payload.routeFacets.length > 0);
  });

  it('filters by search, category and tracking state', async () => {
    const search = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      search: 'OLED',
    });
    assert.equal(search.total, 1);
    assert.match(search.items[0].title, /OLED/);

    const gaming = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      label: 'gaming',
    });
    assert.ok(gaming.total >= 1);
    assert.ok(gaming.items.every((item) => item.labels.some((label) => label.slug === 'gaming')));

    const ignored = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      trackingState: 'ignored',
    });
    assert.ok(ignored.total >= 1);
    assert.ok(ignored.items.every((item) => item.trackingState === 'ignored'));
  });

  it('lists several included labels or routes, and their exclusions, in one request', async () => {
    const all = await call<ListCompetitionsResponse>('api_list_competitions', { userId: DEMO_USER_ID });
    const [first, second = first] = all.labelFacets.map((facet) => facet.label);

    const anyOf = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      labels: [first, second],
    });
    assert.ok(anyOf.items.every((item) => item.labels.some((label) => label.slug === first || label.slug === second)));
    assert.ok(anyOf.total >= (all.labelFacets.find((facet) => facet.label === first)?.count ?? 1));

    const hidden = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      excludeLabels: [first],
    });
    assert.ok(hidden.items.every((item) => item.labels.every((label) => label.slug !== first)));
    assert.ok(hidden.total < all.total);

    assert.ok(all.routeFacets.length > 0);
    for (const facet of all.routeFacets.slice(0, 2)) {
      const only = await call<ListCompetitionsResponse>('api_list_competitions', {
        userId: DEMO_USER_ID,
        competitionTypes: [facet.competitionType],
        limit: 500,
      });
      assert.equal(only.total, facet.count);
      assert.ok(only.items.every((item) => item.competitionType === facet.competitionType));

      const without = await call<ListCompetitionsResponse>('api_list_competitions', {
        userId: DEMO_USER_ID,
        excludeCompetitionTypes: [facet.competitionType],
        limit: 500,
      });
      assert.ok(without.items.every((item) => item.competitionType !== facet.competitionType));
    }
  });

  it('lists the other live routes of the same prize as siblings', async () => {
    const common = { endDate: '2032-06-06', promoter: 'DBTest Sibling Co', prizeValue: 300 };
    const ids: Record<string, string> = {};
    for (const type of ['instagram', 'facebook', 'simple-form'] as const) {
      const ingested = await call<IngestCompetitionResponse>('api_ingest_competition', {
        source: 'dbtest',
        draft: draft({ ...common, title: `DBTest Sibling prize (${type})`, competitionType: type }),
      });
      ids[type] = ingested.competitionId;
    }
    // A pending route is not public, so it must not appear as a sibling.
    for (const type of ['instagram', 'facebook'] as const) {
      await call('api_review_competition', { competitionId: ids[type], action: 'approve' });
    }
    const list = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      search: 'DBTest Sibling prize',
    });
    assert.equal(list.items.length, 2);
    const insta = list.items.find((item) => item.id === ids['instagram']);
    assert.deepEqual(
      insta?.siblings?.map((sibling) => [sibling.id, sibling.competitionType]),
      [[ids['facebook'], 'facebook']],
    );
    const unrelated = await call<ListCompetitionsResponse>('api_list_competitions', { userId: DEMO_USER_ID });
    assert.ok(unrelated.items.every((item) => Array.isArray(item.siblings)));
  });
  it('sorts and pages results', async () => {
    const byPrize = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      sort: 'prize-value',
      limit: 5,
    });
    const values = byPrize.items.map((item) => item.prizeValue ?? 0);
    assert.deepEqual(values, [...values].sort((a, b) => b - a));

    const endingSoon = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      sort: 'ending-soon',
      limit: 5,
    });
    const dates = endingSoon.items.map((item) => item.endDate ?? '9999-12-31');
    assert.deepEqual(dates, [...dates].sort());

    const prizeAsc = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      sort: 'prize-value',
      sortDirection: 'asc',
    });
    const known = prizeAsc.items.filter((item) => item.prizeValue !== null).map((item) => item.prizeValue as number);
    assert.deepEqual(known, [...known].sort((a, b) => a - b));
    const firstUnknown = prizeAsc.items.findIndex((item) => item.prizeValue === null);
    assert.ok(firstUnknown === -1 || prizeAsc.items.slice(firstUnknown).every((item) => item.prizeValue === null));
    const endingLatest = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      sort: 'ending-soon',
      sortDirection: 'desc',
    });
    const dated = endingLatest.items.filter((item) => item.endDate !== null).map((item) => item.endDate as string);
    assert.deepEqual(dated, [...dated].sort().reverse());
    const page = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      limit: 2,
      offset: 2,
    });
    assert.equal(page.items.length, 2);
    assert.ok(page.total > 2);
  });

  it('summarises exactly the aggregates the list returns for the same filters', async () => {
    const all = await call<ListCompetitionsResponse>('api_list_competitions', { userId: DEMO_USER_ID });
    const [label] = all.labelFacets.map((facet) => facet.label);
    const [route] = all.routeFacets.map((facet) => facet.competitionType);
    const filters: Array<Record<string, unknown>> = [
      {},
      { search: 'OLED' },
      { trackingState: 'entered' },
      { trackingState: 'ignored', includeEnded: true },
      { labels: [label], excludeCompetitionTypes: [route] },
      { competitionTypes: [route], excludeLabels: [label], trackingState: 'neutral' },
      { label, competitionType: route },
    ];
    for (const filter of filters) {
      const payload = { userId: DEMO_USER_ID, ...filter };
      const list = await call<ListCompetitionsResponse>('api_list_competitions', { ...payload, limit: 1, sort: 'title' });
      const summary = await call<Record<string, unknown>>('api_competitions_summary', payload);
      assert.deepEqual(summary, {
        total: list.total,
        counts: list.counts,
        enteredValue: list.enteredValue,
        labelFacets: list.labelFacets,
        routeFacets: list.routeFacets,
      });
      assert.equal('items' in summary, false);
    }
  });
  it('summarises for an anonymous caller with every listing neutral', async () => {
    const summary = await call<Pick<ListCompetitionsResponse, 'total' | 'counts'>>('api_competitions_summary', {});
    assert.equal(summary.counts.neutral, summary.counts.all);
    assert.equal(summary.counts.entered, 0);
    assert.equal(summary.counts.ignored, 0);
    assert.equal(summary.total, summary.counts.all);
    assert.equal((summary as { enteredValue: number }).enteredValue, 0);
  });
  it('sums the stated prize values of the caller\'s Entered listings as enteredValue', async () => {
    const { rows } = await db.query<{ total: string | null }>(
      `SELECT coalesce(sum(c.prize_value), 0) AS total
         FROM competition_tracking t
         JOIN competitions c ON c.id = t.competition_id
        WHERE t.user_id = $1 AND t.state = 'entered' AND c.status = 'live'
          AND (c.end_date IS NULL OR c.end_date >= current_date)`,
      [DEMO_USER_ID],
    );
    const list = await call<ListCompetitionsResponse>('api_list_competitions', { userId: DEMO_USER_ID, limit: 1 });
    assert.equal(Number(list.enteredValue), Number(rows[0].total));
    const entered = await call<ListCompetitionsResponse>('api_list_competitions', {
      userId: DEMO_USER_ID,
      trackingState: 'entered',
    });
    const fromRows = entered.items.reduce((sum, item) => sum + (item.prizeValue ?? 0), 0);
    assert.equal(Number(list.enteredValue), fromRows);
  });
  it('exposes competition detail with its channels', async () => {
    const detail = await call<{ competition: Competition; channels: Array<{ source: string }> }>(
      'api_get_competition',
      { competitionId: SEEDED_GAMING_ID, userId: DEMO_USER_ID },
    );
    assert.equal(detail.competition.id, SEEDED_GAMING_ID);
    assert.deepEqual(
      detail.channels.map((channel) => channel.source).sort(),
      ['mirror', 'seed'],
    );
  });
});

describe('dashboard and audit trail', () => {
  it('reports catalogue health', async () => {
    const stats = await call<DashboardStats>('api_dashboard_stats');
    assert.ok(stats.pending >= 4);
    assert.ok(stats.live >= 10);
    assert.ok(stats.channels >= 10);
    assert.ok(stats.mergedChannels >= 1);
  });

  it('allows adding and querying user comments and forum sources', async () => {
    const categories = await call<Array<{ slug: string; name: string }>>('api_list_labels');
    assert.ok(categories.length >= 10);

    const forums = await call<Array<{ slug: string; name: string }>>('api_list_forums');
    assert.ok(forums.length >= 3);

    const comment = await call<{ id: string; content: string }>('api_add_comment', {
      competitionId: '20000000-0000-4000-8000-000000000001',
      userId: DEMO_USER_ID,
      content: 'Database test comment',
    });
    assert.ok(comment.id);
    assert.equal(comment.content, 'Database test comment');
  });
});

describe('draw date and clearable overrides', () => {
  async function ingest(overrides: Record<string, unknown>, sourceId: string): Promise<IngestCompetitionResponse> {
    return call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId,
      draft: { ...draft(), ...overrides },
    });
  }
  async function review(id: string, action: string, overrides: Record<string, unknown>) {
    return call<{ competition: Competition }>('api_review_competition', { competitionId: id, action, overrides });
  }
  it('stores the draw date on ingest and returns it', async () => {
    const inserted = await ingest({ title: 'DBTest Draw Date', drawDate: '2032-05-06' }, 'dbtest-draw-1');
    assert.equal(inserted.competition.drawDate, '2032-05-06');
    const fetched = await call<{ competition: Competition }>('api_get_competition', {
      competitionId: inserted.competitionId,
    });
    assert.equal(fetched.competition.drawDate, '2032-05-06');
    const none = await ingest({ title: 'DBTest No Draw Date' }, 'dbtest-draw-2');
    assert.equal(none.competition.drawDate, null);
  });
  it('sets and clears the draw date through review overrides, and approves without one', async () => {
    const inserted = await ingest({ title: 'DBTest Draw Override', endDate: '2032-06-01' }, 'dbtest-draw-3');
    const id = inserted.competitionId;
    const set = await review(id, 'save', { drawDate: '2032-06-10' });
    assert.equal(set.competition.drawDate, '2032-06-10');
    const kept = await review(id, 'save', { title: 'DBTest Draw Override Renamed' });
    assert.equal(kept.competition.drawDate, '2032-06-10');
    const cleared = await review(id, 'save', { drawDate: null });
    assert.equal(cleared.competition.drawDate, null);
    const approved = await review(id, 'approve', {});
    assert.equal(approved.competition.status, 'live');
  });
  it('fills an empty draw date and entry frequency only, and never changes the status', async () => {
    const first = await ingest(
      { title: 'DBTest Fill Draw', endDate: '2032-07-01', entryFrequency: null, drawDate: null },
      'dbtest-draw-4',
    );
    const id = first.competitionId;
    const filled = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: { ...draft(), drawDate: '2032-07-09', entryFrequency: 'daily' },
    });
    assert.deepEqual(filled.filled.sort(), ['drawDate', 'entryFrequency']);
    assert.equal(filled.competition.drawDate, '2032-07-09');
    assert.equal(filled.competition.entryFrequency, 'daily');
    assert.equal(filled.competition.status, 'pending');
    const again = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: { ...draft(), drawDate: '2040-01-01', entryFrequency: 'weekly' },
    });
    assert.deepEqual(again.filled, []);
    assert.equal(again.competition.drawDate, '2032-07-09');
    assert.equal(again.competition.entryFrequency, 'daily');
  });
  it('clears the competition type and entry frequency with null, and ignores unknown values', async () => {
    const inserted = await ingest(
      { title: 'DBTest Clear Type', competitionType: 'instagram', entryFrequency: 'daily' },
      'dbtest-draw-5',
    );
    const id = inserted.competitionId;
    assert.equal(inserted.competition.competitionType, 'instagram');
    const unknown = await review(id, 'save', { competitionType: 'no-such-type', entryFrequency: 'hourly' });
    assert.equal(unknown.competition.competitionType, 'instagram');
    assert.equal(unknown.competition.entryFrequency, 'daily');
    const absent = await review(id, 'save', { title: 'DBTest Clear Type 2' });
    assert.equal(absent.competition.competitionType, 'instagram');
    assert.equal(absent.competition.entryFrequency, 'daily');
    const cleared = await review(id, 'save', { competitionType: null, entryFrequency: null });
    assert.equal(cleared.competition.competitionType, null);
    assert.equal(cleared.competition.entryFrequency, null);
  });
});
describe('channel merge reason', () => {
  interface ChannelReason {
    readonly url: string;
    readonly mergeTier: number | null;
    readonly mergeSimilarity: number | null;
  }
  async function channels(competitionId: string): Promise<ChannelReason[]> {
    const result = await call<{ channels: ChannelReason[] }>('api_get_competition', { competitionId });
    return result.channels;
  }
  it('records no reason for the original channel', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ url: 'https://dbtest.example.com/reason-original' }),
    });
    const list = await channels(first.competitionId);
    assert.equal(list.length, 1);
    assert.equal(list[0].mergeTier, null);
    assert.equal(list[0].mergeSimilarity, null);
  });
  it('records tier 2 with the similarity', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ promoter: 'Reason Foods Ltd', endDate: '2099-10-10', url: 'https://dbtest.example.com/reason-t2-a' }),
      embedding: embedding(8),
    });
    const merged = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ promoter: 'Reason Foods Ltd', endDate: '2099-10-10', url: 'https://dbtest.example.com/reason-t2-b' }),
      embedding: embedding(8),
    });
    assert.equal(merged.tier, 2);
    const byUrl = new Map((await channels(first.competitionId)).map((channel) => [channel.url, channel]));
    assert.equal(byUrl.get('https://dbtest.example.com/reason-t2-a')?.mergeTier, null);
    assert.equal(byUrl.get('https://dbtest.example.com/reason-t2-b')?.mergeTier, 2);
    assert.equal(byUrl.get('https://dbtest.example.com/reason-t2-b')?.mergeSimilarity, 1);
  });
  it('records tier 3 with the similarity, and a tier 1 repeat adds no channel', async () => {
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ title: 'Reason spa weekend', url: 'https://dbtest.example.com/reason-t3-a' }),
      embedding: embedding(2),
    });
    const merged = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ title: 'Reason spa weekend for two', url: 'https://dbtest.example.com/reason-t3-b' }),
      embedding: embedding(2),
    });
    assert.equal(merged.tier, 3);
    const byUrl = new Map((await channels(first.competitionId)).map((channel) => [channel.url, channel]));
    assert.equal(byUrl.get('https://dbtest.example.com/reason-t3-b')?.mergeTier, 3);
    assert.equal(Number(byUrl.get('https://dbtest.example.com/reason-t3-b')?.mergeSimilarity), merged.similarity);
    const repeat = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ title: 'Reason spa weekend for two', url: 'https://dbtest.example.com/reason-t3-b' }),
    });
    assert.equal(repeat.tier, 1);
    assert.equal(repeat.channelAppended, false);
    assert.equal((await channels(first.competitionId)).length, 2);
  });
});
describe('suggested label', () => {
  async function ingest(overrides: Partial<ExtractedCompetitionDraft>, slug: string): Promise<IngestCompetitionResponse> {
    return call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ url: `https://dbtest.example.com/suggest-${slug}`, title: `DBTest suggest ${slug}`, ...overrides }),
    });
  }
  async function review(id: string, action: string, overrides: Record<string, unknown>) {
    return call<{ competition: Competition }>('api_review_competition', { competitionId: id, action, overrides });
  }
  async function counts(): Promise<Map<string, number>> {
    const result = await call<{ items: Array<{ name: string; count: number }> }>('api_label_suggestions');
    return new Map(result.items.map((item) => [item.name, item.count]));
  }
  it('stores a suggestion with other and returns it from competition_json', async () => {
    const inserted = await ingest({ labels: ['other'], suggestedLabel: 'Beauty' }, 'store');
    assert.equal(inserted.competition.suggestedLabel, 'Beauty');
    const fetched = await call<{ competition: Competition }>('api_get_competition', { competitionId: inserted.competitionId });
    assert.equal(fetched.competition.suggestedLabel, 'Beauty');
  });
  it('stores null when the labels lack other, and cuts a long value to 60', async () => {
    const fixed = await ingest({ labels: ['cash'], suggestedLabel: 'Beauty' }, 'not-other');
    assert.equal(fixed.competition.suggestedLabel ?? null, null);
    const long = await ingest({ labels: ['other'], suggestedLabel: 'x'.repeat(80) }, 'long');
    assert.equal(long.competition.suggestedLabel?.length, 60);
  });
  it('fills a missing suggestion only, and never overwrites one', async () => {
    const first = await ingest({ labels: ['other'] }, 'fill');
    const id = first.competitionId;
    const filled = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: draft({ suggestedLabel: 'Pet supplies' }),
    });
    assert.ok(filled.filled.includes('suggestedLabel'));
    assert.equal(filled.competition.suggestedLabel, 'Pet supplies');
    const again = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: id,
      draft: draft({ suggestedLabel: 'Garden' }),
    });
    assert.ok(!again.filled.includes('suggestedLabel'));
    assert.equal(again.competition.suggestedLabel, 'Pet supplies');
  });
  it('does not fill a suggestion on a listing that is no longer other', async () => {
    const first = await ingest({ labels: ['cash'] }, 'fill-fixed');
    const filled = await call<{ filled: string[]; competition: Competition }>('api_fill_competition_gaps', {
      competitionId: first.competitionId,
      draft: draft({ suggestedLabel: 'Beauty' }),
    });
    assert.ok(!filled.filled.includes('suggestedLabel'));
    assert.equal(filled.competition.suggestedLabel ?? null, null);
  });
  it('sets, replaces and clears the suggestion through review overrides', async () => {
    const id = (await ingest({ labels: ['other'], suggestedLabel: 'Beauty' }, 'review')).competitionId;
    assert.equal((await review(id, 'save', { suggestedLabel: 'Pets' })).competition.suggestedLabel, 'Pets');
    assert.equal((await review(id, 'save', { title: 'DBTest suggest review 2' })).competition.suggestedLabel, 'Pets');
    assert.equal((await review(id, 'save', { suggestedLabel: null })).competition.suggestedLabel ?? null, null);
  });
  it('clears the suggestion when labels lack other and no key is sent, and keeps an explicit one', async () => {
    const a = (await ingest({ labels: ['other'], suggestedLabel: 'Beauty' }, 'auto-clear')).competitionId;
    const cleared = await review(a, 'save', { labels: ['books'] });
    assert.equal(cleared.competition.suggestedLabel ?? null, null);
    const b = (await ingest({ labels: ['other'], suggestedLabel: 'Beauty' }, 'keep-other')).competitionId;
    assert.equal((await review(b, 'save', { labels: ['other', 'books'] })).competition.suggestedLabel, 'Beauty');
    const c = (await ingest({ labels: ['other'], suggestedLabel: 'Beauty' }, 'explicit')).competitionId;
    const explicit = await review(c, 'save', { labels: ['books'], suggestedLabel: 'Beauty' });
    assert.equal(explicit.competition.suggestedLabel, 'Beauty');
  });
  it('counts suggestions case-insensitively, excludes rejected listings and orders by count', async () => {
    await ingest({ labels: ['other'], suggestedLabel: 'Zzcount' }, 'count-1');
    await ingest({ labels: ['other'], suggestedLabel: ' zzcount ' }, 'count-2');
    await ingest({ labels: ['other'], suggestedLabel: 'Zzcount' }, 'count-3');
    await ingest({ labels: ['other'], suggestedLabel: 'ZZCOUNT' }, 'count-4');
    const rejected = await ingest({ labels: ['other'], suggestedLabel: 'ZZCOUNT' }, 'count-5');
    await review(rejected.competitionId, 'reject', {});
    await ingest({ labels: ['other'], suggestedLabel: 'Zzsingle' }, 'count-6');
    const map = await counts();
    assert.equal(map.get('Zzcount'), 4);
    assert.equal(map.get('Zzsingle'), 1);
    assert.equal(map.size, new Set([...map.keys()].map((name) => name.toLowerCase())).size);
    const result = await call<{ items: Array<{ name: string; count: number }> }>('api_label_suggestions');
    const sorted = [...result.items].sort((x, y) => y.count - x.count);
    assert.deepEqual(result.items.map((item) => item.count), sorted.map((item) => item.count));
  });
  it('anon and authenticated cannot execute api_label_suggestions', async () => {
    for (const role of ['anon', 'authenticated']) {
      const result = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege($1, 'api_label_suggestions(jsonb)', 'EXECUTE') AS allowed",
        [role],
      );
      assert.equal(result.rows[0].allowed, false, role);
    }
  });
});
describe('more prize labels', () => {
  it('adds five labels and widens cars and books by name only', async () => {
    const rows = await db.query<{ slug: string; name: string; display_order: number }>(
      `SELECT slug, name, display_order FROM labels WHERE display_order >= 15 OR slug IN ('cars', 'books') ORDER BY display_order`,
    );
    assert.deepEqual(
      rows.rows.map((r) => `${r.display_order} ${r.slug} ${r.name}`),
      [
        '2 cars Cars & Transport',
        '14 books Books & Entertainment',
        '15 health-beauty Health & Beauty',
        '16 fashion Fashion & Jewellery',
        '17 pets Pets',
        '18 sports-outdoors Sports & Outdoors',
        '19 hobbies-crafts Hobbies & Crafts',
      ],
    );
  });
  it('attaches a new label on ingest', async () => {
    const result = await call<{ competitionId: string }>('api_ingest_competition', {
      source: 'test',
      draft: draft({ labels: ['health-beauty', 'pets'], url: 'https://dbtest.example.com/more-labels' }),
    });
    const attached = await db.query<{ slug: string }>(
      `SELECT l.slug FROM competition_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.competition_id = $1`,
      [result.competitionId],
    );
    assert.deepEqual(attached.rows.map((r) => r.slug).sort(), ['health-beauty', 'pets']);
  });
});
describe('books label', () => {
  it('is seeded with display order 14 and listed', async () => {
    const row = await db.query<{ name: string; display_order: number }>(`SELECT name, display_order FROM labels WHERE slug = 'books'`);
    assert.equal(row.rows.length, 1);
    assert.equal(row.rows[0].name, 'Books & Entertainment');
    assert.equal(row.rows[0].display_order, 14);
    const labels = await call<Array<{ slug: string }>>('api_list_labels');
    assert.ok(labels.some((label) => label.slug === 'books'));
  });
  it('attaches to an ingested listing', async () => {
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      draft: draft({ labels: ['tech', 'books'], url: 'https://dbtest.example.com/books-label' }),
    });
    const attached = await db.query<{ slug: string }>(
      `SELECT l.slug FROM competition_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.competition_id = $1`,
      [result.competitionId],
    );
    assert.deepEqual(attached.rows.map((r) => r.slug).sort(), ['books', 'tech']);
  });
});
function isoToday(): string {
  return new Date().toISOString().slice(0, 10);
}
describe('api_ingest_competition — forum link and gap fill in one call', () => {
  const forum = { slug: 'dbtest-forum', name: 'DBTest Forum', threadUrl: 'https://forum.example.com/t/1', threadTitle: 'DBTest thread' };
  const threadCount = async (competitionId: string): Promise<number> =>
    Number(
      (await db.query('SELECT count(*) AS n FROM competition_forums WHERE competition_id = $1', [competitionId])).rows[0].n,
    );
  it('links the forum thread when the listing is inserted and reports no filled fields', async () => {
    const result = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-forum-1',
      draft: draft({ title: 'DBTest Forum Insert' }),
      forum,
    });
    assert.equal(result.decision, 'inserted');
    assert.deepEqual(result.filled, []);
    assert.equal(await threadCount(result.competitionId), 1);
  });
  it('fills gaps and links the forum thread when the capture merges into a listing', async () => {
    const base = draft({ title: 'DBTest Forum Merge', url: 'https://dbtest.example.com/forum-merge' });
    const first = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-forum-2',
      draft: base,
    });
    const again = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-forum-3',
      draft: {
        ...base,
        entryQuestions: [{ question: 'Which city is the capital of France?', answer: 'Paris', kind: 'question' }],
      },
      forum,
    });
    assert.equal(again.competitionId, first.competitionId);
    assert.equal(again.decision, 'duplicate');
    assert.deepEqual(again.filled, ['entryQuestions']);
    assert.equal(await threadCount(first.competitionId), 1);
    const repeat = await call<IngestCompetitionResponse>('api_ingest_competition', {
      source: 'dbtest',
      sourceId: 'dbtest-forum-4',
      draft: base,
      forum,
    });
    assert.deepEqual(repeat.filled, []);
    assert.equal(await threadCount(first.competitionId), 1);
  });
  it('rolls the whole ingest back when the forum link is invalid', async () => {
    const url = 'https://dbtest.example.com/forum-rollback';
    await assert.rejects(
      call('api_ingest_competition', {
        source: 'dbtest',
        sourceId: 'dbtest-forum-5',
        draft: draft({ title: 'DBTest Forum Rollback', url }),
        forum: { ...forum, slug: '' },
      }),
      /forumSlug and forumName are required/,
    );
    const rows = await db.query('SELECT 1 FROM competitions WHERE title = $1', ['DBTest Forum Rollback']);
    assert.equal(rows.rowCount, 0);
  });
});

describe('comments and reports', () => {
  it('returns a new comment in the same shape as the thread and bounds its length', async () => {
    const author = await createAuthUser('dbtest-commenter@example.com');
    const comment = await call<{
      id: string;
      competitionId: string;
      userId: string;
      userName: string;
      parentId: string | null;
      content: string;
      isPinned: boolean;
      createdAt: string;
      updatedAt: string;
    }>('api_add_comment', {
      competitionId: SEEDED_GAMING_ID,
      userId: author,
      content: '  Database test comment  ',
    });
    assert.equal(comment.competitionId, SEEDED_GAMING_ID);
    assert.equal(comment.userName, 'dbtest-commenter');
    assert.equal(comment.parentId, null);
    assert.equal(comment.content, 'Database test comment');
    assert.equal(comment.isPinned, false);

    const thread = await call<{ comments: { id: string; competitionId: string }[] }>('api_get_competition', {
      competitionId: SEEDED_GAMING_ID,
    });
    assert.ok(thread.comments.some((c) => c.id === comment.id && c.competitionId === SEEDED_GAMING_ID));

    await assert.rejects(
      call('api_add_comment', {
        competitionId: SEEDED_GAMING_ID,
        userId: author,
        content: 'x'.repeat(2001),
      }),
      /too long/,
    );
    await assert.rejects(
      call('api_add_comment', { competitionId: SEEDED_GAMING_ID, userId: author, content: '   ' }),
      /cannot be empty/,
    );
  });

  it('files one open report per person and reason, and updates its note instead of duplicating', async () => {
    const reporter = await createAuthUser('dbtest-reporter@example.com');
    const first = await call<{ id: string; status: string; note: string | null }>('api_report_competition', {
      competitionId: SEEDED_GAMING_ID,
      userId: reporter,
      reason: 'dead-link',
      note: 'The entry page is 404',
    });
    assert.equal(first.status, 'open');
    assert.equal(first.note, 'The entry page is 404');

    const again = await call<{ id: string; note: string | null }>('api_report_competition', {
      competitionId: SEEDED_GAMING_ID,
      userId: reporter,
      reason: 'dead-link',
      note: 'Still down',
    });
    assert.equal(again.id, first.id);
    assert.equal(again.note, 'Still down');

    const otherReason = await call<{ id: string }>('api_report_competition', {
      competitionId: SEEDED_GAMING_ID,
      userId: reporter,
      reason: 'wrong-end-date',
    });
    assert.notEqual(otherReason.id, first.id);

    await assert.rejects(
      call('api_report_competition', { competitionId: SEEDED_GAMING_ID, userId: reporter, reason: 'made-up' }),
      /Unknown report reason/,
    );
    await assert.rejects(
      call('api_report_competition', {
        competitionId: '00000000-0000-4000-8000-0000000000ff',
        userId: reporter,
        reason: 'spam',
      }),
      /Competition not found/,
    );
  });

  it('lists reports for triage, filters by status and resolves and reopens them', async () => {
    const reporter = await createAuthUser('dbtest-triage@example.com');
    const report = await call<{ id: string }>('api_report_competition', {
      competitionId: SEEDED_GAMING_ID,
      userId: reporter,
      reason: 'wrong-prize',
      note: 'Says a car, terms say a £50 voucher',
    });

    const open = await call<{
      items: { id: string; competitionTitle: string; reporterName: string; reason: string; note: string }[];
      total: number;
    }>('api_review_reports', { status: 'open', limit: 200 });
    const listed = open.items.find((item) => item.id === report.id);
    assert.ok(listed);
    assert.equal(listed.reason, 'wrong-prize');
    assert.equal(listed.reporterName, 'dbtest-triage');
    assert.ok(listed.competitionTitle.length > 0);
    assert.ok(open.total >= 1);

    const resolved = await call<{ status: string; resolvedAt: string | null }>('api_resolve_report', {
      reportId: report.id,
      status: 'resolved',
      userId: DEMO_USER_ID,
    });
    assert.equal(resolved.status, 'resolved');
    assert.ok(resolved.resolvedAt);

    const stillOpen = await call<{ items: { id: string }[] }>('api_review_reports', { status: 'open', limit: 200 });
    assert.ok(!stillOpen.items.some((item) => item.id === report.id));

    const reopened = await call<{ status: string; resolvedAt: string | null }>('api_resolve_report', {
      reportId: report.id,
      status: 'open',
      userId: DEMO_USER_ID,
    });
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.resolvedAt, null);

    await assert.rejects(
      call('api_resolve_report', { reportId: report.id, status: 'closed', userId: DEMO_USER_ID }),
      /Unknown report status/,
    );
    await assert.rejects(
      call('api_resolve_report', {
        reportId: '00000000-0000-4000-8000-0000000000ff',
        status: 'resolved',
        userId: DEMO_USER_ID,
      }),
      /Report not found/,
    );
  });

  it('deletes a person\'s reports with their account', async () => {
    const reporter = await createAuthUser('dbtest-report-cascade@example.com');
    await call('api_report_competition', {
      competitionId: SEEDED_GAMING_ID,
      userId: reporter,
      reason: 'duplicate',
    });
    await db.query('DELETE FROM auth.users WHERE id = $1', [reporter]);
    const rows = await db.query('SELECT 1 FROM competition_reports WHERE user_id = $1', [reporter]);
    assert.equal(rows.rowCount, 0);
  });

  it('anon and authenticated cannot execute the report functions or read the table', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['api_report_competition(jsonb)', 'api_resolve_report(jsonb)', 'api_review_reports(jsonb)']) {
        const result = await db.query<{ allowed: boolean }>(
          'SELECT has_function_privilege($1, $2, \'EXECUTE\') AS allowed',
          [role, fn],
        );
        assert.equal(result.rows[0].allowed, false, `${role} ${fn}`);
      }
    }
    // RLS is on with no policies, so a direct client sees no rows rather than an error.
    const reporter = await createAuthUser('dbtest-report-rls@example.com');
    const rows = await asAuthenticated(reporter, () => db.query('SELECT 1 FROM competition_reports'));
    assert.equal(rows.rowCount, 0);
  });
});
