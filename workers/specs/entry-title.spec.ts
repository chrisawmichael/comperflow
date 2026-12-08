import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractPageTitle, readEntryPageTitle } from '../src/entry-title';

describe('extractPageTitle', () => {
  it('prefers og:title, in either attribute order', () => {
    const html = `<head><title>Site | Competitions</title>
      <meta content="Win a beanbag &amp; cushion | Woman&#39;s Own" property="og:title"></head>`;
    assert.equal(extractPageTitle(html), "Win a beanbag & cushion | Woman's Own");
  });
  it('falls back to twitter:title, then <title>', () => {
    assert.equal(extractPageTitle('<meta name="twitter:title" content="Win a kids beanbag">'), 'Win a kids beanbag');
    assert.equal(extractPageTitle('<title>\n  Win a kids   beanbag\n</title>'), 'Win a kids beanbag');
  });
  it('restores a name the site cut short, from the page heading', () => {
    const html = `<meta property="og:title" content="Win Ten icon beanbag kids cosy combinati... | Woman's Own Magazine">
      <h1>Win Ten icon beanbag kids cosy combinations</h1>`;
    assert.equal(extractPageTitle(html), "Win Ten icon beanbag kids cosy combinations | Woman's Own Magazine");
    assert.equal(
      extractPageTitle('<title>Win a car… | Site</title><h1>Something else</h1>'),
      'Win a car… | Site',
    );
  });
  it('ignores a title too short to name a competition', () => {
    assert.equal(extractPageTitle('<meta property="og:title" content="Home"><title>Win a kids beanbag</title>'), 'Win a kids beanbag');
    assert.equal(extractPageTitle('<title>Login</title>'), null);
    assert.equal(extractPageTitle('<p>No head</p>'), null);
  });
});

describe('readEntryPageTitle', () => {
  it('reads the title of an HTML page', async () => {
    const title = await readEntryPageTitle('https://a.example/win', async () => ({
      contentType: 'text/html',
      text: '<title>Win a kids beanbag</title>',
    }));
    assert.equal(title, 'Win a kids beanbag');
  });
  it('is null for a page that is not HTML or cannot be fetched', async () => {
    assert.equal(await readEntryPageTitle('https://a.example/t.txt', async () => ({ contentType: 'text/plain', text: '<title>Win a kids beanbag</title>' })), null);
    assert.equal(
      await readEntryPageTitle('https://a.example/win', async () => {
        throw new Error('blocked');
      }),
      null,
    );
  });
});
