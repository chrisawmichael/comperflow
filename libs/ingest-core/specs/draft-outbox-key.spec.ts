import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { draftOutboxKey, hashCanonicalUrl } from '../canonicalize';
describe('draftOutboxKey', () => {
  it('is the SHA-256 hex of the canonical URL', () => {
    const key = draftOutboxKey({ url: 'https://Example.com/win/?utm_source=x' });
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(key, hashCanonicalUrl('https://example.com/win'));
  });
  it('is the same for URLs that canonicalize alike and differs otherwise', () => {
    assert.equal(draftOutboxKey({ url: 'https://example.com/a?fbclid=1' }), draftOutboxKey({ url: 'https://example.com/a' }));
    assert.notEqual(draftOutboxKey({ url: 'https://example.com/a' }), draftOutboxKey({ url: 'https://example.com/b' }));
  });
  it('throws for a URL that cannot be canonicalized', () => {
    assert.throws(() => draftOutboxKey({ url: 'not a url' }));
  });
});
