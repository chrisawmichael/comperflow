/**
 * Distinctive example values the capture prompt shows the model, and the guard that catches a
 * reply copying one. A small model sometimes fills a field with the prompt's example when the
 * page does not say (for instance "Tesco" as the promoter). The prompt interpolates these
 * constants, so the guard always checks the examples the model actually saw.
 *
 * Only examples that would be wrong on almost any page are listed. Generic phrases that a real
 * page often states ("UK residents only", "Tag a friend") are not, because dropping them would
 * lose real data.
 */
export const EXAMPLE_TITLE = 'Win an air up Pro 3 bottle';
export const EXAMPLE_ROUTE_TITLE = 'Win 12 Christmas tree ornaments';
export const EXAMPLE_PROMOTER = 'Tesco';
export const EXAMPLE_PRIZE = 'A Bates saddle of your choice';
export const EXAMPLE_CASH_PRIZE = '£1,000 cash';
export const EXAMPLE_MAILTO_ADDRESS = 'win@example.com';
export const EXAMPLE_MAILTO_SUBJECT = 'PRIZE%20DRAW%2012';
export const EXAMPLE_REQUIREMENT = 'Follow @brand';
/** The answer in the "**Answer- Blue**" example of an answer-only forum post. */
export const EXAMPLE_ANSWER = 'Blue';
export const EXAMPLE_TITLES: readonly string[] = [EXAMPLE_TITLE, EXAMPLE_ROUTE_TITLE];
export const EXAMPLE_PRIZES: readonly string[] = [EXAMPLE_PRIZE, EXAMPLE_CASH_PRIZE];
/** Lower-case words only, so case, punctuation and markup do not hide a copy. */
export function exampleKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9£@]+/g, ' ')
    .trim();
}
/**
 * True when `value` is one of `examples` and the page text does not contain it. A page that
 * really says the same thing keeps it. A trailing platform bracket such as "(Instagram)" is
 * ignored, because the prompt asks for one on titles of multi-route competitions.
 */
export function isCopiedExample(value: string | null | undefined, examples: readonly string[], pageText: string): boolean {
  if (!value) {
    return false;
  }
  const key = exampleKey(value.replace(/\s*\([^)]*\)\s*$/, ''));
  if (key === '' || !examples.some((example) => exampleKey(example) === key)) {
    return false;
  }
  return !` ${exampleKey(pageText)} `.includes(` ${key} `);
}
/** True for a mailto: link to the prompt's example address that the page itself never gives. */
export function isCopiedExampleMailto(url: string, pageText: string): boolean {
  return /^mailto:/i.test(url.trim()) && url.toLowerCase().includes(EXAMPLE_MAILTO_ADDRESS) && !pageText.toLowerCase().includes(EXAMPLE_MAILTO_ADDRESS);
}
