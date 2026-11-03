import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canonicalizeUrl,
  hashCanonicalUrl,
  isTrackingParam,
  normalizePromoter,
  normalizeTitle,
  semanticText,
  tryCanonicalizeUrl,
} from '../index';
import { classifySimilarity, describeDedup } from '../dedup';
import { URL_FIXTURES } from './url-fixtures';

describe('canonicalizeUrl', () => {
  for (const fixture of URL_FIXTURES) {
    it(`canonicalizes ${fixture.input}`, () => {
      assert.equal(canonicalizeUrl(fixture.input), fixture.canonical);
    });
  }

  it('is idempotent', () => {
    for (const fixture of URL_FIXTURES) {
      const once = canonicalizeUrl(fixture.input);
      assert.equal(canonicalizeUrl(once), once);
    }
  });

  it('rejects empty and non-http URLs', () => {
    assert.throws(() => canonicalizeUrl('   '), /empty URL/);
    assert.throws(() => canonicalizeUrl('mailto:hello@example.com'), /Invalid URL|Unsupported/);
    assert.equal(tryCanonicalizeUrl('not a url with spaces'), null);
  });

  it('recognises tracking parameters case-insensitively', () => {
    assert.equal(isTrackingParam('UTM_Source'), true);
    assert.equal(isTrackingParam('gclid'), true);
    assert.equal(isTrackingParam('page'), false);
  });
});

describe('hashCanonicalUrl', () => {
  it('collapses tracking variants onto the same SHA-256 hash', () => {
    const a = hashCanonicalUrl('https://example.com/win?utm_source=newsletter');
    const b = hashCanonicalUrl('https://www.example.com/win/?fbclid=zzz');
    assert.equal(a, b);
    assert.match(a, /^[a-f0-9]{64}$/);
  });

  it('separates genuinely different listings', () => {
    assert.notEqual(hashCanonicalUrl('https://example.com/win-a'), hashCanonicalUrl('https://example.com/win-b'));
  });
});

describe('text normalization', () => {
  it('strips company suffixes from promoters', () => {
    assert.equal(normalizePromoter('Acme Competitions Ltd.'), 'acme competitions');
    assert.equal(normalizePromoter('  ACME  GROUP  PLC '), 'acme');
  });

  it('removes filler words from titles', () => {
    assert.equal(normalizeTitle('Win a £500 Amazon Voucher!'), '500 amazon voucher');
    assert.equal(normalizeTitle('Win the Ultimate Family Holiday'), 'ultimate family holiday');
  });

  it('builds the semantic embedding text from promoter + title', () => {
    assert.equal(semanticText('Acme Ltd', 'Win a Car'), 'acme car');
  });
});

describe('classifySimilarity', () => {
  it('accepts matches at or above the 85% threshold', () => {
    assert.equal(classifySimilarity(0.85), 'duplicate');
    assert.equal(classifySimilarity(0.97), 'duplicate');
  });

  it('rejects weaker matches and missing vectors', () => {
    assert.equal(classifySimilarity(0.849), 'distinct');
    assert.equal(classifySimilarity(null), 'distinct');
    assert.equal(classifySimilarity(undefined), 'distinct');
  });

  it('describes every tier for logs and the backoffice', () => {
    assert.equal(describeDedup(null), 'New listing');
    assert.equal(describeDedup(1), 'Deterministic URL hash');
    assert.equal(describeDedup(3), 'Semantic vector clustering');
  });
});
