/**
 * Terms enrichment wiring: read a listing's terms page and fill only the fields
 * the listing is still missing. Shared by capture-api (direct captures) and the
 * outbox flusher (queued drafts), so both behave the same.
 */
import type { EnrichFromTerms } from './capture';
import type { IngestClient } from './ingest-client';
import type { LlmProvider } from './llm-types';
import type { PublicText } from './safe-fetch';
import { readTerms } from './terms';

export function createTermsEnricher(deps: {
  readonly llm: LlmProvider;
  readonly fetchText: (url: string) => Promise<PublicText>;
  readonly ingest: Pick<IngestClient, 'fillGaps'>;
}): EnrichFromTerms {
  return async (input) => {
    const findings = await readTerms(
      { url: input.termsUrl, title: input.title, promoter: input.promoter },
      { llm: deps.llm, fetchText: deps.fetchText },
    );
    // Gap fill only sets fields that are still empty.
    const result = await deps.ingest.fillGaps({ competitionId: input.competitionId, draft: { ...findings } });
    return result.filled;
  };
}
