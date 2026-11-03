-- Comp-Pulse relational schema
-- PostgreSQL 17 + pgvector. Applied by `npm run db:apply`.
-- All statements are idempotent so the file can be re-run against a live volume.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  CREATE TYPE competition_status AS ENUM ('pending', 'live', 'rejected', 'archived');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE tracking_state AS ENUM ('neutral', 'entered', 'ignored');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS promoters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_norm text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS competitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  title_norm text NOT NULL DEFAULT '',
  promoter_id uuid REFERENCES promoters (id) ON DELETE SET NULL,
  description text NOT NULL DEFAULT '',
  url text NOT NULL,
  canonical_url text NOT NULL,
  url_hash char(64) NOT NULL UNIQUE,
  end_date date,
  category text NOT NULL DEFAULT 'other'
    CHECK (category IN ('cash', 'cars', 'holidays', 'tech', 'gaming', 'food-drink',
                        'vouchers', 'tickets', 'home-garden', 'family', 'other')),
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

-- Tier 2: one active listing per promoter/end-date combination. REJECTED and
-- ARCHIVED rows are allowed to collide so a moderator can always reject a
-- duplicate without fighting a constraint.
CREATE UNIQUE INDEX IF NOT EXISTS competitions_promoter_end_date_key
  ON competitions (promoter_id, end_date)
  WHERE status IN ('pending', 'live') AND end_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS competitions_status_end_date_idx
  ON competitions (status, end_date);
CREATE INDEX IF NOT EXISTS competitions_title_trgm_idx
  ON competitions USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS competitions_embedding_idx
  ON competitions USING hnsw (embedding vector_cosine_ops);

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

CREATE TABLE IF NOT EXISTS competition_tracking (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  state tracking_state NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, competition_id)
);

CREATE TABLE IF NOT EXISTS dedup_events (
  id bigserial PRIMARY KEY,
  source_id text,
  incoming_url text NOT NULL,
  canonical_url text NOT NULL,
  url_hash char(64) NOT NULL,
  tier smallint CHECK (tier IN (1, 2, 3)),
  decision text NOT NULL CHECK (decision IN ('inserted', 'merged', 'duplicate')),
  competition_id uuid REFERENCES competitions (id) ON DELETE SET NULL,
  similarity numeric(5, 4),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dedup_events_created_idx ON dedup_events (created_at DESC);
CREATE INDEX IF NOT EXISTS dedup_events_competition_idx ON dedup_events (competition_id);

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

-- Public read model used by health checks and external consumers.
CREATE OR REPLACE VIEW v_live_competitions AS
SELECT
  c.id,
  c.title,
  p.name AS promoter,
  c.category,
  c.end_date,
  c.prize_value,
  (c.end_date - current_date) AS days_remaining,
  c.canonical_url,
  c.source,
  c.published_at
FROM competitions c
LEFT JOIN promoters p ON p.id = c.promoter_id
WHERE c.status = 'live'
  AND (c.end_date IS NULL OR c.end_date >= current_date);
