import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { entryUrlLoads, redirectedToHomePage } from '../src/entry-url';

describe('redirectedToHomePage', () => {
  it('is true when an inner page lands on the site root', () => {
    assert.equal(redirectedToHomePage('https://example.com/win', 'https://example.com/'), true);
    assert.equal(redirectedToHomePage('https://example.com/win', 'https://example.com'), true);
  });

  it('is false for a deeper page, the same page, or a root that was asked for', () => {
    assert.equal(redirectedToHomePage('https://example.com/win', 'https://example.com/competitions'), false);
    assert.equal(redirectedToHomePage('https://example.com/win', 'https://example.com/win'), false);
    assert.equal(redirectedToHomePage('https://example.com', 'https://example.com/'), false);
  });
});

describe('entryUrlLoads', () => {
  const probe = (result: { finalUrl: string; status: number } | Error) =>
    async (): Promise<{ finalUrl: string; status: number }> => {
      if (result instanceof Error) {
        throw result;
      }
      return result;
    };

  it('accepts an address that answers', async () => {
    assert.equal(await entryUrlLoads('https://example.com/win', probe({ finalUrl: 'https://example.com/win', status: 200 })), true);
  });

  it('rejects an error, and a bounce to the home page', async () => {
    assert.equal(await entryUrlLoads('https://example.com/win', probe(new Error('status 404'))), false);
    assert.equal(await entryUrlLoads('https://example.com/win', probe({ finalUrl: 'https://example.com/', status: 200 })), false);
  });
});
