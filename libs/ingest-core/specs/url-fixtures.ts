export interface UrlFixture {
  readonly input: string;
  readonly canonical: string;
}

/**
 * Shared between the TypeScript specs and `database/tests` so the worker and
 * PostgreSQL can never silently disagree about the Tier 1 hash.
 */
export const URL_FIXTURES: readonly UrlFixture[] = [
  {
    input: 'https://www.CompetitionSite.co.uk/win-a-car/?utm_source=twitter&utm_medium=social&fbclid=abc123',
    canonical: 'https://competitionsite.co.uk/win-a-car',
  },
  {
    input: 'http://example.com:80/prize/?b=2&a=1&utm_campaign=spring',
    canonical: 'http://example.com/prize?a=1&b=2',
  },
  {
    input: 'https://example.com/?gclid=123&ref=loquax&affiliate=99',
    canonical: 'https://example.com/',
  },
  {
    input: 'HTTPS://WWW.Example.COM/Path/To/Comp///?affiliate=1',
    canonical: 'https://example.com/Path/To/Comp',
  },
  {
    input: 'example.com/win',
    canonical: 'https://example.com/win',
  },
  {
    input: 'https://example.com/comp?keep=1#section',
    canonical: 'https://example.com/comp?keep=1',
  },
  {
    input: 'https://example.com:443/comp/?utm_id=1&utm_term=free&srsltid=xyz',
    canonical: 'https://example.com/comp',
  },
  {
    input: 'mailto:Crossword@RadioTimes.com?subject=CROSSWORD%20WEEK%2049',
    canonical: 'mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049',
  },
  {
    input: 'MAILTO:crossword@radiotimes.com?body=hello&subject=CROSSWORD+WEEK++49#x',
    canonical: 'mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049',
  },
  {
    input: 'mailto:Win@Example.co.uk',
    canonical: 'mailto:win@example.co.uk',
  },
  {
    input: 'mailto:win@example.co.uk?subject=Caf%C3%A9%20%26%20more&cc=x@y.com',
    canonical: 'mailto:win@example.co.uk?subject=Caf%C3%A9%20%26%20more',
  },
];
