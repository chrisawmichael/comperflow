/**
 * A MoneySavingExpert forum post that states the quiz answer without the
 * question ("Answer- All of the above"). The text follows the extension's
 * page-text conventions (links as [text](url), images as [image: alt]). The
 * answer line is built per variant because posters format it in different ways.
 * "Entered" and "Skipped" are page controls, and the wins list is signature noise.
 */
import type { CapturedPage } from '@comperflow/shared-models';

export const FORUM_ANSWER_GLEAM_URL = 'https://gleam.io/giveaways/3Pq1D';

const HEAD = `E: 01/12 8am Win a Bates saddle of your choice (Gleam)
Haribobo19
Haribobo19 Posts: 6,562 Sixth Anniversary 1,000 Posts Photogenic Name Dropper
Ambassador
16 March at 6:26PM
[https://gleam.io/giveaways/3Pq1D](https://gleam.io/giveaways/3Pq1D)
`;

const TAIL = `
We’re giving you the chance to WIN a Bates saddle of your choice!Simply follow the steps below to enter, the winner will be drawn 30 November 2026.Be sure to complete every action to unlock bonus entries!

[image: image.png]
Entered
Skipped
I’m a Forum Ambassador and I support the Forum Team on the Competition Time, Shopping & Freebies and MoneySaving boards.
All views are my own and not the official line of MoneySavingExpert.

2022 wins - 14 (biggest win - Silent Night mattress)
2023 wins - 28 (biggest win - £400)
2024 wins - 32 (biggest win - Lenovo Legion Go)
2025 wins - 81 (biggest win - Samsung Galaxy S25 FE)
2026 Wins -
January - 9
February - 8`;

/** The ways the answer line may reach the model. */
export const FORUM_ANSWER_LINES: Readonly<Record<string, string>> = {
  plain: 'Answer- All of the above',
  bold: '**Answer- All of the above**',
  quote: 'Quote:\nAnswer- All of the above',
  split: 'Answer-\nAll of the above',
  colon: 'Answer: All of the above',
};

export function forumAnswerPage(answerLine: string): CapturedPage {
  return {
    url: 'https://forums.moneysavingexpert.com/discussion/6659981/e-01-12-8am-win-a-bates-saddle-of-your-choice-gleam#latest',
    title: 'E: 01/12 8am Win a Bates saddle of your choice (Gleam)',
    text: `${HEAD}\n${answerLine}\n${TAIL}`,
  };
}
