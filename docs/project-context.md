# Project Context: ComperFlow (Modern Competition Aggregator Platform)

## 1. System Overview & Project Intentions

You are assisting a highly experienced developer (2+ decades Frontend, Angular specialist) building **ComperFlow**, a modern, high-performance competition directory and tracking utility.

The application aggregates free-to-enter draws, quizzes, and competitions across the UK market. It acts as a lightning-fast, data-dense production tool for "power compers" while providing an elegant layout discovery interface for casual users.

### Core Strategic Imperatives:

- **No "AI Slop" Branding:** The platform must never market itself as an AI product. AI functionality is hidden entirely under the hood to prevent user alienation. The public perception must be that of an ultra-fresh, self-cleaning, hyper-accurate directory.
- **Zero-Friction Tracking:** A custom, tri-state tracking configuration for individual listings (`Neutral` ➔ `Entered` ➔ `Ignored`) allowing full reversion back to a neutral unselected state (resolving a major UX flaw in legacy sites like MSE).
- **AI-Driven Automation:** Local AI agents handle data extraction, automatically supply quiz answers, and compute multi-layered classification, completely bypassing manual administrative labor.
- **No Forum Bloat:** Replaces traditional chronology-based messaging boards (like Loquax) with highly performant tabular data, modern grid views, and instant client-side state manipulation.

---

## 2. Infrastructure & Workspace Architecture (Monorepo)

The project is structured as an **Angular Monorepo Workspace** containing all public interfaces, admin panels, shared data models, database management schemas, local workers, and automated test layers in a single repository.

### Hardware Workspace Parameters (Local Development Workstation)

- **Host Machine:** Apple Silicon M3 Max Mac, 128 GB Unified RAM, 8 TB SSD.
- **Local AI Context Engine:** LM Studio serving local models over its OpenAI-compatible API (`http://127.0.0.1:1234/v1`) is the default provider. Four model roles are configurable — chat (`gemma-3-27b-it-qat`, also terms reading), analysis (`qwen3.5-122b-a10b`, the capture answer lookup), forum threads (`qwen2.5-coder-32b-instruct`) and reasoning escalation (`deepseek-r1-distill-llama-70b`) — plus `text-embedding-nomic-embed-text-v1.5` for 768-dimension vectors. `CAPTURE_MODEL` gives page analysis its own model; the recommended setup is `qwen3.5-122b-a10b` with thinking switched off in LM Studio (5/5 on `eval:capture` at about 40 s a page, 17/17 on `eval:answers`). With thinking on, its calls pass Node fetch's 300-second limit and fail. `LLM_PROVIDER=ollama` keeps the Ollama client available as an alternative.
- **Compute Strategy:** Hardware constraints are effectively infinite for a local solo developer. Prompt strategies can safely pass massive token contexts (up to 32k tokens) and multi-post batch sets to the local LLM at zero API runtime cost.

### Repository Layout

```text
comperflow/
├── apps/                        # Angular Applications & Browser Extension
│   ├── comperflow-public/        # Public user directory & tracking PWA
│   │   ├── src/
│   │   │   ├── app/...          # Components, Services, NgRx Signals store
│   │   │   └── specs/           # ◄── Unit & Component Tests (Local Logic)
│   │   └── e2e/                 # ◄── End-to-End Automated Tests (anonymous browse, email sign-up)
│   │
│   ├── comperflow-backoffice/    # Private Admin Review & Control Panel
│   │   ├── src/
│   │   │   ├── app/...          # Curation views & review workflow (NgRx Signals stores)
│   │   │   └── specs/           # ◄── Unit & Component Tests (Admin Logic)
│   │   └── e2e/                 # ◄── End-to-End Automated Tests (anonymous redirect to /login)
│   │
│   ├── proxy.conf.cjs            # Dev proxy: routes each /api path to read-, ingest- or capture-api
│   └── comperflow-extension/     # Chrome MV3 capture panel
│       ├── manifest.json
│       └── src/
│           ├── content.ts       # Shadow-DOM panel (classic content script)
│           ├── page-text.ts     # Builds the page text sent for capture
│           ├── frame-text.ts    # Reads every frame's text, so embedded forms are captured
│           ├── popup.html/.ts   # Toolbar popup: enable everywhere / per site
│           ├── background.ts    # Service worker: all API calls
│           └── config.ts        # API base URL
│
├── libs/                        # Shared Workspace Modules
│   ├── shared-models/           # Single source of truth TypeScript types
│   ├── auth/                    # Sign-in client, AuthStore, interceptor, guards, login pages
│   ├── store-features/          # Shared signalStore features (withMessages, withDraftEditing, withRequestState, apiErrorMessage, readApiError)
│   ├── ingest-core/             # URL canonicalization & Tier-1 dedup engine
│   ├── loading/                 # Request counter, HTTP interceptor and loading lightbox for both apps
│   └── theme/                   # ThemeService + toggle shared by both apps
│
├── supabase/                    # Local Supabase stack (Postgres 17 + pgvector, Auth)
│   ├── config.toml
│   ├── migrations/              # Schema + api_* Postgres functions (34 files, newest definition wins)
│   └── seed.sql
├── database/                    # DB tests and tooling (tests/, tools/apply.ts)
│
├── workers/                     # Local AI Processing Hub & JSON API
│   ├── src/
│   │   ├── agent.ts             # CLI ingestion pipeline
│   │   ├── capture-api.ts       # capture-api (:3100): capture receipt, read-terms, capture retry/clear, outbox depth; no database
│   │   ├── ingest-api.ts        # ingest-api (:3200): the only writer
│   │   ├── read-api.ts          # read-api (:3300): queries only
│   │   ├── outbox.ts            # Durable file outbox for undelivered drafts (+ outbox-flusher.ts)
│   │   ├── spool.ts             # Capture spool: one file per captured page (+ spool-worker.ts, the polling worker)
│   │   ├── capture.ts           # Page classification & capture service (+ crossword.ts, prompt-examples.ts, answer-finder.ts, terms-enrich.ts)
│   │   ├── draft-fields.ts      # Entry-detail schema, prompt rules & validation
│   │   ├── db.ts                # JSON-in / JSON-out Postgres function bridge
│   │   ├── capture-server.ts    # Process wiring per service via runService (+ ingest-server.ts, read-server.ts); routes are lists served by http-kit createJsonService
│   │   ├── extract.ts / pipeline.ts # CLI extraction & batch ingest
│   │   ├── llm.ts / llm-types.ts # Provider factory, model roles, LlmProvider contract
│   │   └── lmstudio.ts / ollama.ts # LM Studio client (default) & Ollama client
│   ├── specs/                   # node --test specs and fixtures/
│   ├── evals/                   # eval:capture and eval:answers, run against the real models
│   └── package.json
│
├── scripts/                     # dev.mjs (three services + both apps), restart.mjs (reset and restart everything), llm-up.mjs (LM Studio)
├── docs/                        # architecture.md, project-context.md
└── package.json                 # Global orchestrator commands
```

---

## 3. Technical Implementation & Data Engineering Specs

### Database & Deduplication Funnel

- **Engine:** PostgreSQL 17 with `pgvector`, run locally by the Supabase CLI (`supabase start`, Postgres on port 54322).
- **API Exposure Strategy:** Expose tables, views, and core business intelligence actions directly from **PostgreSQL Functions (Stored Procedures)**, which map directly to lean endpoints.
- **Three-Tier Ingestion Deduplication Funnel:**
  1. **Tier 1 (Deterministic Hash):** Cleans incoming raw strings (http, https or `mailto:` links) down to a canonical base URL by strictly dropping analytical tracking variables (`utm_*`, `fbclid`, `gclid`, `affiliate`, `ref`, etc.). Computes a unique `SHA-256` string hash. Existing hashes immediately drop or append alternative tracking data without cloning records. The stored entry `url` is the page's own address with those parameters removed too, so the public app never shows a campaign link; it keeps the rest of the address and is checked for reachability before the capture uses it.
  2. **Tier 2 (Composite Constraints):** Enforces rigid layout rules on compound relational attributes (`promoter` + `end_date`, same entry route and website) and also requires the title embeddings to be at least 75% similar, because one promoter often runs several different prizes that close on the same day. Without an embedding it never merges.
  3. **Tier 3 (Semantic Clustering):** Converts the normalised `title` into a 768-dimension vector via `nomic-embed-text`. Evaluates closeness using cosine distance (`<=>`). Matches scoring within an 85%+ threshold append secondary entry channels directly onto the master listing rather than duplicating the view card.
  - **One listing per entry route:** tiers 2 and 3 do not merge two listings whose competition types are both known and different (for example Instagram and Facebook), so each route can be tracked and reviewed on its own. A type of `other` counts as unknown and never blocks a merge.
  - **One listing per website:** tiers 2 and 3 never merge two listings whose entry links are on different websites (hosts compared whole, ignoring `www.`). A publisher running one prize on several of its sites runs several competitions, each with its own form and draw.
  - **Gap filling:** when a capture merges into an existing listing, `api_fill_competition_gaps` fills only empty fields (such as a missing quiz answer) and adds quiz questions it lacks. Questions live in `competition_questions` (ordered, at most 10 per listing, kind `question` or `tiebreaker`) and are matched by normalised question text, never by position. Entry requirements are topped up rather than only filled: steps the listing lacks are appended after the ones it has, in the capture's order, and an existing step is never reworded, moved or removed. Nothing else is overwritten, including backoffice edits.

### Human-In-The-Loop Data Lifecycle

To keep data pristine, the automated ingestion script inserts raw AI extractions into a staging status (`PENDING`). The developer manually validates, adjusts, and updates records inside the `comperflow-backoffice` client application before altering statuses to `LIVE` for public visibility.

### Authentication & Authorisation
- **Sign-in:** Supabase Auth (GoTrue) handles email and password (hashed by GoTrue, email confirmation required) and Google. Both Angular apps use `libs/auth`, which gets its configuration from `GET /api/config` and sends the session token as `Authorization: Bearer` on every `/api/` call. Session state, the profile and the sign-in actions live in one NgRx Signals `AuthStore`.
- **Profiles:** a database trigger creates the `users` row for each `auth.users` row; `users.id` is a foreign key to `auth.users`. Row-level security covers `users`, tracking and comments, and the `api_*` functions are not executable by `anon` or `authenticated`.
- **Identity:** read-api and ingest-api verify the JWT against the GoTrue JWKS and take `userId` from the token. Clients never send it. capture-api's one admin route (`/api/review/read-terms`) asks read-api's `GET /api/me`.
- **Account data:** signed-in users can download their data (`GET /api/me/export`) and delete their account (`POST /api/me/delete`, email typed to confirm). Deletion removes the `auth.users` row through ingest-api's database connection (no service-role key), cascading to profile, tracking and comments, including other users' replies under them. Admins in `ADMIN_EMAILS` cannot delete themselves. Both routes are rate limited per user.
- **Admin:** the backoffice routes need an email that is verified and listed in `ADMIN_EMAILS` (`googlemail.com` and `gmail.com` count as one mailbox).
- **Open by design:** the extension routes on capture-api (`capture`, `outbox`) take no token, because capture-api listens on `127.0.0.1` and the extension is loaded locally. capture-api reaches ingest-api's `/api/ingest/*` routes with the `INGEST_SERVICE_KEY` service key, which the extension never sees.

### Capture Pipeline (Chrome Extension)

The extension talks only to capture-api on port 3100, which holds no database connection. It sends drafts to ingest-api (:3200, the only writer) with a service key, and saves each captured page to a file spool (`.data/spool`: `pending/`, `processing/`, `done/`, `failed/`) and processes it in the background, reporting every state change to ingest-api (`capture_reports`: page URL and title, the listing's own entry URL, the model's page type, reason and forum signals, error, attempts, and the page text of a failed capture; the backoffice lists each listing's capture pages under "Captured from"). It keeps undelivered drafts in a file outbox (`.data/outbox`, files named by `draftOutboxKey` from `libs/ingest-core`) when ingest-api is unreachable. One `api_ingest_competition` call stores the draft, fills gaps on a matched listing and links the forum thread; there is no `Idempotency-Key`. After a queued draft is delivered, its terms are read the same way as for a direct capture. read-api (:3300) serves queries. See `architecture.md`.

A single schema-constrained model call classifies a captured page as `competition`, `forum` or `other` and extracts its listings in the same response, so no fragile HTML post-splitting is needed. A competition page yields exactly one draft whose entry URL is the page's own address (a `mailto:` link for email entry, or an off-site link the page text contains, replaces it); a forum thread yields one draft per competition using that competition's own entry link — never the thread's own address, so a thread that gives no separate link for a competition stores nothing for it — plus a `competition_forums` row. One entry page is one competition: several puzzles answered at one link become one listing with one entry question per puzzle, and same-link items the model still returns separately are merged. The model lists the forum signals it saw and writes its reason before it picks the page type. The stored link has its analytics and referral parameters stripped (`stripTrackingParams` in `libs/ingest-core`); when anything was stripped, capture-api probes the cleaned address first (the SSRF-safe fetcher, redirects followed, 10 s, body discarded) and falls back to the address the page gave, with a warning, if it errors or bounces to the site's home page. Each draft carries the listing's title, promoter, prize, start and end dates, labels, competition type (simple form, Gleam, Rafflecopter, Facebook, Instagram, TikTok, …), entry frequency, draw date, winner count, minimum age, eligibility, whether a purchase or account is required, short entry requirements and a terms link, plus every quiz question, tie-breaker and answer on the page as an ordered `entryQuestions` list (page controls such as "Entered" or "Skipped" are ignored). When no label fits the prize the model uses `other` and may add a short `suggestedLabel`, which the backoffice shows for review and counts in a panel. Anything the page does not state is stored as null. Drafts then pass through the normal three-tier funnel and land as `PENDING`.

The public app shows every question and answer of a listing, and the backoffice edits the whole list. When the capture model returns a question without an answer, a second call to the analysis-role model looks the answer up in the page text (`answer-finder.ts`); each answer is used only for its own question.
**Email entry and crosswords.** A competition entered by email uses a `mailto:` entry URL with the required subject (`mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049`), so each week is its own listing; `canonicalize_url` keeps the subject and lower-cases the address. Crossword solutions (numbered ACROSS and DOWN lists) are appended to the description by code in `workers/src/crossword.ts`, to the listing whose email address follows them in the thread. Descriptions are one 240-character sentence, up to 1,200 characters with crossword answers. Values copied from the capture prompt's own examples (questions, titles, promoter, prize, requirement, answer, mailto address; see `workers/src/prompt-examples.ts`) are dropped when the page does not contain them. The CLI extraction path (`extract.ts`) also accepts `mailto:` entry links. One parser, `parseMailto` in `libs/shared-models/models/links.ts`, reads the address and subject for canonicalization, crossword matching, and the public app's copy icons.

**T&Cs enrichment.** Terms and conditions are usually on a page the extension does not send. After a listing is created or merged (for a queued draft, once it is delivered; not for an already-known listing), capture-api fetches its `termsUrl` (public http/https hosts only, ports 80 and 443, redirects re-checked, 2 MB and 15 s caps, HTML and plain text only), asks the model what the terms state and fills only empty fields through `api_fill_competition_gaps` (entry requirements can also gain the steps the listing lacks), for at most 10 distinct terms links per capture. Failures only produce a warning. In the backoffice, `POST /api/review/read-terms` (admin, 10 per 10 minutes per user) returns suggestions from the link or from pasted text (needed for PDFs) without saving; the editor shows them with Accept and Accept all. Channels record why they were merged (`merge_tier`, `merge_similarity`) and the editor lists them as Known URLs. The public app shows the draw date under the closing date when known.

Capture page is asynchronous. It is answered with a receipt (`202 { captureId }`); the page is saved to `.data/spool` and processed later by a worker inside capture-api, with the outcome in the backoffice Captures view.

### API Documentation

Endpoints, request/response shapes, error codes and the model-role table are documented in [README.md](../README.md). Every data endpoint on read-api and ingest-api maps to exactly one `api_*` PostgreSQL function through `workers/src/db.ts`, with a per-service allowlist; capture-api has no database connection and reaches the data through those two services. The API layer contains no SQL of its own.

---

## 4. Testing Paradigm: `@mechris3/glassbox`

All frontend functionality must be accompanied by automated tests, strictly divided by testing scope. End-to-end journeys use the proprietary **`@mechris3/glassbox`** framework; unit and component specs run on Vitest through `ng test`:

- **Unit & Component Specs (`src/specs/`, Vitest):** Isolated tests focusing heavily on local business logic, component initialization state stability, and data-transformation algorithms (e.g., verifying multi-state tracking signals compute correctly).
- **Lib specs:** specs for `libs/auth`, `libs/theme` and `libs/store-features` live in `apps/comperflow-public/src/specs` and run under the public app test target, because lib spec globs were not picked up.
- **Workers, ingest-core and extension specs:** `node --test` specs in `workers/specs`, `libs/ingest-core/specs` and `apps/comperflow-extension/specs` (`npm run test:core`). Database function tests are in `database/tests` (`npm run test:db`).
- **End-to-End Automated Tests (`e2e/`, glassbox journeys and page objects):** High-level functional tests that replicate true user event paths and core system workflows (e.g., swapping layout visibility switches from Table to Tile view, or simulating the full backoffice pipeline submission flow).

---

## 5. Coding & Generation Constraints for Kiro

1. **TypeScript Only:** Never output Python, pure JavaScript, or shell script workarounds for data handling. Write clean, typesafe TypeScript modules.
2. **Modern Angular Architecture:** NgRx Signals (`signalStore` from `@ngrx/signals`) is the standard for shared state; async work uses `rxMethod`, never bare `.subscribe()` in a store, and reusable store features go in `libs/store-features`. Plain Angular Signals are for state local to one component. Also prefer modern control flow blocks (`@if`, `@switch`, `@for`), and scalable workspace lazy-loading over legacy constructors or bloated RxJS constructs.
3. **Database-First Logic:** When requested to construct application endpoints, map them to efficient PostgreSQL function definitions passing JSON strings. Make sure scripts align with the containerised local Docker deployment.
4. **Leverage Testing Framework Context:** When designing new components or reactive services, write or update corresponding automated tests, choosing the correct workspace test directory based on the scope: Vitest specs in `src/specs/`, or `@mechris3/glassbox` journeys in `e2e/`.
5. **Assume Enterprise Compute Assets:** Do not design restrictive prompt engineering layouts out of a fear of token overhead limits. Program routines to handle multi-layered classification, deep analysis, and massive data structures natively.
