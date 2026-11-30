import { fileURLToPath } from 'node:url';
import { createCaptureApiServer } from './capture-api';
import { enrichDraftFromTerms } from './capture';
import { entryProfileFromEnv, resolveEntryBrowserPath } from './entry';
import { createIngestClient } from './ingest-client';
import { createLlmProvider } from './llm';
import { createOutbox } from './outbox';
import { createOutboxSubmitter } from './outbox-flusher';
import { createReadClient } from './read-client';
import { fetchPublicText } from './safe-fetch';
import { createTermsEnricher } from './terms-enrich';

function resolvePort(): number {
  const parsed = Number.parseInt(process.env['CAPTURE_API_PORT'] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3100;
}

const port = resolvePort();
const host = process.env['HOST'] || '127.0.0.1';
const ingestUrl = process.env['INGEST_API_URL'] || 'http://127.0.0.1:3200';
const readUrl = process.env['READ_API_URL'] || 'http://127.0.0.1:3300';
const serviceKey = process.env['INGEST_SERVICE_KEY'];
const outboxDir = process.env['OUTBOX_DIR'] || fileURLToPath(new URL('../../.data/outbox', import.meta.url));
const llm = createLlmProvider();
const agentLlm = createLlmProvider(process.env, { role: 'agent' });

if (!serviceKey) {
  console.warn('Warning: INGEST_SERVICE_KEY is not set, so ingest-api will refuse captured drafts and they stay queued.');
}

const log = (message: string): void => console.log(message);
const ingest = createIngestClient({ baseUrl: ingestUrl, serviceKey });
const enrichFromTerms = createTermsEnricher({ llm, fetchText: (url) => fetchPublicText(url), ingest });
const submitter = createOutboxSubmitter({
  outbox: createOutbox({ dir: outboxDir }),
  client: ingest,
  // Queued drafts get the same terms enrichment a direct capture gets.
  onDelivered: (draft, response) => enrichDraftFromTerms(enrichFromTerms, draft, response, new Set()),
  log,
});
const server = createCaptureApiServer({
  ingest,
  reader: createReadClient({ baseUrl: readUrl }),
  submitter,
  enrichFromTerms,
  log,
  llm,
  agentLlm,
  entry: {
    browserPath: resolveEntryBrowserPath(),
    headless: process.env['ENTRY_HEADLESS'] === 'true',
    userDataDir: process.env['ENTRY_CHROME_PROFILE'],
    profileDirectory: process.env['ENTRY_CHROME_PROFILE_DIRECTORY'],
    // Submitting stays opt-in; the agent fills the form and stops.
    allowSubmit: false,
    profile: entryProfileFromEnv(),
  },
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Comp-Pulse capture-api listening on http://${host}:${actualPort}`);
  console.log(`Models — capture: ${llm.chatModel} | entry: ${agentLlm.chatModel} (${llm.name})`);
  console.log(`Outbox: ${outboxDir} -> ${ingestUrl}`);
  submitter.start();
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}, shutting down.`);
  submitter.stop();
  server.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
