-- =============================================================================
-- Comp-Pulse relational schema (migration 1 of 4)
-- =============================================================================
-- WHAT: every extension, enum, table, index, trigger and view the app stores
--       data in. It contains no business logic; that lives in the next
--       migrations (20250101000100_functions.sql, 20250101000200_promoter_tier2.sql,
--       20250101000300_listing_details.sql).
-- HOW IT RUNS:
--   * `npm run db:reset` (supabase db reset) applies it to the local Supabase
--     Postgres (port 54322) and then runs supabase/seed.sql.
--   * `npm run db:apply` applies the same file to the isolated
--     `comp_pulse_test` database used by `npm run test:db`.
--   * Never edit an applied migration for a real change. Add a new one with
--     `supabase migration new <name>`.
-- All statements are idempotent (IF NOT EXISTS / DO blocks) so re-running the
-- file against an existing database is safe.
-- NOTE: `users` is a standalone table today. When Supabase Auth is wired in,
-- users.id should match auth.users.id so a signed-in Google user maps to a row.
-- =============================================================================

-- vector: pgvector, stores the 768-dim title embeddings used for Tier-3 dedup.
-- pg_trgm: trigram index for fast fuzzy title search.
-- pgcrypto: digest() for the SHA-256 URL hash.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Listing lifecycle. AI ingestion only ever creates 'pending'; only the review
-- function (api_review_competition) can move a row to 'live'.
DO $$
BEGIN
  CREATE TYPE competition_status AS ENUM ('pending', 'live', 'rejected', 'archived');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- Per-user tracking state. 'neutral' is never stored (see api_set_tracking), it
-- is the absence of a row.
DO $$
BEGIN
  CREATE TYPE tracking_state AS ENUM ('neutral', 'entered', 'ignored');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- 1. Users: people who track and comment. Today a single demo user is seeded;
-- the public app passes its id as `userId` to the api_* functions.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Labels: browse categories, seeded in seed.sql. (e.g. Cash, Cars, Holidays, Tech, Gaming, Vouchers). A competition
-- can carry several, so the catalogue is related through competition_labels.
DO $$
BEGIN
  IF to_regclass('public.prize_categories') IS NOT NULL
     AND to_regclass('public.labels') IS NULL THEN
    ALTER TABLE prize_categories RENAME TO labels;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  icon text,
  display_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

DROP INDEX IF EXISTS prize_categories_order_idx;
CREATE INDEX IF NOT EXISTS labels_order_idx ON labels (display_order, name);

-- 3. Competition Types: how you enter. (e.g. Simple Web Form, Gleam, Rafflecopter, Facebook, Instagram)
CREATE TABLE IF NOT EXISTS competition_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Forums: sites where listings are discovered. Upserted by slug via
-- api_attach_forum_source. (e.g. MoneySavingExpert, Loquax, HotUKDeals)
CREATE TABLE IF NOT EXISTS forums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  base_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Competitions: the master listing, one row per real-world competition.
--   url_hash       SHA-256 of the canonical URL (Tier-1 dedup, UNIQUE).
--   title_norm     lowercased, punctuation-stripped title for matching.
--   embedding      768-dim vector of the title (Tier-3 semantic dedup), HNSW
--                  indexed below for cosine-distance search.
--   status         lifecycle, see competition_status.
--   source         who created the row (e.g. 'extension', 'manual').
--   published_at   set the first time a row is approved to 'live'.
CREATE TABLE IF NOT EXISTS competitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  title_norm text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  url text NOT NULL,
  canonical_url text NOT NULL,
  url_hash char(64) NOT NULL UNIQUE,
  end_date date,
  competition_type_id uuid REFERENCES competition_types (id) ON DELETE SET NULL,
  entry_frequency text
    CHECK (entry_frequency IS NULL OR entry_frequency IN ('one-off', 'daily', 'weekly', 'monthly', 'instant')),
  prize_value numeric(12, 2) CHECK (prize_value IS NULL OR prize_value >= 0),
  prize_description text,
  entry_question text,
  entry_answer text,
  embedding vector(768),
  status competition_status NOT NULL DEFAULT 'pending',
  source text NOT NULL DEFAULT 'manual',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX IF NOT EXISTS competitions_status_end_date_idx
  ON competitions (status, end_date);
CREATE INDEX IF NOT EXISTS competitions_title_trgm_idx
  ON competitions USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS competitions_embedding_idx
  ON competitions USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS competitions_type_idx
  ON competitions (competition_type_id);

-- 5b. Labels attached to a competition (many-to-many)
CREATE TABLE IF NOT EXISTS competition_labels (
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competition_id, label_id)
);

CREATE INDEX IF NOT EXISTS competition_labels_label_idx
  ON competition_labels (label_id, competition_id);

-- One-off upgrade path for databases created before labels were many-to-many.
-- On a fresh database the column does not exist and this block does nothing.
-- Existing volumes still carry the old single category; fold it into the join
-- table before the column goes away.
DROP VIEW IF EXISTS v_live_competitions;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competitions'
      AND column_name = 'category_id'
  ) THEN
    INSERT INTO competition_labels (competition_id, label_id)
    SELECT id, category_id FROM competitions WHERE category_id IS NOT NULL
    ON CONFLICT DO NOTHING;

    ALTER TABLE competitions DROP COLUMN category_id;
  END IF;
END
$$;

-- 6. Forum sources: join between a listing and each forum thread that mentioned it.
-- (where competitions were found; one comp can be on multiple forums)
CREATE TABLE IF NOT EXISTS competition_forums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  forum_id uuid NOT NULL REFERENCES forums (id) ON DELETE CASCADE,
  thread_url text NOT NULL,
  thread_title text,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (competition_id, forum_id, thread_url)
);

CREATE INDEX IF NOT EXISTS competition_forums_competition_idx
  ON competition_forums (competition_id, discovered_at DESC);
CREATE INDEX IF NOT EXISTS competition_forums_forum_idx
  ON competition_forums (forum_id);

-- Alternative entry URLs / mirrors. When ingest recognises a duplicate (Tier 1
-- or Tier 3) the new URL is stored here instead of creating a second listing.
CREATE TABLE IF NOT EXISTS competition_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  url text NOT NULL,
  canonical_url text NOT NULL,
  url_hash char(64) NOT NULL UNIQUE,
  source text NOT NULL,
  discovered_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS competition_channels_competition_idx
  ON competition_channels (competition_id, discovered_at DESC);

-- 7. User comments: one table, replies point at parent_id. ( and discussion threads (supports nested replies via parent_id)
CREATE TABLE IF NOT EXISTS competition_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  parent_id uuid REFERENCES competition_comments (id) ON DELETE CASCADE,
  content text NOT NULL CHECK (length(btrim(content)) > 0),
  is_pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS competition_comments_comp_idx
  ON competition_comments (competition_id, created_at ASC);
CREATE INDEX IF NOT EXISTS competition_comments_parent_idx
  ON competition_comments (parent_id);
CREATE INDEX IF NOT EXISTS competition_comments_user_idx
  ON competition_comments (user_id);

-- 8. Tri-state tracking: one row per (user, competition). 'neutral' is represented
-- by deleting the row, which is what lets a user fully undo a selection.
CREATE TABLE IF NOT EXISTS competition_tracking (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  state tracking_state NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, competition_id)
);

-- Trigger function that stamps updated_at on every UPDATE of the tables below.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS competitions_set_updated_at ON competitions;
CREATE TRIGGER competitions_set_updated_at
  BEFORE UPDATE ON competitions
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS competition_comments_set_updated_at ON competition_comments;
CREATE TRIGGER competition_comments_set_updated_at
  BEFORE UPDATE ON competition_comments
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- Public read model: only live, un-ended listings. Handy for ad-hoc queries and
-- Studio; the app itself goes through api_list_competitions, which applies the
-- same live/not-ended rule.
CREATE OR REPLACE VIEW v_live_competitions AS
SELECT
  c.id,
  c.title,
  (SELECT array_agg(lbl.slug ORDER BY lbl.display_order, lbl.slug)
     FROM competition_labels cl
     JOIN labels lbl ON lbl.id = cl.label_id
    WHERE cl.competition_id = c.id) AS labels,
  ct.slug AS type_slug,
  ct.name AS type_name,
  c.end_date,
  c.prize_value,
  (c.end_date - current_date) AS days_remaining,
  c.canonical_url,
  c.source,
  c.published_at
FROM competitions c
LEFT JOIN competition_types ct ON ct.id = c.competition_type_id
WHERE c.status = 'live'
  AND (c.end_date IS NULL OR c.end_date >= current_date);
