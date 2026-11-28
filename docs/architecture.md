# Comp-Pulse Architecture

**Status.** Sections 1 to 4, 8, 9 and 10 describe the target design. It is not built yet: today one process (the workers API on :3000) does the capture, ingest and read jobs, and calls the database directly. Section 5 shows what runs now. Not yet built: capture-api on :3100, ingest-api, read-api and the outbox. JWT auth is built for the single API (section 5, auth flow); the extension routes stay open. Ingest decisions, dedup tiers and the listing lifecycle are already implemented.

One diagram per flow, so each reads in a single direction. Overview first, then capture, entry, reads/review, today's wiring, and the listing lifecycle.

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

The extension posts a raw page; Tier 1 turns it into validated drafts; Tier 2 writes them. One model call does classification and extraction together.

```mermaid
flowchart TB
  EXT["Extension worker · background.ts<br/>sends url · title<br/>text ≤60k, no html"]
  CAPI["capture-api :3100 · api.ts<br/>CORS · body caps · error codes<br/>answers 202 + jobId<br/>jobs.ts holds status in memory"]
  CLASS["capture.ts · ONE model call<br/>text ≤60k, fenced as data<br/>chat role, gemma-3-27b<br/>PAGE_ANALYSIS_SCHEMA constrains it<br/>returns pageType + listings<br/>each with prize, dates, labels (or other<br/>plus a suggested label), type,<br/>promoter, draw date, age, entry requirements,<br/>entryQuestions list (max 10)<br/>then terms enrichment (safe-fetch.ts, terms.ts)<br/>fills only empty fields"]
  PARSE["parsePageAnalysis()<br/>drops invalid items, never coerces<br/>dedupes by canonical URL<br/>per draft: embeds title → 768-dim<br/>via nomic-embed-text"]
  IAPI["ingest-api · POST /ingest/drafts<br/>validates against shared-models<br/>forces status PENDING<br/>no route can publish"]
  DB[("Postgres · api_ingest_competition<br/>Tier 1 canonical URL hash<br/>Tier 2 promoter + end_date<br/>Tier 3 cosine similarity ≥ 85%<br/>tier 2 and 3 skip a listing whose<br/>entry type is known and different<br/>questions stored in competition_questions,<br/>gap-fill matches by question text<br/>→ inserted · merged · duplicate")]

  EXT -->|"1. raw page"| CAPI
  CAPI -->|"2. capturePage()"| CLASS
  CLASS -->|"3. prompt + json_schema"| PARSE
  PARSE -->|"4. draft + vector"| IAPI
  IAPI -->|"5. SELECT fn(jsonb)"| DB

  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef data fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class CAPI,CLASS,PARSE local
  class IAPI data
  class DB store
```

One edge, one responsibility. The model call, the schema and the parser are deliberately separate boxes because they fail differently: a model timeout, a schema violation and a malformed draft each surfaces at a different point. The extension polls `GET /jobs/:id` for the assembled per-draft decisions; nothing in the pipeline reports back through the diagram.

---

## 3. Entry path

Never writes a competition row. It fills a form in a real Chrome and stops.

```mermaid
flowchart TB
  EXT["Extension worker<br/>POST /enter<br/>url + competitionId?"]
  CAPI["capture-api<br/>api_get_competition<br/>reads stored entryQuestions<br/>answers 202 + jobId"]
  AGENT["entry.ts agent<br/>max 20 steps<br/>allowSubmit = false<br/>refuses submit controls<br/>pool of ENTRY_* values only"]
  CHROME["Chrome · glassbox over CDP<br/>snapshot of ≤60 elements<br/>each tagged cp-agent-N"]
  MODEL["agent role<br/>qwen3.5-122b-a10b<br/>one action per step:<br/>fill · select · click<br/>done · refuse"]
  RESULT["result + full transcript<br/>ready-to-submit · blocked<br/>no-form · failed<br/>nothing is submitted"]

  EXT -->|"1."| CAPI
  CAPI -->|"2."| AGENT
  AGENT -->|"3. snapshot, then execute"| CHROME
  CHROME -->|"4. page state"| AGENT
  AGENT -->|"5. ask for one action"| MODEL
  MODEL -->|"6. action + cp-agent id"| AGENT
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

The agent prompt numbers each question with its known answer and labels tie-breakers; an answer is used only for its own question. Refusals are the safety contract: a submit-like control, login wall, CAPTCHA, age gate, or a required field with no `ENTRY_*` value all end the run as `blocked`. The model picks a tagged `cp-agent-N` id, never a selector.

---

## 4. Read and review paths

The public app only ever reads. Only the backoffice crosses into the write API.

```mermaid
flowchart LR
  PUB["Public PWA :4200"] -->|"list · detail<br/>tracking · comments"| RAPI
  BO["Backoffice :4300"] -->|"pending queue"| RAPI
  BO -->|"approve · reject · archive<br/>reopen · save · delete"| IAPI
  RAPI["read-api<br/>POST /competitions/list<br/>GET /competitions/:id"] --> BRIDGE
  IAPI["ingest-api<br/>POST /review/action<br/>POST /review/delete"] --> BRIDGE
  BRIDGE["db.ts bridge<br/>14 api_* functions<br/>JSON in / JSON out"] --> DB
  DB[("Postgres + pgvector<br/>v_live_competitions")]

  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef data fill:#fef3c7,stroke:#d97706,color:#78350f
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  class PUB,BO client
  class RAPI,IAPI data
  class BRIDGE,DB store
```

Tracking is stored per user per competition; `neutral` deletes the row so a listing returns to a genuinely unselected state. Approving does not require an end date.

---

## 5. Today's wiring

One process does all three jobs, which is why `npm run api` needs Postgres up and LM Studio running on the same machine.

```mermaid
flowchart TB
  EXT["Extension"] -->|"/api/extension/capture<br/>/api/extension/enter<br/>/api/extension/jobs/:id"| API
  PUB["Public :4200"] -->|"/api/config<br/>/api/competitions/list<br/>/api/tracking · /api/comments<br/>/api/me · Bearer token"| API
  BO["Backoffice :4300"] -->|"/api/config · /api/me<br/>/api/review/*<br/>/api/stats · Bearer token"| API
  API["workers API :3000<br/>api.ts · 18 routes<br/>all tiers in one process"] -->|"job"| JOBS["jobs.ts"]
  JOBS --> CAP["capture.ts"]
  CAP --> LLM["llm.ts"]
  API --> ENTRY["entry.ts"]
  ENTRY --> LLM
  LLM --> LMS["LM Studio :1234"]
  ENTRY --> CHROME["Chrome window"]
  CAP --> BRIDGE["db.ts"]
  API --> BRIDGE
  BRIDGE --> DB[("Postgres :54322<br/>Supabase local")]

  classDef client fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
  classDef local fill:#dcfce7,stroke:#16a34a,color:#14532d
  classDef store fill:#f1f5f9,stroke:#475569,color:#0f172a
  classDef model fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
  class EXT,PUB,BO client
  class API,JOBS,CAP,ENTRY,LLM,BRIDGE local
  class DB store
  class LMS model
```

The single `API` box is the problem the split solves: extension writes, public reads and admin writes share one process, one CORS list and one trust story.

### Auth flow

The apps sign in directly with GoTrue and send the resulting JWT to the API. The API never sees a password.

```mermaid
sequenceDiagram
  participant B as Browser app
  participant G as GoTrue :54321
  participant A as workers API :3000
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

Extension routes skip this flow and stay open.

#### Account export and deletion
`GET /api/me/export` and `POST /api/me/delete` use the same token check, then a per-user rate limit (in memory, 5 per 10 minutes per route, `429 rate_limited`), then one `api_*` function with `userId` from the token.

```mermaid
sequenceDiagram
  participant B as Account page
  participant A as workers API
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
  pending --> live : approve, needs end_date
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
| Extension panel | `apps/comp-pulse-extension/src/content.ts` | Shadow-DOM UI, two buttons, status line, log; `popup.ts` toggles it per site | `background.ts` via messages | Panel gone; page unaffected |
| Extension worker | `background.ts`, `config.ts`, `manifest.json` | All network calls, `API_BASE`, host permissions | capture-api | "Could not reach Comp-Pulse" |
| capture-api | `workers/src/api.ts` (`node:http`, no framework) | Routing, CORS, body caps, 202 + job id, error codes | jobs, LLM, ingest-api | No capture or entry at all |
| Job registry | `workers/src/jobs.ts` | Status snapshots, background execution | in-process only | Job status lost; rows already written survive |
| Terms reader | `workers/src/terms.ts`, `safe-fetch.ts`, `terms-text.ts` | SSRF-safe fetch of a terms link and one model call for dates and details. Capture uses it to fill empty fields; `POST /api/review/read-terms` uses it for suggestions only | LLM, public web | Terms not read; capture still succeeds |
| Classifier | `workers/src/capture.ts` | Page type, draft extraction, per-draft error isolation | LLM, ingest-api | Capture fails per page, not per batch |
| Schema | `PAGE_ANALYSIS_SCHEMA` in `capture.ts` | Constrains the model grammar; 14 label slugs, `suggestedLabel` | — | Model could invent labels or dates |
| Parser | `parsePageAnalysis()` | Drops bad items, dedupes by canonical URL, counts `skipped` | — | — |
| Embedding step | `llm.embed()` | 768-dim vector for the Tier-3 fingerprint | LM Studio `/v1/embeddings` | Draft stored without fingerprint, warning logged |
| Entry agent | `workers/src/entry.ts` | 20-step loop, submit refusal, `blocked` / `no-form` outcomes | Chrome via CDP, agent-role LLM | Entry attempt fails, nothing written |
| LLM factory | `workers/src/llm.ts` | Role → model mapping, provider switch | LM Studio or Ollama | API starts, extension routes answer `503 llm_unavailable` |
| ingest-api | not built (target) | Auth, validation, status forcing, write surface | db.ts | Captures queue but do not land |
| read-api | not built (target), or a route group | Public queries, cache headers, no write surface | db.ts | Directory and tracking down; capture still works |
| Bridge | `workers/src/db.ts` | `SELECT fn($1::jsonb)`, 15-function allowlist | Postgres | Every data route 5xx |
| Postgres | `database/` | Dedup funnel, constraints, status rules | — | Everything data-side down |

---

## 8. Boundary contract

| Hop | Direction | Payload | Defined by |
| --- | --- | --- | --- |
| Extension → capture-api | inbound, untrusted | `url`, `title`, `text` ≤60k, optional `html` (≤400k, unused), 2 MB body cap | `CaptureRequest` |
| capture-api → model | outbound | page text ≤60k fenced as data, `json_schema`, temp 0.1 | `buildPageAnalysisPrompt()` |
| capture-api → ingest-api | **cross-tier** | `IngestCompetitionPayload[]` + `embedding: number[768]` + `source` | `libs/shared-models/models/ingestion.ts` |
| ingest-api → Postgres | outbound | one `api_*` function, single `jsonb` argument | `supabase/migrations/` (newest definition wins) |
| Public → read-api | inbound | list query (`search`, `label`, `trackingState`, `sort`, `sortDirection`, `limit`) | `api_list_competitions` |
| Backoffice → ingest-api | inbound, needs authority | review `action` + `overrides` | `api_review_competition` |
| Browser → API (account data) | inbound, token | `GET /api/me/export`, `POST /api/me/delete {confirmEmail}`; `userId` from the token; rate limited; admins cannot delete | `api_export_my_data`, `api_delete_account` |
| Browser → API | inbound, token | `Authorization: Bearer <Supabase JWT>`; `userId` comes from the token, never the body; admin routes also need an `ADMIN_EMAILS` match | `workers/src/auth.ts`, `GET /api/me` |

Only the cross-tier hop needs versioning and stability. Everything else stays inside one deploy and can change freely.

---

## 9. Decisions the split forces

1. **Embeddings must be computed locally.** A hosted ingest-api cannot reach `127.0.0.1:1234`, so the vector rides with the draft. ingest-api re-checks 768 dimensions rather than trusting it.
2. **ingest-api is the only writer.** That is what makes a hosted database safe: every write is validated, hashed and forced to `PENDING`, so an extracted extension token cannot publish.
3. **Extension auth is a per-install identifier, not a secret.** MV3 bundles are readable. Rate-limit it; do not give it authority.
4. **Durability moves to the boundary.** Today a restart loses job status but not rows. Once a network hop exists, a failed push loses the draft — Tier 1 needs an outbox (SQLite or a table) and idempotent retries keyed on `url_sha256`.
5. **The host must support both things this project depends on:** `pgvector` with 768-dim columns, and the `api_*` SQL functions callable as JSON RPC. A host that only offers REST table access forces the `db.ts` bridge to be replaced with a real query layer first, which reshapes ingest-api.
6. **CORS and `host_permissions` grow a second origin.** The manifest currently allows only `127.0.0.1:3000` and `localhost:3000`.
7. **Offline becomes a visible state.** With a hosted data tier, "capture with no network" needs an answer: queue and flush, or fail loudly in the panel.

---

## 10. Ports and process map

| Process | Port | Tier | Survives restart? |
| --- | --- | --- | --- |
| capture-api | 3100 (3000 today) | local | jobs no, queued drafts yes (outbox) |
| ingest-api | 3200 local / hosted URL | data | yes |
| read-api | hosted URL | data | yes |
| LM Studio | 1234 | local | n/a |
| Postgres | 54322 (Supabase local), or hosted | data | yes |
| comp-pulse-public | 4200 | client | n/a |
| comp-pulse-backoffice | 4300 | client | n/a |
