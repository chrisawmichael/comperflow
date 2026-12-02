# Todo

Working list for Comp-Pulse. Check items off as they land; "verify" means it has not been looked at in a browser yet.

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
- [ ] Verify the "How to enter" block in the running public app.

## Capture

- [x] Prompt asks for every entry action, one per line, including a bonus/extra entry.
- [x] Entry URLs are cleaned at capture: `stripTrackingParams` drops `utm_*`, `fbclid`, `gclid`, `igshid`, `mc_cid` and the other referral parameters while keeping the rest of the address. A cleaned link is probed with the SSRF-safe fetcher (10 s, body discarded), and the listing falls back to the page's own address with a warning when it errors or bounces to the site's home page. The CLI extractor cleans its links the same way.
- [x] Rewriting the links already stored: decided against a bulk pass. There is no API that updates a listing's URL safely, so existing rows keep their links until re-captured or edited in the backoffice.
- [x] A forum capture can no longer store the forum thread as the competition URL: the thread's own address is treated as no link and the item is skipped, and the prompt says so.
- [ ] Fix the MSE My Doris listing by hand: its URL is the forum thread, not the Instagram post.
- [ ] Backfill entry requirements for listings captured before the prompt change (the MSE My Doris listing is missing its bonus Story step). Gap fill now merges new steps into an existing list (migration `20250101002200_merge_entry_requirements.sql`), so re-capturing the page is enough.
- [ ] Verify a quiz whose body lives in an embedded iframe; never infer an answer. The extension already reads every frame (`frame-text.ts`, `all_frames`), so this is a reload-and-capture check, not new code.

## Security

- [ ] Protect the API that populates the database: `POST /api/extension/capture` on capture-api is open, and it is the front door that ends in `api_ingest_competition` writes. Put it behind a token before capture-api is reachable from anywhere but this machine (the extension routes are open on purpose today, per the README's route table).

## Housekeeping

- [ ] Commit the outstanding work: queue labels, entry requirements display, loading lightbox, terms-read-on-duplicate, capture queue.
