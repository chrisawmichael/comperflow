import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isMailtoLink, parseMailto } from '@comperflow/shared-models';
describe('parseMailto', () => {
  it('reads a plain address', () => {
    assert.deepEqual(parseMailto('mailto:win@example.com'), { address: 'win@example.com', subject: '' });
  });
  it('is case-insensitive about the scheme and trims', () => {
    assert.deepEqual(parseMailto('  MAILTO:win@example.com '), { address: 'win@example.com', subject: '' });
  });
  it('reads the subject, any case of the field name', () => {
    assert.equal(parseMailto('mailto:a@b.co?Subject=Hello')?.subject, 'Hello');
  });
  it('reads + as a space', () => {
    assert.equal(parseMailto('mailto:a@b.co?subject=Win+a+car')?.subject, 'Win a car');
  });
  it('decodes %20 and collapses whitespace', () => {
    assert.equal(parseMailto('mailto:a@b.co?subject=%20Win%20%20a%0Acar%20')?.subject, 'Win a car');
  });
  it('keeps the raw subject when percent-encoding is bad', () => {
    assert.equal(parseMailto('mailto:a@b.co?subject=100%+sure')?.subject, '100% sure');
  });
  it('ignores other fields and the fragment', () => {
    assert.deepEqual(parseMailto('mailto:a@b.co?body=x&subject=Hi&cc=c@d.co#frag'), { address: 'a@b.co', subject: 'Hi' });
  });
  it('returns null for anything that is not mailto', () => {
    assert.equal(parseMailto('https://example.com'), null);
    assert.equal(parseMailto(''), null);
  });
  it('isMailtoLink agrees', () => {
    assert.equal(isMailtoLink('mailto:a@b.co'), true);
    assert.equal(isMailtoLink('https://example.com'), false);
  });
});
