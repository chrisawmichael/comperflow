/**
 * The Secret Escapes "Win a £1,000 getaway" page as the extension sends it (page-text.ts format).
 * The entry form asks two things that are NOT quiz questions: an eligibility confirmation and a
 * marketing-consent choice, each shown as a bold question followed by Yes / No radio buttons.
 * The real page has about fifty near-identical hotel cards after the form. They are stood in for here
 * by generated cards of the same shape and length; the form and the text around it are as sent.
 */
import type { CapturedPage } from '@comp-pulse/shared-models';

const UTM = 'utm_source=hub&utm_medium=SE_marketing&utm_campaign=Black_Friday_Sale_comp_UK_2026';

const INTRO = [
  `[[image: Secret Escapes logo]](https://www.secretescapes.com/current-sales?${UTM})`,
  `**[Invite friends](https://www.secretescapes.com/invite-friends?${UTM})** **[Help Centre](https://www.secretescapes.com/faq?${UTM})**`,
  `[Hotels](https://www.secretescapes.com/hotel-stays/filter?${UTM}) [Package holidays](https://www.secretescapes.com/package-holidays/filter?${UTM}) [Offers](https://www.secretescapes.com/time-limited-deals/filter?${UTM}) [Win £1000](https://mp.secretescapes.com/uk/2026/black-friday-giveaway)`,
  `[My Favourites](https://www.secretescapes.com/my-favourites?${UTM})`,
  'Win a £1,000 getaway',
  "**You book the trip. We'll pick up the tab.**",
  'Did someone say free holiday?',
  "There's no such thing as a free holiday. Uhm, we beg to differ. We're giving away £1,000 towards your next escape, to, well, anywhere! Seven nights in Sardinia? Done. A sun-soaked escape to the Greek islands? It's on us. You pick the destination and we'll pick up the bill. You're welcome. For full T&Cs read [here](https://mp.secretescapes.com/uk/2026/black-friday-giveaway/#modal-competition-terms).",
  '**Enter now**',
  'Fancy a seven night adventure?',
  'A grand escape is just waiting to be had. Fancy a road trip through Italian vineyards? Or an epic Icelandic adventure? Get ahead on your 2027 holiday plans with the ultimate travel giveaway.',
  'Cosy staycation vibes',
  'Head straight for uninterrupted relaxation with our best luxury staycations. From cosy charm in the Cotswolds to chic coastal bliss in Cornwall, which would you choose?',
  'Fill in your details below for your chance to win £1,000',
  '**First name**',
  '**Last name**',
  '**Email**',
];

/** The two form questions that are not quiz questions, each with Yes / No radio buttons. */
const CONFIRMATIONS = [
  '**Are you over 18 years old and a UK resident?**',
  '[ ]\n\nYes\n\n[ ]\n\nNo',
  '**Secret Escapes Limited would like to contact you about other offers, promotions and services that may interest you. Please indicate if you would like to receive our newsletter.**',
  'For more information, you can consult our [privacy and cookie policy](https://www.secretescapes.com/privacy-policy).',
  '[ ]\n\nYes\n\n[ ]\n\nNo',
  'If you send in your data, you also agree to our [terms and conditions](https://mp.secretescapes.com/uk/2026/black-friday-giveaway/#modal-competition-terms) for the competition.',
  '**Submit entry**',
];

/** A genuine quiz question laid out the same way: bold question, Yes / No radio buttons. */
const REAL_QUESTION = [
  '**Is Lisbon the capital of Portugal?**',
  '[ ]\n\nYes\n\n[ ]\n\nNo',
];

const PLACES = [
  'Habarana, Kandy, Ella, Udawalawe & Beruwala, Sri Lanka', 'Kochi, Munnar, Thekkady, Alleppey, Kumarakom, India', 'Canareef Resort Maldives, Addu City, Maldives',
  'Iceland', 'Croatia: Trogir, Split, Brač, Vis, Hvar, Korčula & Dubrovnik', 'Thailand: Khao Lak, Khao Sok, Krabi, Phuket', 'Bali, Nusa Lembongan, Ubud, Lombok',
  'Athens, Tinos, Syros & Serifos, Greece', 'Cairo, Hurghada, Egypt', 'Chamarel & Quatre Cocos, Mauritius', 'Kimpton Vividora Hotel, Barcelona, Spain',
  'The Chess Hotel, Paris, France', 'Arusha, Tarangire, Lake Manyara, Ngorongoro, Zanzibar', 'Balmer Lawn Hotel, Brockenhurst, England', 'Marrakech, Morocco',
  'Taj Coral Reef Resort & Spa, Maldives', 'The Lowry Hotel, Salford, England', 'Tokyo, Nagano, Kanazawa, Kyoto, Osaka, Japan', 'Mellieha, Gozo, Malta',
  'Polo Club, Southam, England', 'Mercure Bridgwater, England', 'The Devonshire Arms Hotel, Bolton Bridge, England', 'The Ormond At Tetbury, England',
  'Ruthin Castle, Wales', 'The Standard Maldives, by Hyatt', 'Low Wood Bay Hotel, Windermere, England', 'TRIBE London Canary Wharf', 'Vaattunki Wilderness Resort, Lapland',
  'Greenwoods Hotel and Spa, Stock, England', 'Lisbon, Portugal', 'Diani Beach & Amboseli, Kenya', 'Maritim Resort & Spa Mauritius', "Marrable's Hotel, London",
  'La Pirogue Mauritius', 'Raffles Dubai Hotel', 'Heritage Avenida Liberdade Hotel, Lisbon', 'White Horse Hotel, Dorking, England', 'Bliss Terra Janna, Marrakech',
  'Gennadi Grand Resort, Rhodes, Greece', 'Hilton Mallorca Galatzo, Spain', 'Formby Hall Golf Resort and Spa, England', 'Burleigh Court, England',
];

/** Filler shaped like the real page: dozens of near-identical hotel cards after the form. */
const CARDS = PLACES.map(
  (place, index) =>
    `**BLACK FRIDAY**\n\n${place}\n\n**Escape number ${index + 1} with a stylish stay and optional excursions**\n\n**BLACK FRIDAY**\n\nFrom **£${100 + index * 37}** per person\n\n£${200 + index * 74} total, 2 people, ${2 + (index % 9)} nights`,
);

const COLLECTIONS = [
  'Spa breaks', 'Boutique hotels', 'Winter sun holidays', 'Beach holidays', 'City breaks', 'Activity holidays', 'Country Hotel Breaks', 'Cruises',
  'Holidays in Europe', 'Romantic getaways', 'Skiing holidays', 'Weekend breaks', 'All-inclusive holidays', 'Honeymoon holidays', 'Iceland holidays',
  'UK countryside under £99', 'Winter wonderland', 'London hotel deals', 'Staycations near London', 'Boutique hotels & holidays', 'Beach Hotels',
  'New York City Breaks', 'Safari holidays', 'Christmas markets', 'Italy holidays', 'Spain holidays', 'UK Spa Breaks', 'Rome City Breaks', 'Paris City Breaks',
  'Lake District Breaks', 'Greece Holidays', 'Adults-only hotels & holidays', 'All-inclusive hotels', 'Croatia holidays', 'Long haul holidays',
  '5* Luxury hotels & holidays', 'Our finest Scotland stays', 'Amsterdam Hotels', 'Great British Breaks', 'Caribbean holidays', 'UK staycations',
  "UK's hidden gems", 'North West England', 'European city breaks', 'LGBTQIAP+ friendly hotels', 'Dubai holidays', 'Maldives holidays', 'Portugal holidays',
  'Sri Lanka holidays', 'City break hotels', 'Hotels with hot tubs',
];
const FOOTER_LINKS = COLLECTIONS.map(
  (name) => `[${name}](https://www.secretescapes.com/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}/filter?${UTM})`,
);
const ATOL =
  'Some of the flights and flight-inclusive holidays on this website are financially protected by the ATOL scheme. But ATOL protection does not apply to all holiday and travel services listed on this website. This website will provide you with information on the protection that applies in the case of each holiday and travel service offered before you make your booking. If you do not receive an ATOL Certificate then the booking will not be ATOL protected. If you do receive an ATOL Certificate but all the parts of your trip are not listed on it, those parts will not be ATOL protected. Please see our booking conditions for information, or for more information about financial protection and the ATOL Certificate go to: www.caa.co.uk';

const AFTER = [
  'Black Friday Sale finds',
  'Recommended (selected)\n\nHighest discount\n\nLowest price\n\nHighest price\n\nNewest',
  ...CARDS,
  '[image: rosette icon]\n**Best price guarantee**\n\nGet the best hotel rates available online. Our low prices can not be beaten, that is a promise!',
  '[image: hotel icon]\n**Expertly hand-picked hotels**\n\nExclusive membership to a wide selection of stylish hotels and holidays selected by our travel experts.',
  `[Terms and Conditions](https://www.secretescapes.com/terms-and-conditions?${UTM})`,
  `[Privacy policy](https://www.secretescapes.com/privacy-policy?${UTM})`,
  ATOL,
  'Collections',
  ...FOOTER_LINKS,
  '© Copyright 2026 Secret Escapes',
];

export const SECRET_ESCAPES_URL = 'https://mp.secretescapes.com/uk/2026/black-friday-giveaway/#entry-form';

function page(form: readonly string[]): CapturedPage {
  return {
    url: SECRET_ESCAPES_URL,
    title: 'Win a £1,000 getaway',
    text: [...INTRO, ...form, ...AFTER].join('\n\n'),
  };
}

/** The page as captured: only form confirmations, no quiz. entryQuestions must come out empty. */
export function secretEscapesPage(): CapturedPage {
  return page(CONFIRMATIONS);
}

/** The same page with one genuine Yes / No quiz question added before the confirmations. */
export function secretEscapesPageWithQuiz(): CapturedPage {
  return page([...REAL_QUESTION, ...CONFIRMATIONS]);
}
