# ComperFlow Architecture

**Status.** Built. capture-api (:3100, no database connection), ingest-api (:3200, the only writer) and read-api (:3300) are three separate processes, and capture-api keeps undelivered drafts in a durable file outbox keyed on the canonical draft URL hash (`draftOutboxKey`). Section 5 shows the built wiring and section 11 the decisions taken locally. Not built: hosted deployment, per-service database roles, and extension-side auth (the extension routes stay open on `127.0.0.1`).

One diagram per flow, so each reads in a single direction. Overview first, then capture, entry, reads/review, the built wiring, and the listing lifecycle.

Colours: **blue** client · **green** local (always on your machine) · **amber** data tier (local now, hosted later) · **grey** storage · **purple** model runtime.

---

## 1. Overview — where the boundary is

```mermaid
flowchart TB
  subgraph CLIENT["Client"]
    EXT["Extension<br/>capture + entry panel"]
    PUB["Public PWA :4200<br/>directory · tracking"]
    BO["Backoffice :4300<br/>curation · review"]
  end

  subgraph T1["Tier 1 · localhost only"]
    CAPI["capture-api :3100<br/>needs LLM + Chrome"]
  end

  subgraph T2["Tier 2 · local or hosted"]
    RAPI["read-api<br/>queries only"]
    IAPI["ingest-api<br/>only writer"]
  end

  DB[("Postgres + pgvector<br/>dedup + status rules")]

  PUB --> RAPI
  BO --> RAPI
  BO -->|"review actions"| IAPI
  EXT -->|"raw page"| CAPI
  CAPI -->|"validated drafts + 768-dim vector"| IAPI
  RAPI --> DB
  IAPI --> DB

  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef data fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class EXT,PUB,BO client
  class CAPI local
  class IAPI,RAPI data
  class DB store
```

Two rules define the split:

- Tier 1 holds everything that needs a **local model** or a **local Chrome**, so it can never be hosted.
- Tier 2 holds everything that needs a **database connection**, so it is the only thing that moves when the local Supabase stack becomes a hosted one.

---

## 2. Capture path

The extension posts a raw page and gets a receipt. capture-api saves it to the spool; a background worker later turns it into validated drafts (Tier 1) and ingest-api writes them (Tier 2). One model call does classification and extraction together.

```mermaid
flowchart TB
  EXT["Extension worker · background.ts<br/>sends url · title<br/>text ≤60k, no html"]
  CAPI["capture-api :3100 · capture-api.ts<br/>CORS · body caps · error codes<br/>writes the page to .data/spool/pending<br/>answers 202 + captureId"]
  SPOOL["spool-worker.ts · polls pending/<br/>claim by rename · LLM_CONCURRENCY slots<br/>retry with delay · done/ or failed/<br/>reports each state change<br/>(capture_reports via ingest-api)"]
  CLASS["capture.ts · ONE model call<br/>text ≤60k, fenced as data<br/>CAPTURE_MODEL, else chat role<br/>(qwen3.5-122b-a10b, thinking off;<br/>default gemma-3-27b)<br/>model lists forumSignals and a reason<br/>before it picks pageType<br/>PAGE_ANALYSIS_SCHEMA constrains it<br/>returns pageType + listings<br/>each with prize, dates, labels (or other<br/>plus a suggested label), type,<br/>promoter, draw date, age, entry requirements,<br/>entryQuestions list (max 10)<br/>then terms enrichment (safe-fetch.ts, terms.ts)<br/>fills only empty fields"]
  PARSE["parsePageAnalysis()<br/>drops invalid items, never coerces<br/>competition page: url = page address<br/>unless mailto: (email entry) or an<br/>off-site link the page text contains<br/>forum page: url never the thread<br/>dedupes by canonical URL<br/>appends crossword answers<br/>per draft: embeds title → 768-dim<br/>via nomic-embed-text"]
  IAPI["ingest-api · POST /api/ingest/drafts<br/>x-service-key · allow-listed draft keys<br/>768-dim check · forces status PENDING<br/>no route can publish<br/>(outbox retries when unreachable)"]
  DB[("Postgres · api_ingest_competition<br/>Tier 1 canonical URL hash<br/>Tier 2 promoter + end_date<br/>Tier 3 cosine similarity ≥ 85%<br/>tier 2 and 3 skip a listing whose<br/>entry type is known and different<br/>(other counts as unknown)<br/>on a match: gap fill + forum link<br/>in the same call<br/>questions stored in competition_questions,<br/>gap-fill matches by question text<br/>→ inserted · merged · duplicate")]

  EXT -->|"1. raw page"| CAPI
  CAPI -->|"2. spool file"| SPOOL
  SPOOL -->|"3. capturePage()"| CLASS
  CLASS -->|"4. prompt + json_schema"| PARSE
  PARSE -->|"5. draft + vector"| IAPI
  IAPI -->|"6. SELECT fn(jsonb)"| DB

  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef data fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class CAPI,SPOOL,CLASS,PARSE local
  class IAPI data
  class DB store
```

One edge, one responsibility. The model call, the schema and the parser are deliberately separate boxes because they fail differently: a model timeout, a schema violation and a malformed draft each surfaces at a different point. The extension does not learn the outcome. Per-draft decisions (`queued` when the draft is waiting in the outbox), errors and retries go to the `capture_reports` table, and the backoffice Captures view reads them. Each report row keeps the page URL and title the capture came from and the listing's own entry URL, which differ for a forum thread, and a failed capture keeps its page text.

---

## 3. Entry path

Never writes a competition row. It fills a form in a real Chrome and stops.

```mermaid
flowchart TB
  EXT["Extension worker<br/>POST /enter<br/>url + competitionId?"]
  CAPI["capture-api<br/>reads stored entryQuestions<br/>through read-api<br/>answers 202 + jobId<br/>mailto: url → blocked, no Chrome"]
  AGENT["entry.ts agent<br/>max 20 steps<br/>allowSubmit = false<br/>refuses submit controls<br/>pool of ENTRY_* values only"]
  CHROME["Chrome · glassbox over CDP<br/>snapshot of ≤60 elements<br/>each tagged cf-agent-N"]
  MODEL["agent role<br/>qwen3.5-122b-a10b, thinking off<br/>one action per step:<br/>fill · select · click<br/>done · refuse"]
  RESULT["result + full transcript<br/>ready-to-submit · blocked<br/>no-form · failed<br/>nothing is submitted"]

  EXT -->|"1."| CAPI
  CAPI -->|"2."| AGENT
  AGENT -->|"3. snapshot, then execute"| CHROME
  CHROME -->|"4. page state"| AGENT
  AGENT -->|"5. ask for one action"| MODEL
  MODEL -->|"6. action + cf-agent id"| AGENT
  AGENT -->|"7. stop"| RESULT

  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef model fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
  classDef chrome fill:#e2e8f0,stroke:#475569,color:#0f172a
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class EXT client
  class CAPI,AGENT local
  class CHROME chrome
  class MODEL model
  class RESULT store
```

The agent prompt numbers each question with its known answer and labels tie-breakers; an answer is used only for its own question. Refusals are the safety contract: a submit-like control, login wall, CAPTCHA, age gate, or a required field with no `ENTRY_*` value all end the run as `blocked`. The model picks a tagged `cf-agent-N` id, never a selector.

---

## 4. Read and review paths

The public app reads through read-api and writes only its own tracking, comments and account deletion through ingest-api. The backoffice's review actions also go to ingest-api.

```mermaid
flowchart LR
  PUB["Public PWA :4200"] -->|"list · detail"| RAPI
  PUB -->|"tracking · comments<br/>account delete"| IAPI
  BO["Backoffice :4300"] -->|"pending queue"| RAPI
  BO -->|"approve · reject · archive<br/>reopen · save · delete"| IAPI
  RAPI["read-api<br/>POST /competitions/list<br/>POST /competitions/summary<br/>GET /competitions/:id"] --> BRIDGE
  IAPI["ingest-api<br/>POST /review/action<br/>POST /review/delete"] --> BRIDGE
  BRIDGE["db.ts bridge<br/>per-service allowlists<br/>(26 of the 27 api_* functions)<br/>JSON in / JSON out"] --> DB
  DB[("Postgres + pgvector<br/>v_live_competitions")]

  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef data fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class PUB,BO client
  class RAPI,IAPI data
  class BRIDGE,DB store
```

Tracking is stored per user per competition; `neutral` deletes the row so a listing returns to a genuinely unselected state.

The server is the source of truth for tracking. The public app does not change a row until `POST /api/tracking` replies with the listing as stored (`api_set_tracking` re-reads it after the write). That reply replaces the one row. The app then asks `POST /api/competitions/summary`, which takes the list's filters and returns only `total`, tab `counts` and the two facet lists, and applies them; the full list is not fetched again. While a listing's change is in flight its control is disabled. On a filtered tracking tab a row that no longer matches is removed, which shifts paging by one until the next refresh (accepted, not corrected). If the save fails nothing changes and the error banner shows. If the summary call fails after a confirmed save, the new row stays, the old totals stay, and the banner says the change was saved but the totals could not be refreshed; Refresh fixes it. Approving does not require an end date.

---

## 5. Built wiring
Three processes, each with its own allowlist of SQL functions (`READ_FUNCTIONS`, `INGEST_FUNCTIONS` in `db.ts`). capture-api has no database connection: it reads through read-api and writes through ingest-api over HTTP. The Angular apps keep relative `/api/...` URLs; `apps/proxy.conf.cjs` routes each path to its owner in dev.
```mermaid
flowchart TB
  EXT["Extension"] -->|"/api/extension/capture (202) · enter · jobs/:id · outbox"| CAPI
  PUB["Public :4200"] -->|"/api/config · /api/me · /api/competitions/*<br/>Bearer token"| RAPI
  PUB -->|"/api/tracking · /api/comments · /api/reports · /api/me/delete"| IAPI
  BO["Backoffice :4300"] -->|"/api/stats · /api/review/queue · /api/review/reports · /api/labels"| RAPI
  BO -->|"/api/review/action · /api/review/delete"| IAPI
  BO -->|"/api/review/read-terms · capture-retry · capture-clear"| CAPI
  BO -->|"/api/review/captures · capture-page · competition-captures"| RAPI
  CAPI["capture-api :3100<br/>capture.ts · entry.ts · jobs.ts<br/>spool-worker.ts<br/>no database connection"] --> LLM["llm.ts"]
  LLM --> LMS["LM Studio :1234"]
  CAPI --> SPL["spool<br/>.data/spool/{pending,processing,done,failed}"]
  CAPI --> OUT["outbox<br/>.data/outbox/*.json"]
  OUT -->|"POST /api/ingest/*<br/>x-service-key"| IAPI
  CAPI -->|"competition detail, /api/me"| RAPI
  IAPI["ingest-api :3200<br/>only writer"] --> DB[("Postgres :54322<br/>Supabase local")]
  RAPI["read-api :3300<br/>reads only"] --> DB
  CAPI --> CHROME["Chrome window"]
  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  classDef model fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
  class EXT,PUB,BO client
  class CAPI,IAPI,RAPI,OUT,SPL,LLM local
  class DB store
  class LMS model
```
Route ownership (all keep the `/api/` prefix):
| Service | Routes |
| --- | --- |
| read-api :3300 | `GET /api/health`, `/api/config`, `/api/me`, `/api/me/export`, `/api/stats`, `/api/label-suggestions`, `/api/labels`, `/api/competition-types`, `/api/forums`, `/api/competitions/:id`; `POST /api/competitions/list`, `/api/competitions/summary`, `/api/review/queue`, `/api/review/reports`, `/api/review/captures`, `/api/review/capture-page`, `/api/review/competition-captures` |
| ingest-api :3200 | service key: `POST /api/ingest/drafts`, `/api/ingest/gaps`, `/api/ingest/captures`, `/api/ingest/captures/clear`. JWT: `POST /api/review/action`, `/api/review/delete`, `/api/review/report` (admin), `/api/tracking`, `/api/comments`, `/api/reports`, `/api/me/delete`; `GET /api/health` |
| capture-api :3100 | `POST /api/extension/capture`, `/api/extension/enter`, `/api/review/read-terms`, `/api/review/capture-retry`, `/api/review/capture-clear` (admin); `GET /api/extension/jobs/:id`, `/api/extension/outbox`, `/api/health` |
### Auth flow

The apps sign in directly with GoTrue and send the resulting JWT to the API. The API never sees a password.

```mermaid
sequenceDiagram
  participant B as Browser app
  participant G as GoTrue :54321
  participant A as read-api / ingest-api
  participant D as Postgres
  B->>A: GET /api/config
  A-->>B: supabaseUrl, anon key
  B->>G: sign up / sign in (email or Google)
  G-->>B: JWT access token
  B->>A: /api/... with Authorization: Bearer
  A->>G: fetch JWKS (cached), verify signature, iss, aud, exp
  Note over A: userId = token sub
  opt admin route
    A->>D: api_auth_identity(userId)
    D-->>A: email, emailVerified
    Note over A: verified, matches token, in ADMIN_EMAILS
  end
  A->>D: api_* function with userId from the token
  A-->>B: 200, 401 unauthorized, 403 forbidden
```

Extension routes on capture-api skip this flow and stay open. `/api/review/read-terms` forwards the caller's bearer token to read-api `GET /api/me` and requires `isAdmin`.

#### Account export and deletion
`GET /api/me/export` and `POST /api/me/delete` use the same token check, then a per-user rate limit (in memory, 5 per 10 minutes per route, `429 rate_limited`), then one `api_*` function with `userId` from the token.

```mermaid
sequenceDiagram
  participant B as Account page
  participant A as ingest-api
  participant D as Postgres
  B->>A: POST /api/me/delete {confirmEmail} + Bearer token
  Note over A: verify token, rate limit, admin check (409 for ADMIN_EMAILS)
  A->>D: api_delete_account(userId, confirmEmail)
  Note over D: email must match, count replies, DELETE auth.users row
  D-->>A: cascade removes profile, tracking, comments, replies under them, GoTrue identities and sessions
  A-->>B: 200 {deleted, counts}
  Note over B: signOut, clear session and profile
```

The API deletes through its own database connection, so no `service_role` key exists anywhere in the system. Administrators (verified address in `ADMIN_EMAILS`) cannot delete their own account, so the allowlist is never emptied by accident. Export (`api_export_my_data`) returns the user's own rows and never the password hash.

---

## 6. Listing lifecycle

AI output can only ever create a `pending` row. `save` edits a listing without changing its status, and delete removes it permanently.

```mermaid
stateDiagram-v2
  [*] --> pending : ingest creates or merges
  pending --> live : approve (no end date needed)
  archived --> live : approve
  pending --> rejected : reject
  live --> rejected : reject
  live --> archived : archive
  rejected --> archived : archive
  live --> pending : reopen
  rejected --> pending : reopen
  archived --> pending : reopen
  note right of pending : AI output lands here and stops
  note right of live : only state in v_live_competitions
```

---

## 7. Node reference

| Node | Lives in | Owns | Speaks to | If it dies |
| --- | --- | --- | --- | --- |
| Extension panel | `apps/comperflow-extension/src/content.ts` | Shadow-DOM UI: Capture page and Enter competition buttons, Copy payload, status line, log; `popup.ts` toggles it per site | `background.ts` via messages | Panel gone; page unaffected |
| Extension worker | `background.ts`, `config.ts`, `manifest.json` | All network calls, `API_BASE`, host permissions | capture-api | "Could not reach ComperFlow" |
| capture-api | `workers/src/capture-api.ts` (route list on `http-kit.ts` `createJsonService`, `node:http`, no framework) | Routing (405/404 come from the route table), CORS, body caps, 202 + job id, error codes | jobs, LLM, ingest-api, read-api | No capture or entry at all |
| Job registry | `workers/src/jobs.ts` | Status snapshots, background execution | in-process only | Job status lost; rows already written survive |
| Terms reader | `workers/src/terms.ts`, `terms-enrich.ts`, `safe-fetch.ts`, `terms-text.ts` | SSRF-safe fetch of a terms link and one model call for dates and details. Capture uses it to fill empty fields; `POST /api/review/read-terms` uses it for suggestions only | LLM, public web | Terms not read; capture still succeeds |
| Classifier | `workers/src/capture.ts`, `crossword.ts`, `prompt-examples.ts` | Page type, draft extraction, entry URL rule, crossword answers, copied-example guard, per-draft error isolation | LLM, outbox → ingest-api | Capture fails per page, not per batch |
| Schema | `PAGE_ANALYSIS_SCHEMA` in `capture.ts` | Constrains the model grammar; 19 label slugs, 15 competition types, `suggestedLabel` | — | Model could invent labels or dates |
| Parser | `parsePageAnalysis()` | Drops bad items, dedupes by canonical URL, counts `skipped` | — | — |
| Embedding step | `llm.embed()` | 768-dim vector for the Tier-3 fingerprint | LM Studio `/v1/embeddings` | Draft stored without fingerprint, warning logged |
| Entry agent | `workers/src/entry.ts` | 20-step loop, submit refusal, `blocked` / `no-form` outcomes | Chrome via CDP, agent-role LLM | Entry attempt fails, nothing written |
| LLM factory | `workers/src/llm.ts` | Role → model mapping, provider switch | LM Studio or Ollama | capture-api starts, extension routes answer `503 llm_unavailable` |
| ingest-api | `workers/src/ingest-api.ts` (route list), `ingest-validate.ts`, `service-key.ts` | Service key, JWT auth, validation, 768-dim check, status forcing, write surface (10 functions, including `api_auth_identity` for admin checks) | db.ts | Captures queue in the outbox but do not land |
| read-api | `workers/src/read-api.ts` (route list) | Public and admin queries, no write surface (12 functions) | db.ts | Directory and review queue down; capture still queues |
| Spool | `workers/src/spool.ts`, `spool-worker.ts` | One JSON file per captured page in `pending/`, `processing/`, `done/`, `failed/`; polling worker, retry, crash recovery, retention, report events | filesystem, ingest-api (reports) | Pages wait on disk; a processing file returns to pending at restart |
| Outbox | `workers/src/outbox.ts`, `outbox-flusher.ts` | One JSON file per undelivered draft, retry with backoff, dead files for permanent errors | ingest-api | Queued drafts wait on disk; none lost |
| Bridge | `workers/src/db.ts` | `SELECT fn($1::jsonb)`; each service passes its own required allowlist (`READ_FUNCTIONS` 12, `INGEST_FUNCTIONS` 10) | Postgres | Every data route 5xx |
| Postgres | `database/` | Dedup funnel, constraints, status rules | — | Everything data-side down |

---

## 8. Boundary contract

| Hop | Direction | Payload | Defined by |
| --- | --- | --- | --- |
| Extension → capture-api | inbound, untrusted | `url`, `title`, `text` ≤60k, optional `html` (≤400k, unused), 2 MB body cap | `CaptureRequest` |
| capture-api → model | outbound | page text ≤60k fenced as data, `json_schema`, temp 0.1 | `buildPageAnalysisPrompt()` |
| capture-api → ingest-api | **cross-tier** | `IngestCompetitionPayload` + `embedding: number[768]` + `source`, header `x-service-key`; `forum` rides in the payload | `libs/shared-models/models/ingestion.ts` |
| ingest-api → Postgres | outbound | one `api_*` function, single `jsonb` argument | `supabase/migrations/` (newest definition wins) |
| Public → read-api | inbound | list query (`search`, `labels[]`, `competitionTypes[]`, `excludeLabels[]`, `excludeCompetitionTypes[]`, `trackingState`, `sort`, `sortDirection`, `limit`, `offset`) | `api_list_competitions` |
| Public → read-api | inbound | the same filters without `sort`, `sortDirection`, `limit` or `offset`; returns `total`, `counts`, `labelFacets`, `routeFacets` and no rows | `api_competitions_summary` (shares `directory_rows` and `directory_aggregates` with the list) |
| Public → ingest-api | inbound, token | tracking change `{ competitionId, state }`; the reply is the listing as stored | `api_set_tracking` |
| Backoffice → ingest-api | inbound, needs authority | review `action` + `overrides` | `api_review_competition` |
| Browser → ingest-api / read-api (account data) | inbound, token | `GET /api/me/export`, `POST /api/me/delete {confirmEmail}`; `userId` from the token; rate limited; admins cannot delete | `api_export_my_data`, `api_delete_account` |
| Browser → read-api / ingest-api | inbound, token | `Authorization: Bearer <Supabase JWT>`; `userId` comes from the token, never the body; admin routes also need an `ADMIN_EMAILS` match | `workers/src/auth.ts`, `GET /api/me` |

Only the cross-tier hop needs versioning and stability. Everything else stays inside one deploy and can change freely.

---

## 9. Decisions the split forces

1. **Embeddings must be computed locally.** A hosted ingest-api cannot reach `127.0.0.1:1234`, so the vector rides with the draft. ingest-api re-checks 768 dimensions rather than trusting it.
2. **ingest-api is the only writer.** That is what makes a hosted database safe: every write is validated, hashed and forced to `PENDING`, so an extracted extension token cannot publish.
3. **Extension auth is a per-install identifier, not a secret.** MV3 bundles are readable. Rate-limit it; do not give it authority.
4. **Durability moves to the boundary.** A capture-api restart loses job status but not rows or queued drafts. Once a network hop exists, a failed push loses the draft — capture-api holds an outbox (section 11) and retries idempotently (Tier 1 answers `duplicate`).
5. **The host must support both things this project depends on:** `pgvector` with 768-dim columns, and the `api_*` SQL functions callable as JSON RPC. A host that only offers REST table access forces the `db.ts` bridge to be replaced with a real query layer first, which reshapes ingest-api.
6. **CORS and `host_permissions` grow a second origin.** The manifest allows `127.0.0.1:3100` and `localhost:3100` (capture-api only); only capture-api accepts `chrome-extension://` origins.
7. **Offline becomes a visible state.** With a hosted data tier, "capture with no network" needs an answer: queue and flush, or fail loudly in the panel.

---

## 10. Ports and process map

| Process | Port | Tier | Survives restart? |
| --- | --- | --- | --- |
| capture-api | 3100 | local | entry jobs no; captured pages yes (spool), queued drafts yes (outbox) |
| ingest-api | 3200 local / hosted URL | data | yes |
| read-api | 3300 local / hosted URL | data | yes |
| LM Studio | 1234 | local | n/a |
| Postgres | 54322 (Supabase local), or hosted | data | yes |
| comperflow-public | 4200 | client | n/a |
| comperflow-backoffice | 4300 | client | n/a |
---
## 11. Decisions taken locally
1. **Three separate processes.** The only-writer rule is enforced by process and by code: each service builds its function caller from its own allowlist, so read-api cannot call a write function.
2. **The outbox is a directory of JSON files** (`OUTBOX_DIR`, default `<repo>/.data/outbox`, git-ignored), one file per draft, written atomically. capture-api must hold no database connection, and `node:sqlite` is not unflagged on the `engines` floor (Node 22.12).
3. **Outbox key = `draftOutboxKey(draft)`** (`libs/ingest-core`): SHA-256 hex of the canonical draft URL. It names the outbox file and is not sent over HTTP; there is no `Idempotency-Key` header. Re-enqueueing the same key replaces the waiting entry, and a retried delivery is safe because Tier 1 answers `duplicate`. Capture drops listings whose URL does not canonicalize before they reach the outbox, so the key always exists.
4. **Retries.** Network error, 5xx, 401, 403, 408, 429 retry with backoff (5 s doubling to 5 min). 400, 409, 413, 422 are permanent: the file is renamed `*.dead.json` and kept. The extension sees decision `queued` for a draft in the outbox.
5. **Service key.** `INGEST_SERVICE_KEY`, header `x-service-key`, compared with `timingSafeEqual`. Unset on ingest-api means `503 service_key_unconfigured`; wrong or missing is `401`. `npm run dev` generates one when none is set.
6. **ingest-api forwards only `source`, `sourceId`, `draft`, `embedding` and an optional `forum`.** Draft keys are an allow-list of `ExtractedCompetitionDraft` fields; `status` or any unknown key is dropped, so no client field reaches `api_ingest_competition`; the listing is always `PENDING`. `api_ingest_competition` links the forum thread and fills gaps on a matched listing inside the same call (one transaction); there is no `/api/ingest/forum-source` route.
6a. **Terms enrichment runs the same for direct and queued drafts.** `enrichDraftFromTerms` (`workers/src/capture.ts`) decides whether to read a draft's terms; capture calls it after ingest, and the outbox flusher calls it from `onDelivered` after a flushed delivery (best effort, failures are logged).
6b. **Captures are spooled, not processed on the request.** `POST /api/extension/capture` writes one file and answers `202`, so a burst of tabs cannot exhaust memory and the model sees one capture per free `LLM_CONCURRENCY` slot. The worker lives inside capture-api: it needs the providers, ingest client, terms enricher and outbox submitter capture-api already builds, and a separate process would rebuild them and race on the same directory. The cost is that the extension no longer gets the result; the `capture_reports` table and the backoffice Captures view replace it. Name is `<eligible-at>.<url hash>.<captureId>.json`, so order, retry time and duplicate detection need only a directory listing.
6c. **Duplicates: newest wins among `pending/` only.** A page captured twice before the worker reached it is the same work and the later text is fresher, so the older file and report row are removed. Anything already processing, done or failed is left alone, because a re-capture after a failure is a deliberate retry; tier 1 to 3 dedup at ingest still prevents duplicate listings.
7. **Same-origin dev proxy.** `apps/proxy.conf.cjs` routes by path (`READ_API_URL`, `INGEST_API_URL`, `CAPTURE_API_URL`), so the apps keep relative URLs.
