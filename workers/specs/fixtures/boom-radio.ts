/**
 * A real multi-question competition page: https://www.boomradiouk.com/win-cash1/
 * Four quiz questions with three options each and no marked correct answer
 * (question 2 has no question mark). The trailing "Entered" and "Skipped" are
 * the tracking words the user sees beside the listing; they are page controls,
 * not data.
 */
import type { CapturedPage } from '@comperflow/shared-models';

export const BOOM_RADIO_PAGE: CapturedPage = {
  url: 'https://www.boomradiouk.com/win-cash1/',
  title: 'Win Cash!',
  text: `Win Cash!

Win £1000!

Just answer our '60s and '70s questions correctly and you'll be in the draw to win cash!

If you're the lucky winner, we'll announce your name on David Lloyd's programme 10.00 - noon on Monday December 7th on Boom Radio. Make a note - and listen for your name! Good luck!

Who sang the UK's 1969 Eurovision entry?
Lulu
Dusty Springfield
Dana

Which Prime Minister followed Harold Wilson in 1970
James Callaghan
Edward Heath
Alec Douglas Home

The single Baker Street came from which album?
City to City
Off the Wall
Night Owl

"Dad, do you know the piano's on my foot" was a line from a TV ad for which company?
Cadbury
BT
PG Tips

City / Town
Email Address
Name

Terms here. Contest opens at 12.00 on Thursday November 26th 2026 and closes 23:59 on Sunday 6th December 2026. Entries outside these times will be deleted and ineligible.

Entered
Skipped`,
};

/** The four pairs as the model returns them: wording as written, options in the question string. */
export const BOOM_RADIO_QUESTIONS = [
  { question: "Who sang the UK's 1969 Eurovision entry? Options: Lulu / Dusty Springfield / Dana", answer: 'Lulu', kind: 'question' },
  { question: 'Which Prime Minister followed Harold Wilson in 1970 Options: James Callaghan / Edward Heath / Alec Douglas Home', answer: 'Edward Heath', kind: 'question' },
  { question: 'The single Baker Street came from which album? Options: City to City / Off the Wall / Night Owl', answer: 'City to City', kind: 'question' },
  {
    question: '"Dad, do you know the piano\'s on my foot" was a line from a TV ad for which company? Options: Cadbury / BT / PG Tips',
    answer: 'PG Tips',
    kind: 'question',
  },
] as const;

/** A complete model reply for the page: one competition item with the four pairs. */
export const BOOM_RADIO_REPLY = JSON.stringify({
  pageType: 'competition',
  reason: 'entry page',
  forum: null,
  competitions: [
    {
      title: 'Win £1000 cash with Boom Radio',
      promoter: 'Boom Radio',
      description: "Answer four '60s and '70s questions correctly to be in the draw to win £1000.",
      url: BOOM_RADIO_PAGE.url,
      endDate: '2026-12-06',
      labels: ['cash'],
      entryFrequency: 'one-off',
      prizeValue: 1000,
      prizeDescription: '£1000 cash',
      entryQuestions: BOOM_RADIO_QUESTIONS,
    },
  ],
});
