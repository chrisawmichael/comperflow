# Todo

Working list for ComperFlow. Check items off as they land; "verify" means it has not been looked at in a browser yet.

## Loading feedback

- [x] Shared loading library (`libs/loading`) with a request counter and HTTP interceptor.
- [x] Full-screen lightbox with a spinner while requests are in flight, wired into both apps' root shell.
- [ ] Verify the lightbox in the running public app and backoffice: appears after ~150 ms on a slow request, never blocks once the request finishes, and is announced to screen readers.

## Backoffice

- [x] Queue items show labels as one comma-separated line instead of a flex row of shrinking spans.
- [x] Entry requirements ("How to enter") shown in the main editor fields, under Description, instead of inside "More details".
- [ ] Verify the comma-separated labels and the "How to enter" textarea in the running backoffice.

## Public directory
- [x] "How to enter" list on both the table row and the tile, hidden when a listing has none.
- [x] "Entered value" stat: the stated prize value of Entered listings, summed on the server (`enteredValue`, migration 30).
- [x] Answer copy icon always visible, centred on the right of the answer box, and the only click target.
- [ ] Verify the Entered value stat and the answer copy icon in the running public app (signed in).
- [ ] Verify the "How to enter" block in the running public app.
- [x] Move directory filtering to the server. `api_list_competitions` already takes `search`, `label`, `competitionType`, `trackingState`, `includeEnded`, `sort`, `sortDirection`, `limit` and `offset`, and returns `total`, `counts` and `labelFacets`; `CompetitionStore` only sends `sort`, `sortDirection` and `limit`, then filters the ≤500 rows in memory. That is a correctness problem before it is a speed one: search only ever matches the rows already downloaded, so anything past the cap is invisible. Use the returned `total` for "Showing" and drop the local `filterCompetitions` pass.
- [x] Extend `api_list_competitions` for the chips as they work today: several included labels/routes plus exclusions in one request (`labels[]`, `competitionTypes[]`, `excludeLabels[]`, `excludeCompetitionTypes[]`), and a route facet so the entry-route counts come from the server like `labelFacets` does.
- [x] Debounce the query once it hits the API: 200–300 ms on the search box, flushed on Enter and blur, and a short ~150 ms coalescing window for rapid chip clicks. The pill's pressed state must change instantly — only the request waits — and in-flight responses are cancelled when a newer filter arrives.

- [x] Tracking follows the server: no optimistic update. `api_set_tracking` returns the stored listing, the store replaces that one row, then reads totals, counts and facets from the new `POST /api/competitions/summary` (shared SQL with the list). The full list is no longer re-fetched after a tracking change, and a listing's control is disabled while its change is in flight.
- [ ] Verify tracking in the running public app (signed in): click and E / I / U change the row only after the reply, the control disables while the request is in flight, the stat strip and chip counts update, a row leaves the Entered or Ignored tab when changed, and a failed save (stop ingest-api) leaves the row as it was with the error banner. Also stop read-api after a save to see the "saved, but the totals could not be refreshed" message.
- [ ] Known limitation: removing a row on a filtered tab shifts paging by one until the next refresh. Fix only if the directory ever pages for real (it loads up to 500 rows today).
## Usability (compared with MSE, Loquax and other comping sites)
- [ ] Tracking that knows about repeat entries. "Entered" is permanent today, but daily and weekly competitions can be entered again. Use the stored `entryFrequency` to show "entered today" (reset next day) or "next entry due", and a tab or filter for "due to enter".
- [ ] "New since your last visit" marker on listings, so a returning user sees what was added.
- [ ] Check the directory on a phone-sized screen (table, tiles, chips, answer boxes, tracking button) and fix what does not work there.
- [ ] Capture volume: the directory is only as good as what is captured. Coverage and freshness are where MSE and Loquax are strongest.
- [ ] Reminders and alerts: closing-soon notices for entered or saved listings, and alerts for new listings that match a saved filter.
- [ ] Grow the community side: comments exist, but hints, "closed early" and winner reports are what keep forum users coming back.

## Capture

- [x] Prompt asks for every entry action, one per line, including a bonus/extra entry.
- [x] Entry URLs are cleaned at capture: `stripTrackingParams` drops `utm_*`, `fbclid`, `gclid`, `igshid`, `mc_cid` and the other referral parameters while keeping the rest of the address. A cleaned link is probed with the SSRF-safe fetcher (10 s, body discarded), and the listing falls back to the page's own address with a warning when it errors or bounces to the site's home page. The CLI extractor cleans its links the same way.
- [x] Rewriting the links already stored: decided against a bulk pass. There is no API that updates a listing's URL safely, so existing rows keep their links until re-captured or edited in the backoffice.
- [x] A forum capture can no longer store the forum thread as the competition URL: the thread's own address is treated as no link and the item is skipped, and the prompt says so.
- [ ] Fix the MSE My Doris listing by hand: its URL is the forum thread, not the Instagram post.
- [ ] Backfill entry requirements for listings captured before the prompt change (the MSE My Doris listing is missing its bonus Story step). Gap fill now merges new steps into an existing list (migration `20250101002200_merge_entry_requirements.sql`), so re-capturing the page is enough.
- [ ] Verify a quiz whose body lives in an embedded iframe; never infer an answer. The extension already reads every frame (`frame-text.ts`, `all_frames`), so this is a reload-and-capture check, not new code.

## Capture spool
- [x] `POST /api/extension/capture` writes the page to `.data/spool/pending` and answers `202 { captureId }`; no model is needed on the request.
- [x] A polling worker inside capture-api processes pending files (`LLM_CONCURRENCY` at a time), retries with a delay, moves files to `done/` or `failed/`, recovers `processing/` at startup and sweeps `done/` after `SPOOL_DONE_RETENTION_DAYS`.
- [x] `capture_reports` keeps the page URL and title, the listing's own entry URL (and every listing's URL), error, attempts, warnings and, for failed captures, the page text.
- [x] Backoffice Captures view (`/captures`): status tabs with counts, both URLs as links, error, attempts, page text on request, Retry and Clear, and a failed-count badge in the header.
- [ ] Verify the extension panel in Chrome: Capture page answers "Captured. ComperFlow will process it in the background." at once and several tabs can be captured in quick succession.
- [ ] Verify the Captures view in the running backoffice: failed capture with a forum page URL and a different competition link, a failed capture with no entry URL, Show page text, Retry, Clear, and the header badge on the review page and the Captures page.
- [ ] Prune old `done` rows in `capture_reports` (the spool sweeps `done/` files, but report rows are kept).
- [ ] The token item under Security stays open. The capture route calls `authorizeCapture(req)` first and it allows everything today; that function is the single place to add the check.
## Models
- [x] `CAPTURE_MODEL`, `CAPTURE_MAX_TOKENS` and `CAPTURE_TIMEOUT_MS` configure page analysis on its own; terms reading keeps the chat model.
- [x] `npm run eval:capture` compares models on five saved pages. qwen3.5-122b-a10b with thinking off: 5/5 at about 40 s a page; gemma-3-27b-it-qat 5/5 at about 44 s with thinner prizes and descriptions; qwen with thinking on fails at the 300-second fetch limit.
- [x] `eval:answers` with qwen thinking off: 17/17 at 3 to 27 s a question (16/17 at about two minutes with thinking on).
- [ ] Add every capture that goes wrong to `workers/evals/capture.eval.ts`, so the eval keeps up with real failures.
- [x] One entry page with several puzzles is one listing with every answer (Sun puzzles thread, TV Choice): prompt rule plus a merge of same-link items. `eval:capture` 6/6 on qwen3.5-122b-a10b with thinking off.
- [x] A poster's remark that mentions answers ("the answer boxes were white on white") is no longer stored as an answer: the prompt says what is not an answer, keeping first-person answers ("I put X"). uDiscover vinyl thread added to `eval:capture` as a no-quiz case; 7/7 on qwen3.5-122b-a10b with thinking off.
- [ ] Known limitation: a page that really holds several competitions at one URL (several submit buttons) is stored as one listing. Rare; not handled.
- [ ] Decide whether to lift the 300-second limit on model calls (Node fetch's headers timeout): an `undici` dispatcher with longer timeouts, or streamed replies. Not needed while thinking is off.

## Comments and reporting

- [x] Comments under competitions. Each listing now has a page at `/competitions/:id`, linked from every table row and tile as "Details · Comments (n) · Report". It renders `api_get_competition`'s thread (pinned first, replies grouped under their root), posts through `POST /api/comments`, and shows a sign-in prompt to anonymous visitors. `api_add_comment` now returns the full comment including `userName` and caps content at 2000 characters. Not built: editing or deleting your own comment, and moderation beyond the pinned flag.
- [x] Report button on every listing for errors: `competition_reports` (migration 23) with one open report per person, listing and reason — sending the same reason again updates the note — behind `POST /api/reports` (signed in, 10 per 10 minutes). The page offers the six reasons and an optional note; new backoffice "Reader reports" panel lists open reports with the reporter and note and resolves, dismisses or reopens them. Not built: anonymous reporting, and a report does not yet flag the listing for re-capture or change its status.
- [ ] Verify comments and reporting end to end in a signed-in browser: post and reply, reload, check the count on the row, report a listing, then resolve it in the backoffice. The specs and the database tests cover each piece, but no sign-in has been driven through the UI.
- [ ] Decide whether a report should also mark the listing for the next capture pass or drop it from the directory. Today a report only reaches the queue.

## Security

- [ ] Protect the API that populates the database: `POST /api/extension/capture` on capture-api is open, and it is the front door that ends in `api_ingest_competition` writes (it now only saves a file, but the worker writes whatever it holds). Put it behind a token before capture-api is reachable from anywhere but this machine (the extension routes are open on purpose today, per the README's route table).

## Housekeeping

- [x] Commit the outstanding work: queue labels, entry requirements display, loading lightbox, terms-read-on-duplicate, capture spool.
- [x] README's License section said MIT and linked to a missing LICENSE file. It now says proprietary, all rights reserved, and the "Contributions welcome" section is gone. Every package.json already has `"private": true`.
