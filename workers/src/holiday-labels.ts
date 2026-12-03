import type { CompetitionCategory } from '@comperflow/shared-models';

/**
 * Places a UK audience would call a holiday at home. A prize that names one of
 * these also gets `uk-holidays`, so a listing is never filed under `holidays` alone.
 */
const UK_PLACES = [
  'uk',
  'u.k.',
  'united kingdom',
  'britain',
  'great britain',
  'british',
  'england',
  'english',
  'scotland',
  'scottish',
  'wales',
  'welsh',
  'cornish',
  'northern ireland',
  'scottish islands',
  'isle of wight',
  'isles of scilly',
  'isle of man',
  'london',
  'cornwall',
  'devon',
  'dorset',
  'somerset',
  'yorkshire',
  'lancashire',
  'cheshire',
  'cumbria',
  'northumberland',
  'durham',
  'norfolk',
  'suffolk',
  'kent',
  'sussex',
  'surrey',
  'essex',
  'hampshire',
  'berkshire',
  'buckinghamshire',
  'oxfordshire',
  'gloucestershire',
  'cotswolds',
  'lake district',
  'peak district',
  'new forest',
  'snowdonia',
  'pembrokeshire',
  'anglesey',
  'highlands',
  'edinburgh',
  'glasgow',
  'aberdeen',
  'inverness',
  'manchester',
  'liverpool',
  'birmingham',
  'bristol',
  'leeds',
  'sheffield',
  'newcastle',
  'nottingham',
  'leicester',
  'cardiff',
  'swansea',
  'belfast',
  'oxford',
  'cambridge',
  'bath',
  'york',
  'chester',
  'stratford-upon-avon',
  'blackpool',
  'brighton',
  'bournemouth',
  'torquay',
  'st ives',
] as const;

/** Destinations outside the UK, so a prize that names one also gets `foreign-holidays`. */
const FOREIGN_PLACES = [
  'abroad',
  'overseas',
  'europe',
  'japan',
  'tokyo',
  'kyoto',
  'spain',
  'barcelona',
  'madrid',
  'ibiza',
  'mallorca',
  'majorca',
  'menorca',
  'canary islands',
  'tenerife',
  'france',
  'paris',
  'nice',
  'italy',
  'rome',
  'venice',
  'milan',
  'florence',
  'tuscany',
  'sardinia',
  'sicily',
  'amalfi',
  'greece',
  'athens',
  'crete',
  'santorini',
  'mykonos',
  'rhodes',
  'portugal',
  'lisbon',
  'algarve',
  'madeira',
  'germany',
  'berlin',
  'munich',
  'netherlands',
  'amsterdam',
  'belgium',
  'brussels',
  'ireland',
  'dublin',
  'usa',
  'u.s.a.',
  'united states',
  'america',
  'new york',
  'las vegas',
  'florida',
  'orlando',
  'california',
  'hawaii',
  'canada',
  'toronto',
  'vancouver',
  'mexico',
  'cancun',
  'caribbean',
  'barbados',
  'jamaica',
  'antigua',
  'st lucia',
  'bahamas',
  'maldives',
  'mauritius',
  'seychelles',
  'dubai',
  'abu dhabi',
  'uae',
  'emirates',
  'qatar',
  'oman',
  'turkey',
  'egypt',
  'morocco',
  'marrakech',
  'tunisia',
  'south africa',
  'cape town',
  'kenya',
  'safari',
  'tanzania',
  'zanzibar',
  'australia',
  'sydney',
  'new zealand',
  'fiji',
  'bali',
  'indonesia',
  'thailand',
  'phuket',
  'vietnam',
  'singapore',
  'malaysia',
  'sri lanka',
  'india',
  'goa',
  'china',
  'hong kong',
  'korea',
  'iceland',
  'norway',
  'sweden',
  'denmark',
  'finland',
  'lapland',
  'switzerland',
  'austria',
  'salzburg',
  'croatia',
  'dubrovnik',
  'slovenia',
  'prague',
  'poland',
  'krakow',
  'budapest',
  'romania',
  'bulgaria',
  'estonia',
  'latvia',
  'lithuania',
  'cyprus',
  'malta',
] as const;

/**
 * A holiday is filed under `holidays` and one destination label. The prompt asks
 * the model for both, but a model that returns only `holidays` is completed here
 * from the listing's own words: `uk-holidays` for a destination in the UK,
 * `foreign-holidays` when it is abroad. A holiday that names no destination, or
 * names one at home and one abroad, stays as it is.
 */
export function completeHolidayLabels(
  labels: readonly CompetitionCategory[],
  text: string,
): CompetitionCategory[] {
  if (!labels.includes('holidays') && !labels.includes('uk-holidays') && !labels.includes('foreign-holidays')) {
    return [...labels];
  }

  const out = new Set<CompetitionCategory>(labels);
  out.add('holidays');

  const inUk = mentions(text, UK_PLACES);
  const abroad = mentions(inUk ? without(text, UK_PLACES) : text, FOREIGN_PLACES);
  if (inUk && !abroad) {
    out.add('uk-holidays');
  } else if (abroad && !inUk) {
    out.add('foreign-holidays');
  }
  return [...out];
}

function mentions(text: string, places: readonly string[]): boolean {
  return places.some((place) => placePattern(place).test(text));
}

/** Word match so "Kentucky" is not read as Kent, or "Indian" as India. */
function placePattern(place: string): RegExp {
  const escaped = place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
}

function without(text: string, places: readonly string[]): string {
  return places.reduce((rest, place) => rest.replace(placePattern(place), ' '), text);
}
