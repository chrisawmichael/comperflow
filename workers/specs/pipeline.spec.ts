import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type {
  Embedding,
  ExtractedCompetitionDraft,
  IngestCompetitionPayload,
  IngestCompetitionResponse,
  RawCompetitionPost,
} from '@comp-pulse/shared-models';
import { ingestPosts } from '../src/pipeline';

const posts: RawCompetitionPost[] = [
  { sourceId: 'a', source: 'spec', url: 'https://example.com/a', title: 'A' },
  { sourceId: 'b', source: 'spec', url: 'https://example.com/b', title: 'B' },
  { sourceId: 'c', source: 'spec', url: 'https://example.com/c', title: 'C' },
];

function draftFor(post: RawCompetitionPost): ExtractedCompetitionDraft {
  return {
    title: post.title,
    promoter: 'Spec Promoter',
    description: 'Spec description',
    url: post.url,
    endDate: null,
    category: 'other',
    entryFrequency: null,
    prizeValue: null,
    prizeDescription: null,
    entryQuestion: null,
    entryAnswer: null,
  };
}

describe('ingestPosts', () => {
  it('aggregates funnel decisions into a report', async () => {
    const seen: IngestCompetitionPayload[] = [];
    const decisions: Array<IngestCompetitionResponse['decision']> = ['inserted', 'merged', 'duplicate'];

    const report = await ingestPosts(posts, {
      extract: async (post) => draftFor(post),
      embed: async (): Promise<Embedding> => new Array(768).fill(0.1),
      ingest: async (payload) => {
        seen.push(payload);
        const decision = decisions.shift() ?? 'inserted';
        return {
          competitionId: randomUUID(),
          decision,
          tier: decision === 'inserted' ? null : 2,
          similarity: null,
          channelAppended: decision !== 'inserted',
          competition: null,
        };
      },
    });

    assert.equal(report.processed, 3);
    assert.equal(report.inserted, 1);
    assert.equal(report.merged, 1);
    assert.equal(report.duplicates, 1);
    assert.equal(report.failed, 0);
    assert.equal(report.errors.length, 0);
    assert.equal(seen[0].sourceId, 'a');
    assert.equal(seen[0].source, 'spec');
    assert.equal(seen[0].embedding?.length, 768);
  });

  it('keeps going when one post fails extraction', async () => {
    const report = await ingestPosts(posts, {
      extract: async (post) => {
        if (post.sourceId === 'b') {
          throw new Error('model output was unusable');
        }
        return draftFor(post);
      },
      embed: async () => new Array(768).fill(0.1),
      ingest: async () => ({
        competitionId: randomUUID(),
        decision: 'inserted',
        tier: null,
        similarity: null,
        channelAppended: false,
        competition: null,
      }),
    });

    assert.equal(report.processed, 3);
    assert.equal(report.inserted, 2);
    assert.equal(report.failed, 1);
    assert.deepEqual(report.errors, [{ sourceId: 'b', message: 'model output was unusable' }]);
  });

  it('stores the listing without a semantic fingerprint when embedding fails', async () => {
    const warnings: string[] = [];
    const payloads: IngestCompetitionPayload[] = [];

    const report = await ingestPosts([posts[0]], {
      extract: async (post) => draftFor(post),
      embed: async () => {
        throw new Error('nomic-embed-text is not installed');
      },
      ingest: async (payload) => {
        payloads.push(payload);
        return {
          competitionId: randomUUID(),
          decision: 'inserted',
          tier: null,
          similarity: null,
          channelAppended: false,
          competition: null,
        };
      },
      onWarning: (message) => warnings.push(message),
    });

    assert.equal(report.inserted, 1);
    assert.equal(report.failed, 0);
    assert.equal(payloads[0].embedding, null);
    assert.match(warnings[0], /nomic-embed-text/);
  });

  it('honours the limit option', async () => {
    const report = await ingestPosts(
      posts,
      {
        extract: async (post) => draftFor(post),
        embed: async () => new Array(768).fill(0),
        ingest: async () => ({
          competitionId: randomUUID(),
          decision: 'inserted',
          tier: null,
          similarity: null,
          channelAppended: false,
          competition: null,
        }),
      },
      { limit: 2 },
    );

    assert.equal(report.processed, 2);
  });
});
