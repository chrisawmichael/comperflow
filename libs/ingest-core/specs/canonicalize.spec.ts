import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canonicalizeUrl,
  hashCanonicalUrl,
  isTrackingParam,
  normalizeTitle,
  tryCanonicalizeUrl,
} from '../index';
import { isMailtoLink } from '@comp-pulse/shared-models';
import { isMailtoLink } from '@comp-pulse/shared-models';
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

  it('rejects empty URLs and schemes other than http, https and mailto', () => {
    assert.throws(() => canonicalizeUrl('   '), /empty URL/);
    assert.throws(() => canonicalizeUrl('ftp://example.com/x'), /Invalid URL|Unsupported/);
    assert.throws(() => canonicalizeUrl('javascript:alert(1)'), /Invalid URL|Unsupported/);
    assert.equal(tryCanonicalizeUrl('not a url with spaces'), null);
  });

  it('recognises tracking parameters case-insensitively', () => {
    assert.equal(isTrackingParam('UTM_Source'), true);
    assert.equal(isTrackingParam('gclid'), true);
    assert.equal(isTrackingParam('page'), false);
  });
});

describe('mailto entry links', () => {
  it('rejects a mailto link without one plain address', () => {
    assert.equal(tryCanonicalizeUrl('mailto:'), null);
    assert.equal(tryCanonicalizeUrl('mailto:not-an-address'), null);
    assert.equal(tryCanonicalizeUrl('mailto:a@b.com,c@d.com'), null);
    assert.equal(tryCanonicalizeUrl('mailto:a@b.com?subject=%E0%A4%A'), null);
  });

  it('hashes the same address and subject together, whatever its spelling', () => {
    assert.equal(
      hashCanonicalUrl('mailto:Crossword@radiotimes.com?subject=CROSSWORD WEEK 49'),
      hashCanonicalUrl('mailto:crossword@RADIOTIMES.com?subject=CROSSWORD%20WEEK%2049&body=x'),
    );
  });

  it('keeps one address entered in different weeks as different listings', () => {
    assert.notEqual(
      hashCanonicalUrl('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049'),
      hashCanonicalUrl('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2050'),
    );
  });

  it('recognises a mailto link', () => {
    assert.equal(isMailtoLink(' MAILTO:a@b.co'), true);
    assert.equal(isMailtoLink('https://example.com'), false);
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
  it('removes filler words from titles', () => {
    assert.equal(normalizeTitle('Win a £500 Amazon Voucher!'), '500 amazon voucher');
    assert.equal(normalizeTitle('Win the Ultimate Family Holiday'), 'ultimate family holiday');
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
    assert.equal(describeDedup(2), 'Promoter and end date match');
    assert.equal(describeDedup(3), 'Semantic vector clustering');
  });
});
