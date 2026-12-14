# ComperFlow

## Overview

ComperFlow is a modern, high-performance competition directory and tracking utility. It aggregates free-to-enter draws, quizzes, and competitions across the UK market, serving both 'power compers' and casual users with a fast and elegant interface.

## Contents

- [State management](#state-management)
- [Project Structure](#project-structure)
- [Setup Instructions](#setup-instructions)
- [Local AI Configuration](#local-ai-configuration)
- [Chrome Extension](#chrome-extension)
- [Directory Filters](#directory-filters)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [HTTP API](#http-api)
- [Database Management & SQL Execution](#database-management--sql-execution)
- [Privacy and data](#privacy-and-data)
- [npm Scripts](#npm-scripts)
- [License](#license)

## State management

Shared state lives in NgRx Signals `signalStore`s (`@ngrx/signals`): `CompetitionStore` (public), `ReviewStore` and `StatsStore` (backoffice) and `AuthStore` (`libs/auth`, session, profile and sign-in actions; the interceptor reads its token). Reusable store features live in `libs/store-features`. Async work uses `rxMethod`, not `.subscribe()`. State local to one component stays in plain signals.

## Project Structure

```text
comperflow/
├── apps/
│   ├── comperflow-public/          # Public user directory & tracking PWA
│   │   ├── src/
│   │   │   ├── app/                # components, services, signals, models, NgRx Signals store
│   │   │   └── specs/              # Unit & component specs
│   │   ├── e2e/                    # glassbox journeys + page objects (anonymous browse, email sign-up)
│   │   ├── vercel.json             # SPA rewrite: every path serves index.html
│   │   └── package.json
│   ├── comperflow-backoffice/      # Private admin curation & review panel
│   │   ├── src/app/                # review queue, editor, NgRx Signals stores
│   │   ├── src/specs/
│   │   └── e2e/                    # glassbox journeys + page objects (anonymous redirect to /login)
│   ├── proxy.conf.cjs              # Dev proxy for both apps: routes each /api path to its service
│   └── comperflow-extension/       # Chrome MV3 capture panel
│       ├── manifest.json
│       ├── specs/                  # page-text spec (run by test:core)
│       ├── scripts/
│       │   └── copy-assets.mjs     # copies the manifest into dist/
│       └── src/
│           ├── background.ts       # Service worker: every API call
│           ├── content.ts          # Shadow-DOM panel (classic content script)
│           ├── page-text.ts        # Builds the page text sent for capture (classic script)
│           ├── frame-text.ts       # Reads the text of every frame on the page, so embedded forms are captured
│           ├── popup.html / popup.ts # Toolbar popup: enable everywhere / per site
│           ├── config.ts           # API base URL
│           └── chrome.d.ts         # Ambient chrome.* declarations
├── libs/
│   ├── shared-models/              # Shared domain types, incl. extension contracts
│   │   └── models/
│   │       ├── competition.ts
│   │       ├── extension.ts        # capture request / result types
│   │       ├── ingestion.ts
│   │       ├── api.ts
│   │       ├── constants.ts
│   │       ├── links.ts            # parseMailto, isMailtoLink, entryLinkTarget
│   │       ├── captures.ts         # capture spool report types (CaptureReport, CompetitionCapturePage)
│   │       ├── discussion.ts       # comments and reader reports
│   │       └── tracking.ts
│   ├── auth/                       # Sign-in: Supabase client, AuthStore, interceptor, guards, login pages, account menu
│   ├── store-features/             # Shared signalStore features: withMessages, withDraftEditing, withRequestState, apiErrorMessage, readApiError
│   ├── ingest-core/                # URL canonicalization & Tier-1 dedup engine
│   ├── loading/                    # Request counter, HTTP interceptor and the loading lightbox for both apps
│   └── theme/                      # ThemeService + toggle shared by both Angular apps
├── supabase/                       # Local Supabase stack (Postgres 17 + pgvector, Auth)
│   ├── config.toml                 # Ports, Google OAuth, redirect URLs
│   ├── migrations/
│   │   ├── 20250101000000_schema.sql     # Extensions, enums, tables, indexes
│   │   ├── 20250101000100_functions.sql  # Database API stored procedures
│   │   ├── 20250101000200_promoter_tier2.sql  # promoter column + Tier 2 dedup
│   │   ├── 20250101000300_listing_details.sql # start date, age, eligibility, entry requirements
│   │   ├── 20250101000400_published_management.sql # 'save' review action, api_delete_competition
│   │   ├── 20250101000500_fill_gaps.sql      # api_fill_competition_gaps
│   │   ├── 20250101000600_fill_gaps_answer_only.sql # answer-only drafts fill a missing answer
│   │   ├── 20250101000700_route_listings.sql # one listing per entry route
│   │   ├── 20250101000800_sort_direction.sql # sortDirection for the public directory
│   │   ├── 20250101000900_sibling_routes.sql # siblings: other routes of the same prize
│   │   ├── 20250101001000_auth_profiles.sql  # profiles tied to auth.users, RLS, api_auth_identity, function revokes
│   │   ├── 20250101001100_account_data.sql   # api_export_my_data, api_delete_account
│   │   ├── 20250101001200_competition_questions.sql # competition_questions table, drops entry_question/entry_answer
│   │   ├── 20250101001300_draw_date.sql   # draw_date column
│   │   ├── 20250101001400_channel_merge_reason.sql # merge_tier and merge_similarity on channels
│   │   ├── 20250101001500_holiday_labels.sql # uk-holidays and foreign-holidays labels
│   │   ├── 20250101001600_optional_end_date.sql # closing date no longer required to publish
│   │   ├── 20250101001700_books_label.sql # books label
│   │   ├── 20250101001800_suggested_label.sql # suggested_label, api_label_suggestions, ingest_competition_core (dedup funnel), same_entry_route
│   │   ├── 20250101001900_more_labels.sql    # five more labels; cars and books widened
│   │   ├── 20250101002000_mailto_entry_urls.sql # canonicalize_url accepts mailto: entry links
│   │   ├── 20250101002100_ingest_forum_and_gaps.sql # api_ingest_competition also fills gaps and links the forum thread
│   │   ├── 20250101002200_merge_entry_requirements.sql # gap fill tops up entry requirements
│   │   ├── 20250101002300_comments_and_reports.sql # bounded comments, competition_reports
│   │   ├── 20250101002400_server_filters.sql # directory chip filters in SQL, route facets
│   │   ├── 20250101002500_capture_reports.sql # capture_reports: the spool's report for the backoffice
│   │   ├── 20250101002600_capture_page_type.sql # capture_reports keeps the model's page type and reason
│   │   ├── 20250101002700_capture_page_signals.sql # capture_reports keeps the forum signs the model saw
│   │   ├── 20250101002800_competition_capture_pages.sql # api_competition_captures: the pages a listing was captured from
│   │   ├── 20250101002900_tracking_server_truth.sql # api_set_tracking returns the stored listing; api_competitions_summary; shared directory filtering
│   │   ├── 20250101003000_entered_value.sql # list and summary also return enteredValue
│   │   ├── 20250101003100_entry_sites.sql # tiers 2 and 3 never merge listings on different websites
│   │   ├── 20250101003200_export_reports.sql # personal-data export includes the user's reports
│   │   └── 20250101003300_tier2_title_check.sql # tier 2 also needs a title at least 75% similar
│   └── seed.sql                    # Reference data only: labels, types, forums (no demo user)
├── database/
│   ├── tests/                      # Database function tests
│   └── tools/
│       ├── apply.ts                # Applies migrations, seed and test sample data to the test database
│       └── auth-stub.sql           # Minimal auth schema and roles for the test database
├── workers/                        # Local AI processing hub & JSON API
│   ├── src/
│   │   ├── capture-api.ts          # capture-api routes (:3100): capture receipt, read-terms, capture retry/clear, outbox depth
│   │   ├── capture-server.ts       # capture-api wiring: model providers (CAPTURE_MODEL, analysis role), outbox flusher, spool worker (no database)
│   │   ├── ingest-api.ts           # ingest-api routes (:3200): the only writer
│   │   ├── ingest-server.ts        # ingest-api wiring: pool, INGEST_FUNCTIONS allowlist
│   │   ├── read-api.ts             # read-api routes (:3300): queries only
│   │   ├── read-server.ts          # read-api wiring: pool, READ_FUNCTIONS allowlist
│   │   ├── http-kit.ts / auth-guards.ts / service-key.ts / ingest-validate.ts  # Route-table server (createJsonService), runService, HTTP helpers; auth guards, service key, ingest validation
│   │   ├── auth.ts / rate-limit.ts             # JWT verification against the GoTrue JWKS, admin check; per-user rate limiter
│   │   ├── ingest-client.ts / read-client.ts   # capture-api's HTTP clients for the other two services
│   │   ├── outbox.ts / outbox-flusher.ts       # Durable file outbox and retry loop
│   │   ├── spool.ts / spool-worker.ts          # Capture spool (pending, processing, done, failed) and the polling worker
│   │   ├── db.ts                   # JSON-in / JSON-out Postgres function bridge
│   │   ├── llm.ts                  # Provider factory & model roles
│   │   ├── llm-types.ts            # LlmProvider contract
│   │   ├── lmstudio.ts             # LM Studio (OpenAI-compatible) client
│   │   ├── ollama.ts               # Ollama client (alternative provider)
│   │   ├── extract.ts              # CLI extraction prompt & parsers
│   │   ├── prompt-examples.ts      # Capture prompt examples & the copied-example guard
│   │   ├── draft-fields.ts         # Capture schema, prompt rules & validation for entry details
│   │   ├── entry-questions.ts      # Entry question list: schema, prompt rules, parsing
│   │   ├── entry-url.ts            # Checks that a cleaned entry link still loads
│   │   ├── holiday-labels.ts       # Completes UK / foreign holiday labels from the prize text
│   │   ├── capture.ts              # Page classification & capture service
│   │   ├── crossword.ts            # ACROSS / DOWN answer detection, appended to descriptions
│   │   ├── answer-finder.ts        # Second-pass answer lookup with the analysis model
│   │   ├── terms-enrich.ts         # Terms reading + gap fill after ingest (direct and queued drafts)
│   │   ├── terms.ts                # T&Cs reading: schema, prompt, validation
│   │   ├── safe-fetch.ts           # SSRF-safe public page fetcher for T&Cs links
│   │   ├── terms-text.ts           # HTML to visible text
│   │   ├── pipeline.ts             # Batch ingest orchestration
│   │   └── agent.ts                # CLI ingest runner
│   ├── specs/                      # node --test specs (services, capture, outbox, clients, …) and fixtures/
│   ├── evals/                      # answer-finder.eval.ts (npm run eval:answers), capture.eval.ts (npm run eval:capture)
│   └── package.json
├── scripts/
│   ├── dev.mjs                     # read-api, ingest-api, capture-api, public app and backoffice, with a preflight check
│   ├── restart.mjs                 # Stop everything, reset the databases, load models, rebuild the extension, then dev
│   └── llm-up.mjs                  # Start LM Studio and load the models
├── docs/                           # architecture.md, project-context.md
├── .data/outbox/                   # capture-api's undelivered drafts (git-ignored, created on first use)
├── .data/spool/                    # Captured pages: pending/, processing/, done/, failed/ (git-ignored, created on first use)
├── .env.example
└── README.md
```

## Setup Instructions

1. Clone the repository:
   ```sh
   git clone https://github.com/chrisawmichael/comperflow.git
   cd comperflow
   ```
2. Install dependencies:
   ```sh
   npm install
   ```
3. Install [Docker](https://www.docker.com/) (or OrbStack) and the Supabase CLI:
   ```sh
   brew install supabase/tap/supabase
   ```
4. Copy the env template and fill in the Google OAuth credentials (see [Local Supabase and Google sign-in](#local-supabase-and-google-sign-in)). `.env` also needs `SUPABASE_ANON_KEY` (from `supabase status`) and `ADMIN_EMAILS` (the addresses allowed into the backoffice). Each service reads `../.env` on start:
   ```sh
   cp .env.example .env
   ```
5. Start the local Supabase stack, then apply the schema, functions and seed:
   ```sh
   npm run db:up           # supabase start
   npm run db:reset        # supabase db reset: migrations + seed
   npm run db:apply        # test database (comperflow_test) used by npm run test:db
   ```
6. Start LM Studio's server and load the models (see [Local AI Configuration](#local-ai-configuration)):
   ```sh
   npm run llm:up          # server on :1234, capture model at 32k context + embedding model
   ```
7. Start everything:
   ```sh
   npm run dev             # read-api :3300, ingest-api :3200, capture-api :3100, public app :4200, backoffice :4300
   ```
   `npm run dev` does not start Supabase or the models. It checks for them first and prints a warning for anything missing (see [Running the stack](#running-the-stack)). To run one piece at a time use `npm run api:read`, `npm run api:ingest`, `npm run api:capture`, `npm start` or `npm run start:backoffice`.
8. Build and load the Chrome extension (see [Chrome Extension](#chrome-extension)):
   ```sh
   npm run build:extension
   ```

### Running the stack
Day to day, three things need to be running. Only the last is started by `npm run dev`.

| Piece | Start | Check |
| --- | --- | --- |
| Supabase (Postgres :54322, Auth :54321). Needs Docker running first | `npm run db:up` | `supabase status` |
| LM Studio server and models | `npm run llm:up` (add `-- --analysis` for the analysis model) | `lms ps` |
| read-api, ingest-api, capture-api, public app, backoffice | `npm run dev` | Output lines are prefixed `[read]`, `[ingest]`, `[capture]`, `[web]`, `[admin]` |

`npm run dev` warns, and keeps going, when Supabase is not reachable on :54322, the LM Studio server is not reachable on :1234, or the capture or embedding model is not loaded. Without the models, capture and entry fail. If any one process exits (for example because its port is already in use), `npm run dev` stops all the others, so check that nothing else holds :3100, :3200, :3300, :4200 or :4300. Stop everything with Ctrl+C.

`npm run restart` resets and restarts the whole stack in one go, for example after new migrations. It stops anything on :3000, :3100, :3200, :3300, :4200 and :4300, starts Supabase if needed, runs `db:reset` (this deletes all dev data), empties the capture spool (every file in `pending`, `processing`, `done` and `failed` under `.data/spool`, or `SPOOL_DIR`) and runs `db:apply`, loads the models (`llm:up`, a warning only if that fails), rebuilds the extension, then runs `npm run dev`. Press the extension's reload button in `chrome://extensions` afterwards. `npm run llm:down` unloads all models and `npm run db:down` stops Supabase.

## Local AI Configuration

The workers talk to LM Studio's OpenAI-compatible API by default. No SDK sits in between — just `fetch` against `/v1/chat/completions` and `/v1/embeddings`.

### Model roles

Four chat roles plus an embedding model are configured independently, so each local model can do the job it is best at. Only the chat, analysis and embedding models are used on the normal request path; the forum-thread and reasoning roles are configurable but are not called by capture today.

| Role | Env var | Default | Used for |
| --- | --- | --- | --- |
| Page capture | `CAPTURE_MODEL`, else `LM_STUDIO_CHAT_MODEL` | `gemma-3-27b-it-qat` | Classifying a captured page and extracting its listings. Recommended: `CAPTURE_MODEL=qwen3.5-122b-a10b` with thinking off (see [Choosing the capture model](#choosing-the-capture-model)). Terms reading keeps the chat model either way |
| Analysis | `LM_STUDIO_ANALYSIS_MODEL` | `qwen3.5-122b-a10b` | The capture answer lookup, and the recommended page analysis model (`CAPTURE_MODEL`). Run it with thinking off. `LM_STUDIO_AGENT_MODEL`, the name from before the Enter agent was removed, is still read |
| Forum threads | `LM_STUDIO_THREAD_MODEL` | `qwen2.5-coder-32b-instruct` | Parsing many listings out of one thread page |
| Reasoning | `LM_STUDIO_REASONING_MODEL` | `deepseek-r1-distill-llama-70b` | Optional escalation for hard pages |
| Embeddings | `LM_STUDIO_EMBEDDING_MODEL` | `text-embedding-nomic-embed-text-v1.5` | Tier-3 semantic dedup (embeds the normalised title only) |

```sh
LM_STUDIO_HOST=http://127.0.0.1:1234/v1
LM_STUDIO_CHAT_MODEL=gemma-3-27b-it-qat
LM_STUDIO_ANALYSIS_MODEL=qwen3.5-122b-a10b
LM_STUDIO_THREAD_MODEL=qwen2.5-coder-32b-instruct
LM_STUDIO_REASONING_MODEL=deepseek-r1-distill-llama-70b
LM_STUDIO_EMBEDDING_MODEL=text-embedding-nomic-embed-text-v1.5
# Recommended: page analysis on the larger analysis model (thinking off in LM Studio)
CAPTURE_MODEL=qwen3.5-122b-a10b
CAPTURE_MAX_TOKENS=16000
CAPTURE_TIMEOUT_MS=600000
LM_STUDIO_ANALYSIS_CONTEXT=65536
```
### Choosing the capture model
Measured with `npm run eval:capture` (saved pages: MSE threads, one of them three puzzles answered on one Sun page, and one promoter page; the table's figures are from its first five pages) and `npm run eval:answers` (17 lookup questions, including traps):

| Model | Thinking | Capture eval | Seconds a page | Answer eval | Seconds a question |
| --- | --- | --- | --- | --- | --- |
| `qwen3.5-122b-a10b` | off | 5/5 | 40 | 17/17 | 3 to 27 |
| `qwen3.5-122b-a10b` | on | 0/5 (every call over 300 s) | over 300 | 16/17 (one timeout) | about 120 |
| `gemma-3-27b-it-qat` | none | 5/5 | 44 | 28 of 34 (fails every trap) | |

Both models classify the five pages correctly and pick the right entry URL. qwen with thinking off keeps more of the prize (the Kindle page's 2nd and 3rd prizes, the TV Choice cash prize), writes descriptions that follow the rule (context, not the prize), and gives more specific reasons. Qwen 3.5 is a mixture-of-experts model with about 10B parameters active per token, so it is about as fast as the dense 27B gemma once it stops thinking first.

**Thinking must be off.** Qwen 3.5 thinks before it answers by default, and the setting lives in LM Studio, not in this repo: in My Models, open the model's settings and turn off Enable Thinking (or put `{%- set enable_thinking = false %}` as the first line of its Jinja prompt template), then unload and reload it. The setting applies to every role that uses the model, so the answer lookup and page analysis run without thinking too. Check it with:
```sh
curl -s http://127.0.0.1:1234/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model":"qwen3.5-122b-a10b","messages":[{"role":"user","content":"Reply with: ready"}],"max_tokens":50}'
```
The reply's `usage.completion_tokens_details.reasoning_tokens` must be `0`. With thinking on, page analysis takes over 300 seconds and fails (see the 300-second limit below), so every capture ends in `failed/` after its retries.

Add a page to `workers/evals/capture.eval.ts` (and its text to `workers/specs/fixtures/`) whenever a capture goes wrong, so the next model is judged on the problems that have actually happened.
### Starting LM Studio and loading models
The LM Studio app needs to be running, or the background service started by `lms server start`. Then:
```sh
npm run llm:up              # chat + embedding models, plus CAPTURE_MODEL when it is set
npm run llm:up -- --analysis   # also the analysis model (large; for the capture answer lookup). --agent and --entry are older names for the same flag
npm run llm:down            # unload every model
```
The script reads the same `LM_STUDIO_*` and `CAPTURE_MODEL` variables as the API, from the shell or `.env`, and leaves already-loaded models alone (unload a model with `llm:down` to reload it with a new context length). `LM_STUDIO_CHAT_CONTEXT` (default `32768`) sets the chat model's context length, and `LM_STUDIO_ANALYSIS_CONTEXT` (default `32768`) the analysis model's. When `CAPTURE_MODEL` is the analysis model it is loaded once, with `LM_STUDIO_ANALYSIS_CONTEXT`, even without `--agent`; use `65536` so a 60,000-character page (about 15,000 tokens) and a 16,000-token reply fit. LM Studio loads a model it was not asked to load with 8,192 tokens, which is too small for any of these jobs, and so does reloading a model from the LM Studio app: reload with `lms unload <model>` and `npm run llm:up -- --agent` instead.

### Constraints worth knowing

- **Load the capture model with a large context.** LM Studio defaults to 8,192 tokens, which a long page can overflow (capture sends up to 60,000 characters plus the schema; most pages are far shorter). `npm run llm:up` loads it with `LM_STUDIO_CHAT_CONTEXT`, or `LM_STUDIO_ANALYSIS_CONTEXT` when the capture model is the analysis model. LM Studio can also load a model on first use, but that path uses the default 8,192-token context, makes the first capture wait for the load, and can unload the chat model whenever the embedding model is called. `lms ps` shows what is loaded.
- **The embedding model must produce 768 dimensions** to match the `vector(768)` column. Any other size fails with a message naming the model, rather than writing a mismatched vector.
- **Reasoning models belong off the request path.** `deepseek-r1-distill-llama-70b` spends its token budget on `reasoning_content` before it writes an answer; a 400-token request returns empty `content` after about 70 seconds. Give reasoning models a large `maxTokens` budget and keep them out of the capture and entry roles. A model that can switch thinking off (Qwen 3.5) is fine there once it is off.
- **No model call can take longer than 300 seconds.** The workers use Node's built-in `fetch`, which gives up when no response headers arrive within 300 seconds, and LM Studio sends nothing until the whole reply is ready. The call then fails with "Could not reach LM Studio … fetch failed", whatever `CAPTURE_TIMEOUT_MS` or the lookup's own limit says. A model that thinks first can hit this on a long page.
- **Structured output is enforced with `json_schema`.** Labels are constrained to the nineteen category slugs, so the model cannot invent categories. When no label fits the prize it must pick `other`, and may then put a short category name in `suggestedLabel` for the reviewer to consider.
- `LLM_PROVIDER=ollama` switches every role back to Ollama (`OLLAMA_HOST`, `OLLAMA_CHAT_MODEL`, `OLLAMA_ANALYSIS_MODEL`, `OLLAMA_EMBEDDING_MODEL`). Ollama has no schema grammar, so it uses `format: "json"` and the same tolerant parser.

### Health check

```sh
curl -s http://127.0.0.1:1234/v1/models | python3 -m json.tool
curl -s -X POST http://127.0.0.1:1234/v1/embeddings \
  -H 'content-type: application/json' \
  -d '{"model":"text-embedding-nomic-embed-text-v1.5","input":"acme win a car"}'
```

### Full environment reference

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` | Local Supabase Postgres for read-api, ingest-api and the CLI (capture-api never connects) |
| `SUPABASE_URL` | `http://127.0.0.1:54321` | Local Supabase API gateway. read-api and ingest-api verify tokens against `${SUPABASE_URL}/auth/v1`, and read-api serves it from `GET /api/config` |
| `SUPABASE_ANON_KEY` | none | Printed by `supabase status`. read-api serves it from `GET /api/config` so the apps can start sign-in; without it that route answers `503` |
| `ADMIN_EMAILS` | none | Comma, semicolon or space separated addresses allowed into the backoffice, case-insensitive. `googlemail.com` and `gmail.com` count as the same mailbox. Unset means nobody is admin. Restart read-api and ingest-api (or `npm run dev`) after changing it |
| (no service-role key) | n/a | Account deletion needs no `service_role` key. ingest-api deletes through its `DATABASE_URL` connection. Never put a service-role key in a browser app |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | none | Google OAuth credentials read by `supabase/config.toml` |
| `HOST` | `127.0.0.1` | Bind address of all three services |
| `CAPTURE_API_PORT` | `3100` | capture-api port |
| `INGEST_API_PORT` | `3200` | ingest-api port |
| `READ_API_PORT` | `3300` | read-api port |
| `INGEST_SERVICE_KEY` | none | Shared secret for `POST /api/ingest/*` (header `x-service-key`). Unset means ingest-api answers `503 service_key_unconfigured`. `npm run dev` generates one when it is unset. Never give it to the extension or a browser app |
| `INGEST_API_URL` / `READ_API_URL` | `http://127.0.0.1:3200` / `:3300` | Where capture-api finds the other services; also the targets of the dev proxy `apps/proxy.conf.cjs` (which also reads `CAPTURE_API_URL`, default `:3100`) |
| `OUTBOX_DIR` | `<repo>/.data/outbox` | Where capture-api keeps drafts it could not deliver to ingest-api yet |
| `SPOOL_DIR` | `<repo>/.data/spool` | Where capture-api saves each captured page until the worker has processed it (`pending/`, `processing/`, `done/`, `failed/`) |
| `CAPTURE_MAX_ATTEMPTS` | `3` | Tries per capture before it moves to `failed/` |
| `CAPTURE_MODEL` | `LM_STUDIO_CHAT_MODEL` | Model for page analysis only (recommended `qwen3.5-122b-a10b`, thinking off). `npm run llm:up` loads it; when it is the analysis model it is loaded with `LM_STUDIO_ANALYSIS_CONTEXT` |
| `CAPTURE_MAX_TOKENS` | `4000` | Reply budget for one page analysis. A long forum thread with many listings needs more; `16000` is a safe ceiling |
| `CAPTURE_TIMEOUT_MS` | `240000` | Time limit for one page analysis call. Captures are spooled, so a long limit only slows the queue. Values above `300000` have no effect: Node's fetch gives up at 300 seconds |
| `CAPTURE_RETRY_DELAY_MS` | `60000` | Wait before a retry, multiplied by the attempts already made |
| `SPOOL_DONE_RETENTION_DAYS` | `7` | Days a processed page stays in `done/` before it is deleted. `failed/` is never swept |
| `SPOOL_POLL_MS` | `2000` | How often the worker lists `pending/` |
| `LLM_PROVIDER` | `lmstudio` | `lmstudio` or `ollama` |
| `LM_STUDIO_HOST` | `http://127.0.0.1:1234/v1` | LM Studio base URL |
| `LM_STUDIO_CHAT_MODEL` | `gemma-3-27b-it-qat` | Capture / classification |
| `LLM_CONCURRENCY` | `1` | How many spooled captures the worker processes at once; the rest wait as files in `pending/` (clamped to 32) |
| `LM_STUDIO_ANALYSIS_MODEL` | `qwen3.5-122b-a10b` | Analysis role: capture answer lookup (falls back to the old `LM_STUDIO_AGENT_MODEL`) |
| `LM_STUDIO_THREAD_MODEL` | `qwen2.5-coder-32b-instruct` | Forum threads |
| `LM_STUDIO_REASONING_MODEL` | `deepseek-r1-distill-llama-70b` | Escalation only |
| `LM_STUDIO_EMBEDDING_MODEL` | `text-embedding-nomic-embed-text-v1.5` | Embeddings (must be 768-dim) |
| `LM_STUDIO_CHAT_CONTEXT` / `LM_STUDIO_ANALYSIS_CONTEXT` | `32768` | Context length `npm run llm:up` loads the chat and analysis models with (`LM_STUDIO_AGENT_CONTEXT` is still read as a fallback) |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Ollama base URL |
| `OLLAMA_CHAT_MODEL` | `qwen2.5:72b-64k` | Ollama capture model |
| `OLLAMA_ANALYSIS_MODEL` | falls back to `OLLAMA_AGENT_MODEL`, then `OLLAMA_CHAT_MODEL` | Ollama analysis-role model |
| `OLLAMA_EMBEDDING_MODEL` | `nomic-embed-text` | Ollama embeddings |

## Chrome Extension

`apps/comperflow-extension` is an MV3 companion that adds a floating panel to every web page with a Capture page button.

### Build and install

```sh
npm run build:extension   # compiles into apps/comperflow-extension/dist
```

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select `apps/comperflow-extension/dist`.
4. Rebuild and press the extension's reload button after any change.

The toolbar icon opens a popup that turns the panel off everywhere or on the current site only (stored in `chrome.storage.local`, applied without a page reload).

The extension needs capture-api running (`npm run api:capture`, or `npm run dev`) and a model server. capture-api holds no database connection: it hands drafts to ingest-api, and if ingest-api is down it keeps them in the outbox (`.data/outbox`) and retries, so the capture shows decision `queued` in the Captures view. It has host permission for `http://127.0.0.1:3100/*` and `http://localhost:3100/*`; if you move capture-api, update `API_BASE` in `apps/comperflow-extension/src/config.ts` and the `host_permissions` in `manifest.json`, then rebuild.

### The panel

The panel sits bottom-right with a collapse toggle.

| Control | What it does |
| --- | --- |
| **Capture page** | Saves the page to capture-api's spool and answers "Captured". The page is classified and its listings extracted later, in the background |
| Copy payload | Copies the exact request body Capture page would send (`url`, `title`, `text`, as JSON) to the clipboard, without calling the API. Useful for reproducing a capture in a test or bug report |
| Status line | Capturing, then "Captured. ComperFlow will process it in the background." or the error. |
| Log | A pointer to the backoffice Captures view, and the frame counts for the page |

### Capture page

The extension gets no result for a capture, only receipt. What became of the page (listings, decisions, errors, retries) is in the backoffice **Captures** view at `/captures` (admin). A failed-capture count badge sits in the header of the review page and the Captures page.

The content script sends `url`, `title` and the page text (capped at 60,000 characters, all of which reaches the model). The text is built by `page-text.ts`, not `innerText`, so it keeps cues the model needs: `**bold**`, `~~struck~~`, `[x]`/`[ ]` for checkboxes, `(selected)` options, `[text](url)` links and `[image: alt]`. The raw HTML is no longer sent.

The classifier returns one of three page types:

| Page type | What is stored |
| --- | --- |
| `competition` | Exactly one `pending` listing for the page, with the page's own address as its entry URL. Only a `mailto:` link for an email entry, or a link to another site that the page text contains, replaces it, so a breadcrumb or menu link on the page's own site is never used; the off-site case catches a forum thread the model read as a competition page. Fields extracted when the page states them: title, promoter, description, prize value and description, start and end dates, labels (including Books; `other` when none fits), a suggested label name (`suggestedLabel`, only on an `other` listing), competition type (form, Gleam, Instagram, …), entry frequency, draw date, winner count, minimum age, eligibility, purchase and account requirements, entry requirements, terms link, and every quiz question, tie-breaker and answer the page states, in page order (up to 10, `entryQuestions`). Page controls such as "Entered", "Skipped" or "Next" are not captured. The prize description names the prize and every item the page lists in it, in one or two sentences (up to 600 characters); the table and tiles show its first two lines and the listing page shows it all. The description is one sentence of context that is not the prize (who runs it and why, anything notable about entering), and is empty when the page gives none, so the two fields do not repeat each other. The prize value is a number only when the page states one (never an estimate). The public app shows the prize description above the listing description, lists the page's entry requirements under the description as "How to enter", and the Prize column shows the value or a dash |
| `forum` | One `pending` listing per competition mentioned, each using its own entry link (never the thread's own address), plus a `competition_forums` row linking the thread. One entry page is one competition: several puzzles answered at one link (a newspaper's crossword, arroword and wordsearch) are one listing with one entry question per puzzle, and a line such as `£100 CROSSWORD- WORD` is that puzzle's answer. If the model still returns several items with the same link, their entry questions are merged into the first (a null question is labelled with the item's title) and a warning says so |
| `other` | Nothing. The capture counts as done, and the Captures view shows the page type and the model's reason |

**Description length.** The model writes one factual sentence of at most 240 characters. Crossword answers (below) are added by code, so a description can be up to 1,200 characters. If an answer list does not fit, it is cut after a whole answer and the capture's warnings in the Captures view say the last answers were left out.

**Competitions entered by email.** A competition entered by sending an email has no web entry page, so its entry URL is a `mailto:` link: the address plus the subject line the page requires, for example `mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049`. The subject makes each week's competition a separate listing. The model is asked to build the link; capture accepts `mailto:` on forum and competition pages and still skips a forum item whose link is neither `http(s)` nor a valid `mailto:` address. What to put in the email (answers, name, address) stays in the description, never in the link. Dedup canonicalization (TypeScript and `canonicalize_url`) lower-cases the address, keeps the subject (decoded, whitespace collapsed, re-encoded) and drops every other `mailto:` field such as `body` or `cc`. A `mailto:` link is never fetched as terms (terms links stay `http(s)`), and the public app and backoffice open it in the mail app.

**Entry links.** The stored entry URL is the address the page gives with analytics and referral parameters removed (`utm_*`, `fbclid`, `gclid`, `igshid`, `mc_cid` and the rest of the list in `libs/ingest-core/canonicalize.ts`), so the public app never hands people a campaign link. `stripTrackingParams` keeps the rest of the address — host case, `www.`, path, trailing slash, other query parameters and the fragment — because this is the link people click, not the dedup key. A link with nothing to strip is stored exactly as written and costs no check. When parameters were removed, capture-api probes the cleaned address first (the same SSRF-safe fetcher as the terms reader: redirects re-checked, 10 s, body thrown away); if it answers with an error, or sends an inner page to the site's home page, that listing keeps the address the page gave and the capture warns why. A `mailto:` link is never probed. Existing listings keep their stored links until they are captured again or edited in the backoffice; nothing rewrites them in bulk.

**Crossword answers.** Numbered `ACROSS` and `DOWN` solution lists in the page text are detected by code (`workers/src/crossword.ts`), not by the model, and appended to the listing description after a blank line, one answer per line under an `Across` and a `Down` heading (`Across\n6 POMPADOUR\n8 CHORE\n\nDown\n1 JOULE`). The public app keeps those line breaks when it shows the description, and puts a copy icon after the `Across` heading that copies the whole Across and Down block with its line breaks. For a `mailto:` listing it also puts copy icons after the email address and the subject wherever the description mentions them, The backoffice edits them in the Description box. They are never `entryQuestions`. On a page with one listing and one crossword the answers go to that listing. On a forum thread with several listings, a crossword belongs to the listing whose `mailto:` address appears in the text after the crossword and before the next one (a post gives its entry instructions after its solutions); when several listings share the address, the one whose subject also appears wins. A crossword no listing claims is left out rather than attached to the wrong competition.

**Copied examples.** Small models sometimes copy the example questions in the prompt ("Which planet is closest to the Sun?", "Is Paris the capital of France?", "Which colour is the car?") into `entryQuestions`. An item with one of those questions is dropped unless the page text contains the same question. The same applies to the other distinctive prompt examples, listed in `workers/src/prompt-examples.ts` and interpolated into the prompt from there: a listing titled with an example title is skipped, an example promoter or prize description becomes null, the example requirement (`Follow @brand`) and the example answer-only item (`Blue`) are removed, and the example `mailto:` address is not accepted as an entry link. Each is kept when the page text really contains it. Generic phrases that real pages state, such as "UK residents only", are not checked.

Every listing goes through the normal dedup funnel, and the Captures view shows its decision, one of:

- **`inserted`**: a new `pending` listing
- **`merged`** (tier 2): same promoter, end date, entry route and website as an existing listing, and a title at least 75% similar by embedding (different prizes score about 0.55 to 0.65, the same prize reworded 0.8 and up); the URL was appended as another channel. A magazine's two prizes closing the same day stay separate. A draft sent without an embedding never merges in tier 2. When unsure, the funnel keeps listings apart: a missed duplicate costs one review, a wrong merge hides a prize
- **`merged`** (tier 3): the normalised title is at least 85% similar by embedding (cosine similarity of the 768-dim title vectors) to an existing listing's; the URL was appended as another channel. Only titles are compared, so two near-identical titles merge even on different sites; the backoffice's Known URLs show the tier and similarity
- **`duplicate`**: the canonical URL hash already existed
- **`queued`**: ingest-api could not be reached; the draft is in the outbox and is delivered (with gap fill, forum link and terms reading) when ingest-api is back

**Terms and conditions.** The extension only sends the page it is on, and the T&Cs are usually on another page. After a listing is created or merged (for a queued draft, once it is delivered), capture-api reads its terms link (`termsUrl`) on the server, asks the model for the dates and details the terms state, and fills only fields that are still empty through `api_fill_competition_gaps`. This covers the end date, draw date, start date, winner count, minimum age, eligibility, purchase and account requirements, entry requirements, entry frequency, prize value and promoter. Everything is fill-only except entry requirements, where steps the listing lacks are appended (see the gap fill notes below). It is skipped when the listing was already known (tier 1). It reads each distinct terms link once per capture and at most 10 per capture. A failure is logged as a warning and never fails the capture. The job result names the fields set in `filled`, and the panel logs "Read the terms and conditions". A terms link that is a PDF cannot be read automatically; paste its text into the backoffice instead (see [POST /api/review/read-terms](#post-apireviewread-terms)).

A competition with several entry routes (for example Instagram and Facebook) is stored as one listing per route. Tier 2 and tier 3 do not merge two listings whose competition types are both known and different; same type, or either type unknown, still merges. A type of `other` counts as unknown, because it means the capture could not tell the route. Tier 1 is unchanged.

**One listing per website.** Tier 2 and tier 3 also never merge two listings whose entry links are on different websites. A publisher often runs the same prize on several of its sites (for example comps.womansownmagazine.co.uk and comps.whatsontv.co.uk), each with its own form and draw, so each is its own competition. Hosts are compared whole, ignoring a leading `www.`: `comps.example.co.uk` and `competitions.example.co.uk` are different sites. A `mailto:` link compares its address domain.

**Titles of listings that share one.** A post that lists one prize on several websites gives the model one name for every link. When listings from one page would share a title, capture-api reads each entry page's own title (`og:title`, then `twitter:title`, then `<title>`; a name the site cut short with "..." is completed from the page's first heading) and uses it instead. It reads at most 10 pages per capture; a page that cannot be read keeps the model's title, with a warning. The capture also drops a promoter the page text never names, and a trailing bracket such as "(Woman & Home)" whose words the page never states, because the model can work a brand out from a link's web address. Entry-route brackets such as "(Instagram)" are kept.

**Answer lookup.** When the capture model returns a quiz question without an answer, a second, narrow call asks the analysis model (qwen3.5-122b-a10b) which sentence on the page answers it. Competition questions are usually answered by the page's own article or prize text without being labelled as the answer. The model must quote the sentence, say in its own words what the sentence states, and judge whether that is the fact asked about; an answer is kept only when it judges yes and the answer appears on the page inside the quoted sentence. It never answers from general knowledge, and a question the page does not answer stays empty. The lookup runs for at most 3 listings per capture and takes 3 to 27 seconds a question with thinking off (about two minutes with it on). It is skipped when the analysis model is not configured, and a failure (for example the model not loaded, or a call over the 300-second limit) leaves the question unanswered and only logs a warning, so the capture still succeeds. It always uses the analysis model, whichever model does page analysis. Measured with `eval:answers` (questions not used as prompt examples): qwen3.5-122b-a10b with thinking off 17 of 17, with thinking on 16 of 17 (one timeout, no wrong answers); gemma-3-27b-it-qat 28 of 34, failing every trap question by giving a related fact (a launch year for "when did it open", the head chef for "who owns it").

When a capture matches an existing listing (any decision except created), `api_fill_competition_gaps` copies in details the listing is missing, such as quiz questions and answers. Questions are matched by normalised text (case, punctuation and a trailing `Options: …` ignored), never by position: a matching question gets its answer only when that answer is empty, an unmatched question is appended while the listing has fewer than 10, and existing questions are never overwritten, reordered or deleted. Anything else already set, including backoffice edits, is kept. A question deleted in the backoffice returns on the next capture of the page. Entry requirements are the one list that is topped up rather than only filled: when a capture has steps the listing lacks, they are appended after the ones it has and in the page's order, compared ignoring case and surrounding spaces. A step already stored is never reworded, moved or removed, which is how re-capturing a page fixes a list written before the prompt asked for bonus entries. Each listing in the job result carries a `filled` array naming the fields set.
Captured listings land in the backoffice review queue; nothing is published automatically.

**Backoffice editor.** Under the labels, an `other` listing with a suggestion shows "Suggested label: Beauty" and a Dismiss button; Save then clears it. Unchecking `other` also clears it. A "Suggested labels" panel under the dashboard counts the suggestions (for example Beauty (6)) so you can see which label is worth adding; it is read-only and hides when empty. Every captured field is editable and saves round-trip. Entry requirements sit under the Description as **How to enter (one action per line)**, so the steps a capture found are visible without opening anything. Rarely used fields (start date, draw date, winner count, minimum age, eligibility, purchase and account requirements) sit in a collapsed **More details (N)** section, where N counts the filled ones. Invalid numbers and dates block Save; approving needs only a title and an entry URL. The closing date stays in the main fields and is wanted, but a listing can be published without one; the public app shows it as "No closing date". The terms link opens in a new tab and has a **Read T&Cs** button beside it. It asks the API to read the link, or pasted text from the **Paste T&Cs text** box, and lists suggestions that differ from the current values. Each has Accept, plus Accept all. Accepting only changes the draft; nothing is saved until Save. **Known URLs** lists every URL the listing is known by, each tagged `Original`, `Merged · same promoter and closing date` or `Merged · similar title (91%)`. The queue shows "N known URLs" and the dashboard stat is "Merged URLs". "Captured from" is unchanged.

T&Cs reading uses the chat model (`LM_STUDIO_CHAT_MODEL`), not `CAPTURE_MODEL`, and the existing admin and rate limit settings; it has no environment variables of its own.

A forum item with no entry link is skipped rather than given a synthetic URL, as is one whose only link is the thread itself: the thread is where the competition was discussed, not where people enter. Both appear as `skipped` in the result.

**When a page is too big.** Capture never fails silently. If the page text was longer than one capture reads, or the page lists more competitions than one capture keeps, the capture's `warnings` in the Captures view say what was left out and why. If the model's reply is cut off (a page with many listings, such as an email digest of a hundred competitions), the capture fails with that explanation and nothing is saved. Capture such pages in parts, or the page of each competition.

### Troubleshooting

| Symptom | Cause |
| --- | --- |
| No panel on a page | Chrome blocks content scripts on `chrome://`, the Web Store and PDF viewers; reload the page after installing |
| "Could not reach ComperFlow" | capture-api not running (`npm run api:capture` or `npm run dev`), not on the port in `config.ts`, or the extension was not reloaded in `chrome://extensions` after a rebuild |
| `503 llm_unavailable` | capture-api started without a provider; check `LLM_PROVIDER`. Only read-terms needs a model on the request; a capture is saved either way and fails later in the Captures view |
| "produced a N-dimension embedding" | The embedding model is not 768-dim; load nomic-embed-text or migrate the column |
| "returned only reasoning" | A reasoning model is configured for a role that needs a fast answer; increase `maxTokens`, switch thinking off (Qwen 3.5) or switch model |
| "Could not reach LM Studio … fetch failed" after about 300 s | The call ran past Node's 300-second fetch limit, usually because the model is thinking first. Switch thinking off for that model (see [Choosing the capture model](#choosing-the-capture-model)) |

### Implementation notes

- All network calls happen in the service worker. A content script inherits the page's origin, so a direct `fetch` to capture-api would be blocked by CORS; the worker has host permission and is exempt.
- `content.ts` is compiled as a classic script (no `import`/`export`) because Chrome does not load content scripts as modules. `background.ts` is an ES module.
- The panel lives in a shadow root, so page styles cannot leak in either direction.

## Directory Filters

The public directory has two rows of filter chips, **Prize type** and **Entry route**. Each chip has three states, cycled by clicking:

| State | Look | Effect |
| --- | --- | --- |
| No effect | Neutral outline | The chip does not filter |
| Include | Green, pressed in, ✓ | Show only listings with this value. Several included chips in a row mean any of them |
| Exclude | Red, pressed in, struck through | Hide listings with this value, whatever else is selected |

Right-click a chip to exclude it in one step. The two rows combine, so including Cash and excluding Gleam shows cash prizes not entered through Gleam. A line under the chips says what is active ("Showing Cash or Tech, via Gleam · Hiding Instagram") with a **Clear** link; with no chips set it shows a one-time tip.

Filtering happens in the database. The app posts every chip, the search term and the tracking tab to `/api/competitions/list` and prints the page the API returns; `total`, `counts`, `labelFacets` and `routeFacets` come back with it, so a chip count does not move while the other row is cycled.

Tracking changes follow the server, not the screen. Clicking the control (or pressing E, I or U) sends `POST /api/tracking` and changes nothing yet; the listing's control is disabled until the reply arrives, so a double click sends once. The reply is the listing as stored, and it replaces that one row. The app then posts the current filters to `POST /api/competitions/summary` and updates the total, the tab counts and the chip counts from the answer. The list is not fetched again. On a filtered tracking tab (Entered, say) a row that no longer matches is removed. If the save fails nothing changes and the error banner says so. If the save worked but the summary call fails, the confirmed row stays, the old totals stay, and the banner says the change was saved but the totals could not be refreshed; Refresh brings them up to date.

Known limitation: removing a row from a filtered tab moves every later row up by one, so the page the app holds is one row short of the server's until the next refresh. Paging is not corrected for this.

## Keyboard Shortcuts

Shortcuts never fire while focus is in a text field, and never with Alt held.

**Public app, table view.** J and K work from anywhere on the page. The other keys need focus inside the table, so arrow keys still scroll the page elsewhere.

| Key | Action |
| --- | --- |
| `J` / `↓` | Focus the next row |
| `K` / `↑` | Focus the previous row |
| `O`, or `Enter` on a focused row | Open the entry page in a new tab (`noopener,noreferrer`) |
| `E` / `I` / `U` | Set the focused row to Entered / Ignored / Unmarked |

**Backoffice, pending listing selected.** After either action, the next listing in the queue opens (the one above when it was the last).

| Key | Action |
| --- | --- |
| `Ctrl`/`⌘` + `Enter` | Approve & publish |
| `Ctrl`/`⌘` + `Backspace`, or `Delete` | Reject (reversible with Reopen) |

Permanent delete has no shortcut. Use the Delete button in the editor, available for a listing in any status; it asks for confirmation first.

## HTTP API
Three services: **capture-api** `http://127.0.0.1:3100` (capture receipts, read-terms, no database), **ingest-api** `http://127.0.0.1:3200` (the only writer) and **read-api** `http://127.0.0.1:3300` (queries). In dev the Angular proxy (`apps/proxy.conf.cjs`) sends each `/api/...` path to its owner, so the apps use relative URLs. Every route is JSON in, JSON out, and each data route maps to a single `api_*` PostgreSQL function called through the `workers/src/db.ts` bridge, with a per-service allowlist. The API layer holds no SQL.

### Conventions

- Request bodies must be JSON objects. Malformed JSON is `400 invalid_json`.
- Errors always have the shape `{ "error": { "code": "…", "message": "…" } }`.
- Error codes: `invalid_request`, `invalid_json`, `invalid_body`, `payload_too_large`, `unauthorized`, `forbidden`, `not_found`, `method_not_allowed`, `conflict`, `rate_limited`, `llm_unavailable`, `auth_unavailable`, `service_key_unconfigured`, `read_api_unavailable`, `terms_url_blocked`, `terms_unsupported`, `terms_fetch_failed`, `internal_error`. A known path called with the wrong method is `405`; an unknown path is `404` (both come from each service's route table).
- Authentication: send `Authorization: Bearer <access token>` (the Supabase session token the apps attach to every `/api/` call). read-api and ingest-api check the signature against the GoTrue JWKS, the issuer, the `authenticated` audience and expiry. `401 unauthorized` (with `www-authenticate: Bearer`) means a missing or invalid token, `403 forbidden` means a signed-in user who is not an admin, and `503 auth_unavailable` means sign-in is not configured or GoTrue could not be reached.
- The user id always comes from the token. Request bodies and queries no longer carry `userId`; a supplied one is ignored.
- An admin is a user whose email is verified, matches the address in the database and is listed in `ADMIN_EMAILS`.
- Postgres validation errors (`22023`, `22P02`, `23514`) surface as `400`; unique violations (`23505`) as `409`.
- CORS is reflected only for `http://localhost:4200`, `http://127.0.0.1:4200`, `http://localhost:4300` and `http://127.0.0.1:4300`, plus `chrome-extension://` origins on capture-api only, and allows the `content-type` and `authorization` headers.
- Responses are `cache-control: no-store`.

### Route access

| Access | Routes |
| --- | --- |
| Open | `GET /api/health` (all three), read-api: `GET /api/config`, `GET /api/labels`, `GET /api/competition-types`, `GET /api/forums`; capture-api: `POST /api/extension/capture` (202 receipt), `GET /api/extension/outbox` |
| Service key (`x-service-key`) | ingest-api: `POST /api/ingest/drafts`, `POST /api/ingest/gaps`, `POST /api/ingest/captures`, `POST /api/ingest/captures/clear` |
| Optional token (anonymous allowed; a token adds your `trackingState`) | `POST /api/competitions/list`, `POST /api/competitions/summary`, `GET /api/competitions/:id` |
| Signed in | `POST /api/tracking`, `POST /api/comments`, `POST /api/reports`, `GET /api/me`, `GET /api/me/export`, `POST /api/me/delete` |
| Admin | `POST /api/review/queue`, `POST /api/review/reports`, `POST /api/review/report`, `POST /api/review/action`, `POST /api/review/delete`, `POST /api/review/read-terms`, `POST /api/review/captures`, `POST /api/review/capture-page`, `POST /api/review/competition-captures`, `POST /api/review/capture-retry`, `POST /api/review/capture-clear`, `GET /api/stats`, `GET /api/label-suggestions` |

The extension routes stay open on purpose. capture-api binds to `127.0.0.1` and the extension is loaded locally, not published to a store, so there is no browser identity to attach. If capture-api is ever exposed beyond your machine, put these routes behind a token first.

### Endpoint summary
Routes by service: read-api serves health, config, me, me/export, stats, label-suggestions, labels, competition-types, forums, competitions/list, competitions/summary, competitions/:id, review/queue, review/reports, review/captures, review/capture-page and review/competition-captures. ingest-api serves ingest/*, review/action, review/delete, review/report, tracking, comments, reports and me/delete. capture-api serves extension/*, review/read-terms, review/capture-retry, review/capture-clear and health. Capture items report `decision: queued` when ingest-api was unreachable.

| Method | Path | Database function | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | read-api: `api_dashboard_stats` | read-api: liveness plus counts, `503` when the database is down. ingest-api: `{ status: "ok" }`. capture-api: `{ status, outbox }` with the outbox counts |
| GET | `/api/stats` | `api_dashboard_stats` | Backoffice dashboard counts (admin) |
| GET | `/api/label-suggestions` | `api_label_suggestions` | Suggested label names with counts, from pending, live and archived listings (admin) |
| GET | `/api/me` | `api_auth_identity` (admin check only) | `{ id, email, isAdmin }` for the signed-in user |
| GET | `/api/me/export` | `api_export_my_data` | Download your personal data as JSON (signed in, rate limited) |
| POST | `/api/me/delete` | `api_delete_account` | Delete your own account and data (signed in, rate limited, not for admins) |
| GET | `/api/config` | none | `{ supabaseUrl, supabaseAnonKey }` the apps use to start sign-in |
| GET | `/api/labels` | `api_list_labels` | Label catalogue |
| GET | `/api/competition-types` | `api_list_competition_types` | Competition type catalogue |
| GET | `/api/forums` | `api_list_forums` | Forum catalogue |
| POST | `/api/competitions/list` | `api_list_competitions` | Public directory query |
| POST | `/api/competitions/summary` | `api_competitions_summary` | The list's `total`, `counts`, `enteredValue`, `labelFacets` and `routeFacets` for the same filters, no rows |
| GET | `/api/competitions/:id` | `api_get_competition` | One competition with channels, forums and comments |
| POST | `/api/tracking` | `api_set_tracking` | Set the tri-state tracking value; returns the listing as stored |
| POST | `/api/comments` | `api_add_comment` | Add a comment or reply |
| POST | `/api/reports` | `api_report_competition` | Report a problem with a listing (signed in, rate limited) |
| POST | `/api/review/queue` | `api_review_queue` | Backoffice queue |
| POST | `/api/review/reports` | `api_review_reports` | Backoffice report queue (admin) |
| POST | `/api/review/report` | `api_resolve_report` | Resolve, dismiss or reopen a report (admin) |
| POST | `/api/review/action` | `api_review_competition` | Approve / reject / archive / reopen, or `save` to edit without changing status |
| POST | `/api/review/delete` | `api_delete_competition` | Permanently delete a listing (`{ competitionId }`) |
| POST | `/api/review/read-terms` | `api_get_competition` (through read-api) | Read a terms page or pasted T&Cs and return suggested fields; saves nothing (admin, rate limited) |
| POST | `/api/extension/capture` | none | Save a captured page to the spool; `202 { captureId, status: "received" }` |
| POST | `/api/review/captures` | `api_review_captures` | List capture reports with a status filter and counts, without page text (admin) |
| POST | `/api/review/capture-page` | `api_get_capture_page` | The page text of one failed capture (`{ id }`, admin) |
| POST | `/api/review/competition-captures` | `api_competition_captures` | Every page a listing was captured from (`{ competitionId }`, admin), newest first: `pageUrl`, `pageTitle`, `pageType`, `status`, `capturedAt`. The page URL and title come from the browser tab, not the model. The review editor lists them under "Captured from", one row per page: a forum link with the same URL (ignoring the `#fragment`) is merged into the capture's row and gives it the forum name |
| POST | `/api/review/capture-retry` | none (calls ingest-api) | Move a failed capture back to `pending/` with attempts reset (`{ captureId }`, admin) |
| POST | `/api/review/capture-clear` | none (calls ingest-api) | Delete a failed capture's file and report row (`{ captureId }`, admin) |
| POST | `/api/ingest/captures` | `api_report_capture` | ingest-api: upsert a capture report row by id; an older `updatedAt` is ignored (service key) |
| POST | `/api/ingest/captures/clear` | `api_clear_capture` | ingest-api: delete a capture report row (service key) |
| GET | `/api/extension/outbox` | none | Outbox counts: `{ pending, dead }` |
| POST | `/api/ingest/drafts` | `api_ingest_competition` | ingest-api: store one draft as `PENDING`; on a matched listing it also fills empty fields, and with a `forum` it links the thread, all in one call (service key) |
| POST | `/api/ingest/gaps` | `api_fill_competition_gaps` | ingest-api: fill empty fields on an existing listing (service key) |

`/api/extension/capture` saves the page to the spool and answers `202` at once (below); the model work happens later in a background worker.

### POST /api/extension/capture

```json
{
  "url": "https://example.com/win-a-car",
  "title": "Win a car",
  "text": "Enter our free prize draw …"
}
```

`url`, `title` and `text` are required. Text is truncated to 60,000 characters and the title to 300. `html` is accepted and ignored. The body limit is 2 MB. The route needs no model, so it answers `202` even when no provider is configured:

```json
{ "captureId": "0b6b5c1e-1f3a-4f3e-9d0e-7a2f6c1d8e55", "status": "received" }
```

A failed write answers `500 internal_error`. A single `authorizeCapture(req)` function runs first and allows everything today; it is where a token check would go (see todo.md).

**Spool lifecycle.** Each capture is one JSON file under `SPOOL_DIR`, written to a temp file and renamed so a crash never leaves half a file. The name is `<eligible-at>.<url hash>.<captureId>.json`, so a directory listing gives the order, the retry time and the duplicate check without reading files.

| Directory | Meaning |
| --- | --- |
| `pending/` | Saved, waiting for the worker (or waiting out a retry delay) |
| `processing/` | Claimed by the worker (a rename). On startup anything left here returns to `pending/` |
| `done/` | Processed. Deleted after `SPOOL_DONE_RETENTION_DAYS` days |
| `failed/` | Gave up after `CAPTURE_MAX_ATTEMPTS` tries, or unreadable. Kept until you clear it, with the page text |

The worker runs inside capture-api and lists `pending/` every `SPOOL_POLL_MS`, running up to `LLM_CONCURRENCY` captures at once. A failure is an exception or a result with errors and no listings; the capture is retried after `CAPTURE_RETRY_DELAY_MS` times the attempts made, then moved to `failed/`. A page the classifier calls `other`, or a draft held in the outbox because ingest-api is down, counts as done.

**Duplicates.** If the same page URL (after the usual tracking-parameter cleanup) is captured again while an earlier copy is still in `pending/`, the newer capture replaces it and the older report row is removed, since the later text is fresher. Captures already processing, done or failed are never replaced: capturing again after a failure is a deliberate retry. The three dedup tiers at ingest still apply.

**Report.** capture-api reports every state change to ingest-api, which writes `capture_reports`; the backoffice Captures view reads it. The spool file is the source of truth: at startup the worker re-reports every file, so a missed report heals. Each row holds:

| Column | Meaning |
| --- | --- |
| `page_url`, `page_title` | The page the capture was taken from (a forum thread, say) |
| `entry_url` | The first extracted listing's own entry link; null when none was produced. It can differ from `page_url` |
| `page_type`, `page_reason`, `page_signals` | How the model classified the page (`competition`, `forum` or `other`), its two or three sentence reason (who published the page and where people enter, up to 1000 characters), and the signs it listed that the page is a forum (usernames, post counts, "Quote" links, a forum url). The model writes the signals and the reason before it picks the type. Null or empty until processed. A forum thread read as `competition` explains a wrong entry URL |
| `competitions` | One object per listing: `competitionId`, `title`, `url` (that listing's own entry link), `decision` |
| `status`, `attempts`, `error`, `warnings` | Where the capture is and why it failed |
| `page_text` | The page text (up to 60,000 characters), kept for failed captures only and dropped on `done`. It is returned only by `/api/review/capture-page`, never in the list |
| `captured_at`, `created_at`, `updated_at` | Timestamps |

`decision` is `inserted`, `merged`, `duplicate` or `queued` (ingest-api unreachable: `competitionId` is null and the outbox delivers it later). `warnings` lists, in plain words, anything the capture did not take in: page text cut at the 60,000-character limit, frames the extension could not read, or more competitions than one capture keeps (40; the rest are counted and left out). When the model's reply is cut off at its token limit (`CAPTURE_MAX_TOKENS`, 4,000 by default) the capture fails with a message saying so and nothing is saved. A merge adds the new URL as a channel, then the same `api_ingest_competition` call runs `api_fill_competition_gaps`, which never overwrites a value that is already set, except that entry requirements the listing lacks are appended. `tier` 1 is a canonical URL hash match (`duplicate`), 2 a promoter, end date and title-embedding match (`merged`) and 3 an embedding match (`merged`).

**Captures view.** `/captures` in the backoffice (admin) lists reports with Failed, Pending, Processing, Done and All tabs and counts. Each row shows the page title, the page URL and the competition link(s) as separate links (a failed capture with no entry URL shows the page URL only), the status, attempts, time, how the model read the page, why, and the forum signs it saw, error, warnings and listing decisions. "Show page text" loads the saved text of a failed capture on request. Retry and Clear (with a confirmation) act on failed captures only. Retry resets attempts to 0 and sends the file back to `pending/`.

### POST /api/competitions/list

```json
{
  "search": "car",
  "labels": ["cars"],
  "excludeLabels": [],
  "competitionTypes": ["gleam"],
  "excludeCompetitionTypes": [],
  "trackingState": "all",
  "sort": "ending-soon",
  "sortDirection": "asc",
  "includeEnded": false,
  "limit": 50,
  "offset": 0
}
```

`sort` is one of `ending-soon`, `newest`, `prize-value`, `title`. `sortDirection` is `asc` or `desc`; when omitted, `ending-soon` and `title` run ascending and `newest` and `prize-value` run descending. Listings with no end date or prize value come last in either direction. The public app sends a new request whenever any filter changes, rather than re-ordering in the browser, and coalesces a burst: typing waits 250 ms (sent on Enter or blur) and rapid chip or tab clicks 150 ms, while the pill's pressed state changes at once. `limit` is clamped to 1–500 and defaults to 100. `search` matches the title, description or a label name. `labels`/`competitionTypes` are OR-ed: a listing needs at least one of them, and one with no entry route is dropped once a route is included. `excludeLabels`/`excludeCompetitionTypes` always win. The single `label` and `competitionType` are still accepted for older callers, and `trackingState` accepts `neutral`, `entered`, `ignored` or `all`.

Response: `{ items, total, counts, enteredValue, labelFacets, routeFacets }`. `total` counts the listings matching every filter, `counts` has `all`/`neutral`/`entered`/`ignored` and ignores only the tracking tab, `enteredValue` is the sum of the stated prize values of the caller's Entered listings with the same scope as `counts` (listings with no stated value add nothing; 0 signed out), and `labelFacets`/`routeFacets` count prize types and entry routes across what the search matches, ignoring the chip rows.

Each item carries `entryQuestions`, the ordered list `[{ "question", "answer", "kind" }]` (empty when the listing has none); the public app shows every entry in order, labelling tie-breakers. Each item also carries `siblings`: the other live listings for the same prize entered a different way, as `{ id, title, url, competitionType, competitionTypeName }`. Siblings share the promoter and end date (the Tier 2 key), so a listing missing either has none. The public app shows them as "Also on Instagram · Facebook", using the entry page's host when the type is unknown.

### POST /api/competitions/summary
The same filters as the list (`search`, `labels`, `excludeLabels`, `competitionTypes`, `excludeCompetitionTypes`, `label`, `competitionType`, `trackingState`, `includeEnded`), with no `sort`, `limit` or `offset`; any of those sent are ignored. Anonymous callers are allowed and a token adds the user's tracking, exactly as for the list; a client-supplied `userId` is dropped.

Response: `{ total, counts, enteredValue, labelFacets, routeFacets }`, the five values the list returns, with no rows. The list and the summary share one SQL filter (`directory_rows` and `directory_aggregates`, migration 29), so for the same filters they cannot disagree.

### GET /api/competitions/:id

With a valid token the response includes that user's `trackingState`. Returns `{ competition, channels, forums, comments }`, `404` when unknown, `400` when the id is not a UUID.

### POST /api/tracking

```json
{ "competitionId": "…", "state": "entered" }
```

`state` is `neutral`, `entered` or `ignored`. `neutral` deletes the row, so the listing returns to a genuinely unselected state.

Response: the listing as stored, read back after the write for the signed-in user, in the shape of a list item (including `siblings`) with `trackingState` set to the stored state. It replaces that row in the directory; the response is the confirmation, so no second call is needed.

### POST /api/comments

```json
{ "competitionId": "…", "content": "Closing date moved", "parentId": null }
```

Returns `201` with the created comment in the same shape `GET /api/competitions/:id` sends (`id`, `competitionId`, `userId`, `userName`, `parentId`, `content`, `isPinned`, `createdAt`, `updatedAt`), so it can be appended to the thread without a refetch. `parentId` must name a comment on the same listing. Content is trimmed and limited to 2000 characters; the author always comes from the token, never the body.

### POST /api/reports

```json
{ "competitionId": "…", "reason": "dead-link", "note": "The entry page is 404" }
```

`reason` is one of `wrong-prize`, `dead-link`, `wrong-end-date`, `duplicate`, `spam`, `other`; `note` is optional and trimmed to 500 characters. Returns `201` with `{ id, competitionId, reason, note, status, createdAt }`. One open report per person, listing and reason: sending the same reason again updates the note instead of queueing a duplicate. Signed in, 10 per person per 10 minutes.

### POST /api/review/reports

```json
{ "status": "open", "limit": 50, "offset": 0 }
```

Admin. `status` is `open`, `resolved`, `dismissed` or `all`, defaulting to `open`. Returns `{ items, total }` newest first, each item carrying the listing's `competitionTitle`, `competitionUrl` and `competitionStatus`, the `reason`, `note`, `status`, `createdAt`, `resolvedAt` and the reporter's `reporterName`.

### POST /api/review/report

```json
{ "reportId": "…", "status": "resolved" }
```

Admin. `status` is `resolved`, `dismissed` or `open` (to reopen). Returns `{ id, status, resolvedAt }`. The admin who closed it is recorded in the table but not returned.

### POST /api/review/queue

```json
{ "status": "pending", "search": "", "limit": 50, "offset": 0 }
```

`status` accepts `pending`, `live`, `rejected`, `archived` or `all`; `limit` is clamped to 1–200.

### POST /api/review/action

```json
{
  "competitionId": "…",
  "action": "approve",
  "overrides": { "endDate": "2027-05-31", "labels": ["cash", "cars"] }
}
```

`action` is `approve`, `reject`, `archive`, `reopen` or `save` (apply the overrides, keep the status). `approve` works from pending or archived, `reject` from pending or live, `archive` from live or rejected, and `reopen` from any status back to pending. `overrides` may set `title`, `promoter`, `description`, `url`, `endDate`, `labels`, `competitionType`, `entryFrequency`, `prizeValue`, `prizeDescription`, `suggestedLabel`, `entryQuestions`, `startDate`, `drawDate`, `winnersCount`, `minAge`, `eligibility`, `purchaseRequired`, `accountRequired`, `entryRequirements` and `termsUrl`. `entryQuestions` is the full ordered list `[{ "question", "answer", "kind" }]` and replaces the stored list (an empty array clears it; a non-array is rejected with `22023`). `kind` is `question` or `tiebreaker`. The end date and draw date are never required to approve. A present `competitionType` or `entryFrequency` that is null or empty clears the value; an unknown value leaves it unchanged. `suggestedLabel` (null clears it) is also cleared when `labels` is set without `other` and no `suggestedLabel` is sent.

### POST /api/review/read-terms
```json
{ "competitionId": "…", "termsUrl": "https://example.com/terms", "text": "pasted T&Cs …" }
```
Admin only. `competitionId` is required. Send `text` (pasted T&Cs) or a URL: `termsUrl` from the body (the editor's current value), else the listing's stored terms link. Pasted text wins when both are sent. It is capped at 100,000 characters, used once, never stored and never logged. The route reads the listing only for its title and promoter, asks the model what the terms state, and returns suggestions. It saves nothing; the editor applies accepted values through the normal `save` action.
```json
{
  "source": "url",
  "findings": {
    "endDate": "2026-12-31", "drawDate": "2027-01-05", "startDate": null,
    "winnersCount": 1, "minAge": 18, "eligibility": "UK residents",
    "purchaseRequired": false, "accountRequired": null, "entryRequirements": [],
    "entryFrequency": "one-off", "prizeValue": null, "promoter": null
  }
}
```
Every finding is nullable (`entryRequirements` is `[]` when none), and findings are returned even for fields that already have a value. Errors:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `terms_url_blocked` | The link is not a public http or https page (see limits below) |
| 400 | `invalid_request` | No `text` and no terms URL |
| 404 | `not_found` | Unknown listing |
| 422 | `terms_unsupported` | The page is not `text/html` or `text/plain`, for example a PDF. Paste the text instead |
| 429 | `rate_limited` | More than 10 reads in 10 minutes per user (`retry-after` header) |
| 502 | `terms_fetch_failed` | The page could not be fetched (timeout, size, redirects, network) |
| 503 | `llm_unavailable` | No model is configured |

Fetch limits (SSRF protection; a `mailto:` link is not a web page and is refused): http and https only, ports 80 and 443 only, no `user:pass@`. The host is resolved and every address must be public: loopback, private, link-local (including the 169.254.169.254 metadata address), carrier-grade NAT, multicast and reserved ranges are refused, as are IPv6 equivalents and IPv4-mapped IPv6. Every redirect hop (at most 5) is checked again, and the connection is pinned to the checked address so DNS cannot change between check and connect. The body is capped at 2 MB and the whole fetch at 15 seconds. No PDF parsing is done and no dependency was added.

### GET /api/me and GET /api/config

`GET /api/me` needs a token and returns `{ "id": "…", "email": "…", "isAdmin": false }`. `GET /api/config` is open and returns `{ "supabaseUrl": "…", "supabaseAnonKey": "…" }`, or `503 auth_unavailable` when `SUPABASE_ANON_KEY` is not set. The anon key is public by design.

### GET /api/me/export
Needs a token. Returns the caller's data as JSON with `content-disposition: attachment; filename="comperflow-data-YYYY-MM-DD.json"`:
```json
{ "exportedAt": "…", "profile": { "id": "…", "email": "…", "displayName": "…", "createdAt": "…" },
  "signIn": { "emailConfirmedAt": "…", "lastSignInAt": "…", "methods": [{ "provider": "google", "providerId": "…", "createdAt": "…", "lastSignInAt": "…" }] },
  "tracking": [{ "competitionId": "…", "competitionTitle": "…", "state": "entered", "updatedAt": "…" }],
  "comments": [{ "id": "…", "competitionId": "…", "competitionTitle": "…", "parentId": null, "content": "…", "isPinned": false, "createdAt": "…", "updatedAt": "…" }] }
```
The password hash is never exported, and replies other people wrote under your comments are not included. Errors: `401 unauthorized`, `404 not_found` when the account no longer exists, `429 rate_limited`. Any `userId` in the query is ignored; the id comes from the token.
### POST /api/me/delete
Needs a token. Body: `{ "confirmEmail": "you@example.com" }`, which must match the account's email (case-insensitive). Response: `{ "deleted": true, "commentsDeleted": 2, "repliesDeleted": 1, "trackingDeleted": 5 }`. A second call, once the account is gone, returns `deleted: false`.
- Removes the `auth.users` row inside one database transaction. The profile, tracking, comments and GoTrue's identities, sessions and refresh tokens cascade from it. No service-role key is used.
- **Replies cascade.** Replies other people wrote beneath your comments, at any depth, are deleted with them. Their own top-level comments stay.
- **Admins cannot delete themselves.** A verified address in `ADMIN_EMAILS` gets `409 conflict`. Remove the address, restart read-api and ingest-api, then delete. This stops the only admin locking everyone out by accident. Admins can still export.
- **Rate limit.** Export and delete each allow 5 requests per 10 minutes per user (in memory, per service process: export on read-api, delete on ingest-api), then `429 rate_limited` with a `retry-after` header. A rejected request still counts.
- Other errors: `400 invalid_request` (missing or wrong `confirmEmail`), `401 unauthorized`.
- The browser's access token stays valid until it expires (up to an hour) but finds no user. The app drops it immediately.
### Example session

```sh
curl -s http://127.0.0.1:3300/api/health
curl -s -X POST http://127.0.0.1:3300/api/competitions/list -H 'content-type: application/json' -d '{}'

curl -s -X POST http://127.0.0.1:3100/api/extension/capture \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com/win","title":"Win a car","text":"Enter our free prize draw for a car. Closes 31 May 2027."}'
```

## Database Management & SQL Execution

The database layer runs PostgreSQL 17 with `pgvector` through the local Supabase stack (Docker).

### SQL File Execution Order & Dependencies
Files live in `supabase/` and run in this order (`supabase db reset` and `npm run db:apply` both follow it):
1. **`supabase/migrations/20250101000000_schema.sql`**
   * **Purpose:** Sets up core extensions (`vector`, `pg_trgm`, `pgcrypto`), creates the enum types (`competition_status`, `tracking_state`), and the tables `users`, `labels`, `competition_types`, `forums`, `competitions`, `competition_labels`, `competition_forums`, `competition_channels`, `competition_comments` and `competition_tracking`, with their indexes, constraints, triggers and the `v_live_competitions` view.
2. **`supabase/migrations/20250101000100_functions.sql`**
   * **Purpose:** Installs the JSON API and its primitives: `canonicalize_url`, `url_sha256`, `tracking_query_params`, `competition_title_key`, `competition_json`, `append_channel`, and twelve `api_*` functions (`api_ingest_competition`, `api_attach_forum_source`, `api_list_competitions`, `api_get_competition`, `api_set_tracking`, `api_add_comment`, `api_review_queue`, `api_review_competition`, `api_dashboard_stats`, `api_list_labels`, `api_list_competition_types`, `api_list_forums`). Relies on the tables and types from the schema. Later migrations add `api_delete_competition` and `api_fill_competition_gaps`, making fourteen.
3. **`supabase/migrations/20250101000200_promoter_tier2.sql`**
   * **Purpose:** Adds `competitions.promoter` / `promoter_norm`, the Tier 2 dedup rule (same promoter and end date) and renumbers the semantic match to Tier 3. Redefines `competition_json`, `api_ingest_competition` and `api_review_competition`.
4. **`supabase/migrations/20250101000300_listing_details.sql`**
   * **Purpose:** Adds `start_date`, `winners_count`, `min_age`, `eligibility`, `purchase_required`, `account_required`, `entry_requirements` and `terms_url`, plus seven extra competition types. Redefines the same three functions again.
5. **`supabase/migrations/20250101000400_published_management.sql`**
   * **Purpose:** Adds the `save` action to `api_review_competition` (edit without changing status) and `api_delete_competition` (permanent delete; labels, channels, forum links, comments and tracking go with it).
6. **`supabase/migrations/20250101000500_fill_gaps.sql`**
   * **Purpose:** Adds `api_fill_competition_gaps`, which fills only empty fields on an existing listing when a capture merges into it. The status is never touched.
7. **`supabase/migrations/20250101000600_fill_gaps_answer_only.sql`**
   * **Purpose:** Redefines `api_fill_competition_gaps` so a draft with an answer but no question can fill the answer of a listing that has no question yet.
8. **`supabase/migrations/20250101000700_route_listings.sql`**
   * **Purpose:** Redefines `api_ingest_competition` so tier 2 and tier 3 no longer merge listings whose entry types are both known and different.
9. **`supabase/migrations/20250101000800_sort_direction.sql`**
   * **Purpose:** Redefines `api_list_competitions` with an optional `sortDirection` (`asc` or `desc`).
10. **`supabase/migrations/20250101000900_sibling_routes.sql`**
   * **Purpose:** Adds `competition_siblings` and redefines `api_list_competitions` so each item carries `siblings`: the other live listings with the same promoter and end date.
11. **`supabase/migrations/20250101001000_auth_profiles.sql`**
   * **Purpose:** Ties `users` to `auth.users` (foreign key, trigger-created profile on sign-up, email sync), enables row-level security on `users`, `competition_tracking` and `competition_comments`, adds `api_auth_identity`, and revokes `EXECUTE` on every `api_*` function from `anon` and `authenticated` so only the API's database role can call them.
12. **`supabase/migrations/20250101001100_account_data.sql`**
   * **Purpose:** Adds `api_export_my_data` (the caller's profile, sign-in methods, tracking and comments as JSON, never the password hash) and `api_delete_account` (checks the typed email, counts, then deletes the `auth.users` row so everything cascades). Both are revoked from `anon`, `authenticated` and `PUBLIC`.
13. **`supabase/migrations/20250101001200_competition_questions.sql`**
   * **Purpose:** Adds the `competition_questions` table (ordered rows per listing: `position`, `kind` of `question` or `tiebreaker`, `question`, `answer`; at most 10 per listing and 2000 characters per text; row-level security on, no policies, no access for `anon` or `authenticated`) and its helpers. Redefines `competition_json` (now returns `entryQuestions`), `api_ingest_competition`, `api_review_competition` and `api_fill_competition_gaps`, then drops `competitions.entry_question` and `entry_answer`. There is no data copy; reset development data with `supabase db reset`. The file is idempotent.
14. **`supabase/migrations/20250101001300_draw_date.sql`**
   * **Purpose:** Adds `competitions.draw_date` and redefines `competition_json`, `api_ingest_competition`, `api_review_competition` and `api_fill_competition_gaps` for it. Review overrides can now clear `competitionType` and `entryFrequency`, and gap filling also fills `drawDate` and `entryFrequency`. Idempotent.
15. **`supabase/migrations/20250101001400_channel_merge_reason.sql`**
   * **Purpose:** Adds `merge_tier` (2 or 3, NULL for the original URL) and `merge_similarity` to `competition_channels`. `append_channel` changes signature to `(uuid, text, text, smallint DEFAULT NULL, numeric DEFAULT NULL)`: the three-argument version is dropped first so no overload is left behind. `api_ingest_competition` records the tier and similarity, and `api_get_competition` returns `mergeTier` and `mergeSimilarity` per channel. Idempotent.
16. **`supabase/migrations/20250101001500_holiday_labels.sql`**
   * **Purpose:** Adds the `uk-holidays` and `foreign-holidays` labels to databases seeded before they existed.
17. **`supabase/migrations/20250101001600_optional_end_date.sql`**
   * **Purpose:** Redefines `api_review_competition` without the two end-date checks, so a listing can be approved and a live listing saved with no closing date.
18. **`supabase/migrations/20250101001700_books_label.sql`**
   * **Purpose:** Adds the `books` label (display order 14) to databases seeded before it existed.
19. **`supabase/migrations/20250101001800_suggested_label.sql`**
   * **Purpose:** Adds `competitions.suggested_label` (1 to 60 characters) and redefines `competition_json`, `api_fill_competition_gaps` and `api_review_competition` for it. Defines `ingest_competition_core`, the dedup funnel and insert that `api_ingest_competition` (file 22) wraps, and `same_entry_route`, which keeps different entry routes apart in tiers 2 and 3 while treating an unknown type or `other` as matching any route. A suggestion is kept only on a listing labelled `other`. Adds `api_label_suggestions`, which counts suggested names (case-insensitive) over pending, live and archived listings. 
20. **`supabase/migrations/20250101001900_more_labels.sql`**
   * **Purpose:** Adds the `health-beauty`, `fashion` (Fashion & Jewellery), `pets`, `sports-outdoors` and `hobbies-crafts` labels (display order 15 to 19), and renames `cars` to Cars & Transport and `books` to Books & Entertainment (slugs unchanged). The set was chosen by comparing two UK comping directories.
21. **`supabase/migrations/20250101002000_mailto_entry_urls.sql`**
   * **Purpose:** Adds `canonicalize_mailto` and redefines `canonicalize_url` so `mailto:` entry links canonicalize (address lower-cased, subject kept and re-encoded, other fields dropped). Web links are unchanged. The TypeScript canonicalizer in `libs/ingest-core` mirrors it, and shared fixtures keep the two in step.
22. **`supabase/migrations/20250101002100_ingest_forum_and_gaps.sql`**
   * **Purpose:** Adds a new `api_ingest_competition` that calls the internal `ingest_competition_core` (the dedup funnel and insert, defined in migration 18), then (when the decision is not `inserted`) `api_fill_competition_gaps`, then (when the payload has `forum`) `api_attach_forum_source`. One call is one transaction, so the forum link and gap fill cannot be lost on their own. The result is the core result plus `filled`. Safe to re-run.
23. **`supabase/migrations/20250101002200_merge_entry_requirements.sql`**
   * **Purpose:** Redefines `api_fill_competition_gaps` so entry requirements are topped up rather than only filled when empty: steps the listing does not have are appended after the ones it has, in the capture's order, and an existing step is never reworded, moved or removed. An empty list is still filled whole, and every other field stays fill-only. It is what lets a re-capture add a bonus entry the earlier prompt missed. Safe to re-run.
24. **`supabase/migrations/20250101002300_comments_and_reports.sql`**
   * **Purpose:** Adds `competition_reports` (one row per person, listing and reason, so a double submit updates the note instead of queueing twice; reasons `wrong-prize`, `dead-link`, `wrong-end-date`, `duplicate`, `spam` or `other`, status `open`, `resolved` or `dismissed`) and redefines `api_add_comment` to return the same shape `api_get_competition` sends and to cap the content at 2000 characters.
25. **`supabase/migrations/20250101002400_server_filters.sql`**
   * **Purpose:** Redefines `api_list_competitions` so the directory filters in SQL: `labels[]` and `competitionTypes[]` include (OR-ed), `excludeLabels[]` and `excludeCompetitionTypes[]` exclude, the single `label`/`competitionType` still work, and the response gains `routeFacets[]` next to `labelFacets[]`. Safe to re-run.
26. **`supabase/migrations/20250101002500_capture_reports.sql`**
   * **Purpose:** Adds `capture_reports` (one row per spooled capture) and `api_report_capture`, `api_clear_capture`, `api_review_captures` and `api_get_capture_page`.
27. **`supabase/migrations/20250101002600_capture_page_type.sql`**
   * **Purpose:** Adds `page_type` and `page_reason` to `capture_reports` and redefines `api_report_capture` and `api_review_captures` to write and return them. Safe to re-run.
28. **`supabase/migrations/20250101002700_capture_page_signals.sql`**
   * **Purpose:** Adds `page_signals` (jsonb array) to `capture_reports`, lets `page_reason` hold 1000 characters, and redefines `api_report_capture` and `api_review_captures` for both. Safe to re-run.
29. **`supabase/migrations/20250101002800_competition_capture_pages.sql`**
   * **Purpose:** Adds `api_competition_captures`, which lists the capture pages (from `capture_reports`) that produced a listing, and a GIN index on `capture_reports.competitions` for it. Admin-only through read-api. Safe to re-run.
30. **`supabase/migrations/20250101002900_tracking_server_truth.sql`**
   * **Purpose:** Moves the directory's filtering and counting into `directory_rows` and `directory_aggregates`, which `api_list_competitions` (output unchanged) and the new `api_competitions_summary` both call. Redefines `api_set_tracking` to return the listing as stored (`competition_json` for the user plus `siblings`) instead of echoing its input. Revokes execute on the new functions from `anon` and `authenticated`. Safe to re-run.
31. **`supabase/migrations/20250101003000_entered_value.sql`**
   * **Purpose:** Redefines `directory_aggregates` so `api_list_competitions` and `api_competitions_summary` also return `enteredValue`, the sum of the stated prize values of the caller's Entered listings. Safe to re-run.
32. **`supabase/migrations/20250101003100_entry_sites.sql`**
   * **Purpose:** Adds `entry_site` and `same_entry_site`, and redefines `ingest_competition_core` so tiers 2 and 3 never merge two listings whose entry links are on different websites. Safe to re-run.
33. **`supabase/seed.sql`**
   * **Purpose:** Reference data only: the label, competition-type and forum catalogues. It has no demo user and no competitions. The sample listings and the fixture user the database tests use live in `database/tests/sample-data.sql`, which only `npm run db:apply` loads into the test database. `database/tools/auth-stub.sql` gives that test database a minimal `auth` schema and roles.

Later migrations redefine functions with `CREATE OR REPLACE`, so the newest file holds the current version. There are twenty-seven `api_*` functions. Current definitions: file 2 (`api_attach_forum_source`, `api_review_queue`, `api_dashboard_stats`, `api_list_labels`, `api_list_competition_types`, `api_list_forums`), file 5 (`api_delete_competition`), file 11 (`api_auth_identity`), file 12 (`api_export_my_data`, `api_delete_account`), file 19 (`api_review_competition`, `api_label_suggestions`, plus `competition_json` and `same_entry_route`), file 21 (`canonicalize_url`), file 22 (`api_ingest_competition`), file 23 (`api_fill_competition_gaps`), file 24 (`api_get_competition`, `api_add_comment`, `api_report_competition`, `api_review_reports`, `api_resolve_report`), file 26 (`api_clear_capture`, `api_get_capture_page`), file 28 (`api_report_capture`, `api_review_captures`), file 29 (`api_competition_captures`), file 30 (`api_list_competitions`, `api_competitions_summary`, `api_set_tracking`, plus the helper `directory_rows`) file 31 (the helper `directory_aggregates`) and file 32 (`ingest_competition_core`, plus `entry_site` and `same_entry_site`). The services call twenty-six of them through the `db.ts` allowlists; `api_attach_forum_source` is only called inside `api_ingest_competition`.

`api_attach_forum_source` (called inside `api_ingest_competition` when the draft payload has a `forum`) upserts a forum by slug and links a listing to the thread it was captured from, adding a `competition_forums` row without any manual seeding.

### How to Run the SQL Files
The SQL lives in `supabase/migrations/` and `supabase/seed.sql`. Postgres runs in the Supabase container as `supabase_db_comperflow` on port 54322.
#### 1. Rebuild the dev database
Drops the dev database and re-applies every migration, then the seed:
```sh
npm run db:reset
```
#### 2. Apply to the test database
Applies the same files to the isolated `comperflow_test` database, creating it if needed:
```sh
npm run db:apply
```
#### 3. Add a schema change
While the project is in development and its databases can be reset, an existing migration may be edited and `npm run db:reset` re-run (the dev data is lost). Once a database exists that cannot be reset, create a new migration instead:
```sh
supabase migration new <name>
npm run db:reset
```
#### 4. Direct psql
```sh
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres
```
### Local Supabase and Google sign-in
`supabase/config.toml` enables the Google provider using `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from `.env`. The auth `site_url` is `http://localhost:4200`, and `localhost:4200` and `localhost:4300` (plus `/auth/callback`) are allowed redirects.

In Google Cloud Console, create an OAuth client of type Web application and add:

| Field | Value |
| --- | --- |
| Authorized JavaScript origins | `http://localhost:4200`, `http://localhost:4300` |
| Authorized redirect URI | `http://127.0.0.1:54321/auth/v1/callback` |

Restart the stack (`npm run db:down && npm run db:up`) after changing `.env` or `supabase/config.toml`; the config is read only on start. Studio is at http://127.0.0.1:54323.

Both apps sign in with email and password or Google. Passwords are hashed by Supabase Auth (bcrypt); the app never stores or sees them.

- **Email confirmation is required.** After sign-up the app shows "check your email". Open the message in the local inbox at http://127.0.0.1:54324 and follow the link. The confirmation, resend and reset emails all land there. `config.toml` sets `enable_confirmations = true`, a minimum password length of 8 and `email_sent = 10` per hour so testing is not rate limited. A stack started before that change still has confirmations off until it is restarted.
- **Forgot password.** The login page sends a reset link to the same inbox. The link opens `/auth/callback` and then the reset-password page.
- **Profiles.** A database trigger creates the `users` row when an `auth.users` row appears and keeps the email in step. Deleting the auth user deletes the profile, its tracking and its comments.
- **Admin access.** The backoffice is open only to users whose address is in `ADMIN_EMAILS` and whose email is verified. `googlemail.com` and `gmail.com` addresses are treated as one mailbox. To add an admin, add the address to `ADMIN_EMAILS` in `.env` and restart read-api and ingest-api. Anyone else who signs in to the backoffice sees a "forbidden" page.
- **Adding Facebook.** Add `{ id: 'facebook', label: 'Continue with Facebook' }` to `AUTH_PROVIDERS` in `libs/auth/auth-client.ts`, add an `[auth.external.facebook]` block to `supabase/config.toml` with its client id and secret read from `.env`, and restart the stack. Facebook can omit the email address; the profile trigger then falls back to `<id>@no-email.invalid`.

PostgREST caveat: `supabase start` also exposes the database over REST on :54321 with the anon key. Row-level security protects `users`, tracking and comments, and the `api_*` functions are not callable by `anon` or `authenticated`. Other public tables (competitions, labels and so on) are not covered by row-level security and remain writable with the anon key. That is acceptable while the stack runs only on your machine; enable row-level security on them before exposing it.

A real Google OAuth round trip needs your Google credentials and a browser, so it is not covered by the automated checks.

### Verify yourself
These checks were not run by the automated work and need your machine:
1. **Restart the Supabase stack** so `supabase/config.toml` (confirmations, password length, Google) takes effect.
2. **Set `ADMIN_EMAILS` in the real `.env`.** Only `.env.example` was edited. Without it nobody is admin and the backoffice is unreachable. Restart read-api and ingest-api afterwards.
3. **Google sign-in round trip** with your own OAuth credentials, in both apps.
4. **Email links.** Sign up and reset a password, then follow the links in the inbox at http://127.0.0.1:54324.
5. **Token issuer and signing key.** The API accepts only tokens whose issuer is `${SUPABASE_URL}/auth/v1` and that are signed with an asymmetric key published at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`. Only a locally injected key set was tested, never a live GoTrue token. If the local stack signs with the legacy HS256 secret, or `SUPABASE_URL` differs from the issuer GoTrue stamps, every API call returns 401 after a successful sign-in. Check `SUPABASE_URL` first, then that the JWKS URL returns a key.
6. **Browser journeys.** The `npm run e2e:*` scripts were not run. The journeys were run through `npx glassbox` against servers on ports 4201 and 4301. Run `npm run e2e` with both apps serving on 4200 and 4300.
7. **Account export.** Sign in with email and with Google, open Account, download the file and check it matches your data and has no password hash.
8. **Account deletion.** Create a second user with a reply under your comment, delete the first account, and check the reply is gone, the second user's own data remains, and the first user is signed out and cannot sign in again.
9. **Admin rule.** As an `ADMIN_EMAILS` user check deletion is blocked with the message. Remove the address, restart read-api and ingest-api, and check deletion works.
10. **Hosted Supabase.** Confirm the `DATABASE_URL` role may delete from `auth.users`. It can on local Supabase.
11. **Signed-in browser journey.** The e2e journey only covers an anonymous visit to `/account`. The signed-in flow is manual.

Known behaviour: on `/api/competitions/list`, `/api/competitions/summary` and `/api/competitions/:id`, authentication is optional. If the auth service is unavailable read-api returns the anonymous view without `trackingState` and does not report an error, so a signed-in user may briefly see no tracking states during an outage.
## Privacy and data
What the app stores about a signed-in user:
- email address, and for email sign-ups a hashed password (Supabase `auth.users`);
- for Google sign-ins, the Google account id (Supabase `auth.identities`);
- display name, tracking choices and comments;
- sign-in timestamps and session tokens kept by Supabase Auth.

The data is not sold and is not used for anything other than running the app (sign-in, tracking, comments, and the emails Supabase sends for confirmation and password reset).

- **Export.** Signed-in users open Account and choose "Download my data" (`GET /api/me/export`).
- **Deletion.** Account, then type your email and choose "Delete my account" (`POST /api/me/delete`). Your login, profile, tracking and comments are removed, and so are other people's replies beneath your comments. An address in `ADMIN_EMAILS` must be removed from the list first. The browser's old token works until it expires but finds no user.
- **To confirm for the hosted project:** backup retention (deleted rows can remain in Supabase backups until they expire), logs kept by the host, and the email provider's records.

The public app serves the policy at `/privacy` (`pages/privacy-page.ts`), linked from the directory and listing footers, the sign-up form and the Account page. It sets no cookies and has no analytics, so it shows no consent banner; the only browser storage is the sign-in session, `cf-theme`, `comperflow:view-mode`, `cf-chip-hint-dismissed` and a session-storage return URL. The export includes reader reports as well as comments (migration `20250101003200_export_reports.sql`).

**Before going public**, set the controller name (your own name, since you run the site as an individual), privacy contact mailbox and policy date in `apps/comperflow-public/src/app/models/legal.ts`, register with the ICO and pay the data protection fee unless you are exempt (running a public website that stores user accounts is not covered by the personal-use exemption; check the ICO's self-assessment), and have the policy checked against the real providers (Supabase region and backups, web host logs, email provider). Update `privacy-page.ts` and `lastUpdated` whenever the app starts collecting something new.

## npm Scripts

| Script | What it does |
| --- | --- |
| `npm start` / `start:public` | Serve the public app on :4200 |
| `npm run start:backoffice` | Serve the backoffice on :4300 |
| `npm run dev` | Start read-api, ingest-api, capture-api, the public app and the backoffice together, after warning about a missing Supabase or LM Studio. Generates an `INGEST_SERVICE_KEY` for the run when `.env` has none |
| `npm run start:all` | Stop anything on the API and app ports, start Supabase if it is down, apply new migrations without resetting, load the LM Studio models, then run `npm run dev`. Keeps all data and the capture spool |
| `npm run restart` | Stop the three services and both apps, reset the dev database (deletes dev data), empty the capture spool, re-apply the test database, load the models, rebuild the extension, then run `npm run dev` |
| `npm run build` | Build both Angular apps |
| `npm run build:extension` | Build the Chrome extension into `apps/comperflow-extension/dist` |
| `npm test` (`test:public` / `test:backoffice` for one app) | Angular unit tests for both apps. Specs for `libs/auth`, `libs/theme` and `libs/store-features` live in `apps/comperflow-public/src/specs` because libs have no test target and lib spec globs were not picked up |
| `npm run test:core` | `node --test` specs for `libs/ingest-core`, `workers` and the extension page text (`apps/comperflow-extension/specs`) |
| `npm run eval:capture --workspace comperflow-workers -- [model] [runs] [filter]` | Compare capture models on seven saved pages (six MSE threads, one promoter page): checks the page type, the entry URL, the number of listings, the puzzle answers where a page has them, no answers where a page has no quiz (a poster's remark about the form is not an answer), and that the prize description keeps every item. Stores nothing. The model defaults to `CAPTURE_MODEL`, then `LM_STUDIO_CHAT_MODEL`; `CAPTURE_MAX_TOKENS` and `CAPTURE_TIMEOUT_MS` apply. Prints each page's reason, prize and description |
| `npm run eval:answers --workspace comperflow-workers -- [analysis\|chat] [runs] [filter]` | Measure the capture answer lookup against the real model: 17 questions over the saved fixture pages, including traps where the page has a related fact but not the answer. Needs LM Studio and the model loaded. Takes about 3 minutes on the analysis model with thinking off (about 30 with it on) |
| `npm run test:db` | Database function tests |
| `npm run typecheck:workers` | Typecheck the workers workspace |
| `npm run e2e` (`e2e:public` / `e2e:backoffice` for one app) | glassbox journeys for both apps; the apps must be running on :4200 and :4300 |
| `npm run api:read` / `api:ingest` / `api:capture` | Start read-api, ingest-api or capture-api in watch mode: it restarts when a file under `workers/src` or a shared lib changes. A capture that was processing goes back to pending after a capture-api restart; stored listings, the outbox and the capture spool are kept |
| `npm run read-api:once` / `ingest-api:once` / `capture-api:once --workspace comperflow-workers` | Start one service without watching |
| `npm run ingest` | Run the CLI ingestion pipeline |
| `npm run llm:up` | Start the LM Studio server and load the chat and embedding models, plus `CAPTURE_MODEL` when set (`-- --analysis` adds the analysis model) |
| `npm run llm:down` | Unload all LM Studio models |
| `npm run db:up` / `db:down` | Start / stop the local Supabase stack |
| `npm run db:reset` | Rebuild the dev database from migrations and reference seed (no sample competitions) |
| `npm run db:apply` | Apply the auth stub, migrations, seed and `database/tests/sample-data.sql` to the test database |

## License
Proprietary. All rights reserved. This code is not open source and is not licensed for use, copying, modification or distribution without written permission from the owner.
