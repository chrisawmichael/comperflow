import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import {
  TermsFetchError,
  fetchPublicText,
  isBlockedAddress,
  probePublicUrl,
  type FetchPublicTextOptions,
  type HopRequest,
  type HopResponse,
} from '../src/safe-fetch';
import { htmlToText } from '../src/terms-text';

const PUBLIC = [{ address: '93.184.216.34', family: 4 }];

function body(text: string): AsyncIterable<Uint8Array> {
  return (async function* () {
    yield Buffer.from(text);
  })();
}

function page(text: string, contentType = 'text/html; charset=utf-8'): HopResponse {
  return { status: 200, headers: { 'content-type': contentType }, body: body(text) };
}

function redirect(location: string, status = 302): HopResponse {
  return { status, headers: { location }, body: body('') };
}

function options(
  respond: (hop: HopRequest) => HopResponse | Promise<HopResponse>,
  extra: Partial<FetchPublicTextOptions> = {},
): FetchPublicTextOptions & { calls: HopRequest[] } {
  const calls: HopRequest[] = [];
  return {
    calls,
    resolve: async () => PUBLIC,
    transport: async (hop) => {
      calls.push(hop);
      return respond(hop);
    },
    ...extra,
  };
}

async function rejection(promise: Promise<unknown>): Promise<TermsFetchError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof TermsFetchError, `expected TermsFetchError, got ${String(error)}`);
    return error;
  }
  throw new assert.AssertionError({ message: 'expected the fetch to be rejected' });
}

describe('fetchPublicText target checks', () => {
  for (const url of [
    'file:///etc/passwd',
    'ftp://example.com/terms.txt',
    'javascript:alert(1)',
    'https://user:secret@example.com/terms',
    'https://example.com:8080/terms',
    'http://example.com:22/terms',
    'not a url',
    'http://localhost/terms',
    'http://app.localhost/terms',
    'http://127.0.0.1/terms',
    'http://127.1/terms',
    'http://2130706433/terms',
    'http://[::1]/terms',
    'http://10.0.0.5/terms',
    'http://192.168.1.1/terms',
    'http://172.16.0.1/terms',
    'http://100.64.0.1/terms',
    'http://0.0.0.0/terms',
    'http://169.254.169.254/latest/meta-data',
    'http://[::ffff:127.0.0.1]/terms',
    'http://[::ffff:7f00:1]/terms',
    'http://[::ffff:169.254.169.254]/terms',
    'http://[fe80::1]/terms',
    'http://[fd00::1]/terms',
    'http://[64:ff9b::7f00:1]/terms',
  ]) {
    it(`rejects ${url} without connecting`, async () => {
      const opts = options(() => page('secret'));
      const error = await rejection(fetchPublicText(url, opts));
      assert.equal(error.kind, 'blocked');
      assert.equal(opts.calls.length, 0);
    });
  }

  it('accepts a public address on the default ports', async () => {
    for (const url of ['http://example.com/terms', 'https://example.com:443/terms', 'http://example.com:80/terms']) {
      const result = await fetchPublicText(url, options(() => page('ok')));
      assert.equal(result.text, 'ok');
    }
  });

  it('rejects a hostname that resolves to a private address', async () => {
    const opts = options(() => page('secret'), { resolve: async () => [{ address: '10.1.2.3', family: 4 }] });
    const error = await rejection(fetchPublicText('https://terms.example.com/', opts));
    assert.equal(error.kind, 'blocked');
    assert.equal(opts.calls.length, 0);
  });

  it('rejects a hostname that resolves to a mix of public and private addresses', async () => {
    const opts = options(() => page('secret'), {
      resolve: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    });
    assert.equal((await rejection(fetchPublicText('https://terms.example.com/', opts))).kind, 'blocked');
  });

  it('rejects a hostname that resolves to an IPv4-mapped loopback address', async () => {
    const opts = options(() => page('secret'), { resolve: async () => [{ address: '::ffff:127.0.0.1', family: 6 }] });
    assert.equal((await rejection(fetchPublicText('https://terms.example.com/', opts))).kind, 'blocked');
  });

  it('fails, not blocks, when the name does not resolve', async () => {
    const opts = options(() => page('x'), {
      resolve: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    assert.equal((await rejection(fetchPublicText('https://nowhere.example.com/', opts))).kind, 'failed');
  });

  it('pins the connection to the checked address', async () => {
    const opts = options(() => page('ok'));
    await fetchPublicText('https://example.com/terms', opts);
    assert.equal(opts.calls[0].address, '93.184.216.34');
    assert.equal(opts.calls[0].family, 4);
  });
});

describe('isBlockedAddress', () => {
  it('allows public IPv4 and IPv6 addresses', () => {
    assert.equal(isBlockedAddress('93.184.216.34'), false);
    assert.equal(isBlockedAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
    assert.equal(isBlockedAddress('::ffff:93.184.216.34'), false);
  });

  it('blocks reserved ranges and malformed input', () => {
    for (const address of ['198.18.0.1', '224.0.0.1', '240.0.0.1', '192.0.0.8', '::', 'ff02::1', '2002:7f00:1::', 'nonsense']) {
      assert.equal(isBlockedAddress(address), true, address);
    }
  });
});

describe('fetchPublicText redirects', () => {
  it('follows a safe redirect and reports the final URL', async () => {
    const opts = options((hop) =>
      hop.url.pathname === '/start' ? redirect('/final') : page('final text', 'text/plain'),
    );
    const result = await fetchPublicText('https://example.com/start', opts);
    assert.equal(result.finalUrl, 'https://example.com/final');
    assert.equal(result.contentType, 'text/plain');
    assert.equal(result.text, 'final text');
  });

  it('rejects a redirect to a private address', async () => {
    for (const target of ['http://169.254.169.254/latest/meta-data', 'http://127.0.0.1/admin', 'http://[::1]/']) {
      const opts = options(() => redirect(target));
      const error = await rejection(fetchPublicText('https://example.com/start', opts));
      assert.equal(error.kind, 'blocked');
      assert.equal(opts.calls.length, 1);
    }
  });

  it('rejects a redirect to a hostname that resolves privately', async () => {
    const opts = options(() => redirect('https://internal.example.com/'), {
      resolve: async (host) => (host === 'internal.example.com' ? [{ address: '10.0.0.9', family: 4 }] : PUBLIC),
    });
    assert.equal((await rejection(fetchPublicText('https://example.com/start', opts))).kind, 'blocked');
    assert.equal(opts.calls.length, 1);
  });

  it('rejects a redirect to a non-http scheme', async () => {
    const opts = options(() => redirect('file:///etc/passwd'));
    assert.equal((await rejection(fetchPublicText('https://example.com/start', opts))).kind, 'blocked');
  });

  it('stops after the redirect limit', async () => {
    const opts = options(() => redirect('/again'));
    const error = await rejection(fetchPublicText('https://example.com/start', opts));
    assert.equal(error.kind, 'failed');
    assert.equal(opts.calls.length, 6);
  });

  it('fails when a redirect has no location', async () => {
    const opts = options(() => ({ status: 302, headers: {}, body: body('') }));
    assert.equal((await rejection(fetchPublicText('https://example.com/start', opts))).kind, 'failed');
  });
});

describe('fetchPublicText response handling', () => {
  it('rejects a PDF and tells the user to paste the text', async () => {
    const opts = options(() => page('%PDF-1.7', 'application/pdf'));
    const error = await rejection(fetchPublicText('https://example.com/terms.pdf', opts));
    assert.equal(error.kind, 'unsupported');
    assert.match(error.message, /application\/pdf/);
    assert.match(error.message, /Paste the text/);
  });

  it('rejects a response with no content type', async () => {
    const opts = options(() => ({ status: 200, headers: {}, body: body('x') }));
    assert.equal((await rejection(fetchPublicText('https://example.com/', opts))).kind, 'unsupported');
  });

  it('accepts text/plain and text/html with a charset', async () => {
    assert.equal((await fetchPublicText('https://example.com/', options(() => page('a', 'text/plain')))).contentType, 'text/plain');
    assert.equal(
      (await fetchPublicText('https://example.com/', options(() => page('<p>a</p>', 'text/html; charset=utf-8')))).contentType,
      'text/html',
    );
  });

  it('fails on a non-success status', async () => {
    const opts = options(() => ({ status: 404, headers: { 'content-type': 'text/html' }, body: body('') }));
    assert.equal((await rejection(fetchPublicText('https://example.com/', opts))).kind, 'failed');
  });

  it('rejects a body over the size cap while streaming', async () => {
    const opts = options(() => page('x'.repeat(50)), { maxBytes: 10 });
    const error = await rejection(fetchPublicText('https://example.com/', opts));
    assert.equal(error.kind, 'failed');
    assert.match(error.message, /too large/);
  });

  it('times out when the server never answers', async () => {
    const opts = options(
      (hop) =>
        new Promise<HopResponse>((_resolve, reject) => {
          hop.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      { timeoutMs: 20 },
    );
    const error = await rejection(fetchPublicText('https://example.com/', opts));
    assert.equal(error.kind, 'failed');
    assert.match(error.message, /too long/);
  });

  it('maps a transport failure to a failed error', async () => {
    const opts = options(() => {
      throw new Error('ECONNRESET');
    });
    assert.equal((await rejection(fetchPublicText('https://example.com/', opts))).kind, 'failed');
  });
});

describe('fetchPublicText default transport', () => {
  it('refuses a real server on 127.0.0.1', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits += 1;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('internal');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      assert.ok(address !== null && typeof address === 'object');
      // Port check fires first for this port, so also try the default-port form against loopback.
      const error = await rejection(fetchPublicText(`http://127.0.0.1:${address.port}/`));
      assert.equal(error.kind, 'blocked');
      const loopback = await rejection(fetchPublicText('http://127.0.0.1/'));
      assert.equal(loopback.kind, 'blocked');
      assert.equal(hits, 0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('probePublicUrl', () => {
  it('returns the final address and status without reading the body', async () => {
    const probe = await probePublicUrl('https://example.com/win?utm_source=x', options(() => page('<html>a page</html>')));
    assert.equal(probe.status, 200);
    assert.equal(probe.finalUrl, 'https://example.com/win?utm_source=x');
  });

  it('follows redirects and reports where it landed', async () => {
    const probe = await probePublicUrl(
      'https://example.com/win',
      options((hop) => (hop.url.pathname === '/win' ? redirect('/competition/win') : page('ok'))),
    );
    assert.equal(probe.finalUrl, 'https://example.com/competition/win');
  });

  it('rejects an error status, which is how a dead link is told from a live one', async () => {
    await assert.rejects(
      () => probePublicUrl('https://example.com/gone', options(() => ({ status: 404, headers: {}, body: body('gone') }))),
      /status 404/,
    );
  });
});

describe('htmlToText', () => {
  it('drops scripts, styles and tags and collapses whitespace', () => {
    const html =
      '<html><head><style>p{color:red}</style><script>var a = "<b>";</script></head>' +
      '<body><!-- note --><h1>Terms</h1><p>Closes&nbsp;on  1&amp;2 June</p><noscript>enable js</noscript></body></html>';
    assert.equal(htmlToText(html), 'Terms Closes on 1&2 June');
  });
});
