-- =============================================================================
-- Comp-Pulse database API (migration 2 of 4)
-- =============================================================================
-- WHAT: all business logic, as Postgres functions. Two kinds:
--   * helpers (canonicalize_url, url_sha256, competition_title_key,
--     competition_json, append_channel): not callable from the app.
--   * api_* functions: one per application endpoint. Each takes a single jsonb
--     argument and returns jsonb.
-- HOW THEY ARE CALLED: workers/src/db.ts runs `SELECT api_xxx($1::jsonb)` and
--   only for the names in its SQL_FUNCTIONS allowlist. The HTTP layer
--   (workers/src/api.ts) validates input and maps one route to one function;
--   it contains no SQL of its own.
-- ERRORS: bad input raises SQLSTATE 22023 (invalid parameter); a duplicate URL on
--   review edit raises 23505. The API layer turns these into 4xx responses.
-- CAUTION: the api_* functions do not check who the caller is. Authorisation
--   (who may review, who is `userId`) must be enforced by the layer in front.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Tier 1 primitives
-- ---------------------------------------------------------------------------

-- List of query-string keys that identify a visitor or campaign rather than a
-- page. They are stripped when a URL is canonicalised.
CREATE OR REPLACE FUNCTION tracking_query_params()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ARRAY[
    'fbclid', 'gclid', 'gclsrc', 'dclid', 'msclkid', 'twclid', 'ttclid', 'yclid',
    'igshid', 'epik', 'srsltid', 'mc_cid', 'mc_eid', 'ref', 'ref_src', 'referral',
    'referrer', 'affiliate', 'affiliate_id', 'aff_id', 'aff', 'source', 'src',
    'campaign', 'campaign_id', 'cmpid', 'pk_campaign', 'pk_kwd', 'mtm_campaign',
    'mtm_source', 'mtm_medium', 'vero_id', 'vero_conv', 'oly_enc_id', 'rb_clickid',
    'wickedid', 'irclickid', 'trk', 'trkcampaign', 's_cid', 'at_medium',
    'at_campaign', 'intcmp', 'ito', 'ecid', '_ga', '_gl'
  ];
$$;

-- canonicalize_url(raw): reduce a URL to one stable form so the same page always
-- hashes the same. Steps: drop #fragment, require http(s) (default https), lower-
-- case host, strip leading www., drop default ports (80/443), collapse repeated
-- slashes, drop trailing slash, remove utm_* and tracking params, sort what is
-- left. Raises 22023 for empty input, non-http(s) schemes or an empty host.
-- Example: HTTPS://www.Acme.com/win/?utm_source=x&b=2&a=1  ->  https://acme.com/win?a=1&b=2
-- Mirrors libs/ingest-core/canonicalize.ts. Keep the two in lockstep: the
-- database owns the hash, the worker needs the same value for local previews.
CREATE OR REPLACE FUNCTION canonicalize_url(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  work text := btrim(coalesce(raw, ''));
  scheme text;
  rest text;
  authority text;
  path_part text;
  query_part text := '';
  host text;
  port text := '';
  out_path text;
  kept text[] := '{}';
  param text;
  key text;
  value text;
  slash_pos int;
  q_pos int;
  hash_pos int;
BEGIN
  IF work = '' THEN
    RAISE EXCEPTION 'Cannot canonicalize an empty URL' USING ERRCODE = '22023';
  END IF;

  hash_pos := position('#' IN work);
  IF hash_pos > 0 THEN
    work := substr(work, 1, hash_pos - 1);
  END IF;

  -- Mirrors the TypeScript guard: only http(s) can identify a listing, so any
  -- other scheme is rejected rather than silently rewritten to https.
  IF work ~* '^[A-Za-z][A-Za-z0-9+.-]*:' THEN
    scheme := lower(split_part(work, ':', 1));
    IF scheme NOT IN ('http', 'https') THEN
      RAISE EXCEPTION 'Unsupported URL protocol: %', scheme USING ERRCODE = '22023';
    END IF;
    rest := substr(work, position(':' IN work) + 1);
    IF left(rest, 2) = '//' THEN
      rest := substr(rest, 3);
    END IF;
  ELSE
    scheme := 'https';
    rest := work;
  END IF;

  q_pos := position('?' IN rest);
  IF q_pos > 0 THEN
    query_part := substr(rest, q_pos + 1);
    rest := substr(rest, 1, q_pos - 1);
  END IF;

  slash_pos := position('/' IN rest);
  IF slash_pos > 0 THEN
    authority := substr(rest, 1, slash_pos - 1);
    path_part := substr(rest, slash_pos);
  ELSE
    authority := rest;
    path_part := '/';
  END IF;

  IF position(':' IN authority) > 0 THEN
    host := lower(substr(authority, 1, position(':' IN authority) - 1));
    port := substr(authority, position(':' IN authority) + 1);
    IF (scheme = 'http' AND port = '80') OR (scheme = 'https' AND port = '443') THEN
      port := '';
    END IF;
  ELSE
    host := lower(authority);
  END IF;

  IF host LIKE 'www.%' THEN
    host := substr(host, 5);
  END IF;

  IF host = '' THEN
    RAISE EXCEPTION 'URL has an empty host: %', raw USING ERRCODE = '22023';
  END IF;

  out_path := regexp_replace(path_part, '/+', '/', 'g');
  IF length(out_path) > 1 AND out_path LIKE '%/' THEN
    out_path := substr(out_path, 1, length(out_path) - 1);
  END IF;

  IF query_part <> '' THEN
    FOREACH param IN ARRAY string_to_array(query_part, '&') LOOP
      IF param <> '' THEN
        IF position('=' IN param) > 0 THEN
          key := substr(param, 1, position('=' IN param) - 1);
          value := substr(param, position('=' IN param) + 1);
        ELSE
          key := param;
          value := '';
        END IF;

        IF NOT (
          lower(key) = ANY(tracking_query_params())
          OR lower(key) LIKE 'utm_%'
        ) THEN
          IF value <> '' THEN
            kept := array_append(kept, key || '=' || value);
          ELSE
            kept := array_append(kept, key);
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF array_length(kept, 1) > 0 THEN
    SELECT array_agg(elem ORDER BY elem) INTO kept FROM unnest(kept) AS elem;
  END IF;

  RETURN scheme || '://' || host
    || CASE WHEN port <> '' THEN ':' || port ELSE '' END
    || out_path
    || CASE WHEN array_length(kept, 1) > 0 THEN '?' || array_to_string(kept, '&') ELSE '' END;
END;
$$;

-- url_sha256(raw): hex SHA-256 of canonicalize_url(raw). Stored in
-- competitions.url_hash and competition_channels.url_hash for Tier-1 dedup.
CREATE OR REPLACE FUNCTION url_sha256(raw text)
RETURNS char(64)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT encode(digest(canonicalize_url(raw), 'sha256'), 'hex');
$$;

-- ---------------------------------------------------------------------------
-- Text normalization
-- ---------------------------------------------------------------------------

-- competition_title_key(title): lowercase, punctuation to single spaces, trimmed.
-- Stored in competitions.title_norm.
CREATE OR REPLACE FUNCTION competition_title_key(p_title text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT btrim(regexp_replace(lower(coalesce(p_title, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

-- ---------------------------------------------------------------------------
-- JSON shaping
-- ---------------------------------------------------------------------------

-- competition_json(row, user_id): the single place a competition row becomes the
-- camelCase JSON the apps receive (matches libs/shared-models). Includes the
-- calling user's trackingState ('neutral' when no user or no row) and counts.
-- Every api_* function that returns a listing goes through this.
CREATE OR REPLACE FUNCTION competition_json(c competitions, p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'description', c.description,
    'url', c.url,
    'canonicalUrl', c.canonical_url,
    'endDate', to_char(c.end_date, 'YYYY-MM-DD'),
    'labels', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', lbl.id,
        'slug', lbl.slug,
        'name', lbl.name,
        'icon', lbl.icon,
        'displayOrder', lbl.display_order
      ) ORDER BY lbl.display_order, lbl.slug)
      FROM competition_labels cl
      JOIN labels lbl ON lbl.id = cl.label_id
      WHERE cl.competition_id = c.id
    ), '[]'::jsonb),
    'competitionTypeId', c.competition_type_id,
    'competitionType', (SELECT ct.slug FROM competition_types ct WHERE ct.id = c.competition_type_id),
    'competitionTypeName', (SELECT ct.name FROM competition_types ct WHERE ct.id = c.competition_type_id),
    'entryFrequency', c.entry_frequency,
    'prizeValue', c.prize_value,
    'prizeDescription', c.prize_description,
    'entryQuestion', c.entry_question,
    'entryAnswer', c.entry_answer,
    'status', c.status::text,
    'trackingState', coalesce((
      SELECT t.state::text
      FROM competition_tracking t
      WHERE t.competition_id = c.id AND t.user_id = p_user_id
    ), 'neutral'),
    'channelCount', (SELECT count(*) FROM competition_channels ch WHERE ch.competition_id = c.id),
    'forumCount', (SELECT count(*) FROM competition_forums cf WHERE cf.competition_id = c.id),
    'commentsCount', (SELECT count(*) FROM competition_comments cm WHERE cm.competition_id = c.id),
    'firstSeenAt', c.first_seen_at,
    'updatedAt', c.updated_at,
    'publishedAt', c.published_at
  );
$$;

-- append_channel(competition, url, source): record an extra entry URL on an
-- existing listing. Returns true only if the URL was new (ON CONFLICT on the
-- hash skips repeats) and bumps the listing's updated_at when it was.
CREATE OR REPLACE FUNCTION append_channel(p_competition_id uuid, p_url text, p_source text)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  inserted boolean := false;
BEGIN
  INSERT INTO competition_channels (competition_id, url, canonical_url, url_hash, source)
  VALUES (p_competition_id, p_url, canonicalize_url(p_url), url_sha256(p_url), coalesce(nullif(p_source, ''), 'manual'))
  ON CONFLICT (url_hash) DO NOTHING;

  inserted := FOUND;
  IF inserted THEN
    UPDATE competitions SET updated_at = now() WHERE id = p_competition_id;
  END IF;
  RETURN inserted;
END;
$$;

-- ---------------------------------------------------------------------------
-- Ingestion: URL hash & semantic clustering deduplication
-- ---------------------------------------------------------------------------

-- api_ingest_competition: the only way AI/captured data enters the database.
-- Called by workers (capture.ts / pipeline.ts) for every draft.
-- Input : { draft: { title, url, description?, endDate?, labels?[], competitionType?,
--           entryFrequency?, prizeValue?, prizeDescription?, entryQuestion?,
--           entryAnswer? }, embedding?: number[768], source? }
-- Output: { competitionId, decision, tier, similarity, channelAppended, competition }
-- Decision, in order:
--   1. Tier 1, same canonical URL hash (listing or channel) -> 'duplicate'.
--   2. Tier 3, nearest live/pending listing by cosine similarity >= 0.85
--      (needs `embedding`; must be exactly 768 numbers) -> 'merged', the new URL
--      becomes a channel on the existing listing.
--   3. Otherwise insert -> 'inserted'.
-- New rows are always status 'pending'. Nothing here can publish a listing.
-- NOTE: superseded by migration 20250101000200_promoter_tier2.sql, which adds the
-- promoter + end date tier (tier 2) and renumbers the semantic match to tier 3.
CREATE OR REPLACE FUNCTION api_ingest_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  draft jsonb := coalesce(payload -> 'draft', '{}'::jsonb);
  v_title text := btrim(coalesce(draft ->> 'title', ''));
  v_url text := btrim(coalesce(draft ->> 'url', ''));
  v_comp_type text := nullif(draft ->> 'competitionType', '');
  v_frequency text := nullif(draft ->> 'entryFrequency', '');
  v_source text := coalesce(nullif(payload ->> 'source', ''), 'manual');
  v_end_date date;
  v_prize numeric;
  v_embedding vector(768);
  v_label_slugs text[] := '{}';
  v_comp_type_id uuid;
  v_existing uuid;
  v_id uuid;
  v_similarity numeric;
  v_appended boolean := false;
  v_canonical text;
  v_hash char(64);
BEGIN
  IF v_title = '' THEN
    RAISE EXCEPTION 'draft.title is required' USING ERRCODE = '22023';
  END IF;
  IF v_url = '' THEN
    RAISE EXCEPTION 'draft.url is required' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(draft -> 'labels') = 'array' THEN
    SELECT coalesce(array_agg(DISTINCT value), '{}')
      INTO v_label_slugs
      FROM jsonb_array_elements_text(draft -> 'labels') AS value;
  ELSIF nullif(draft ->> 'category', '') IS NOT NULL THEN
    -- Accepted so an older worker build keeps ingesting during a deploy.
    v_label_slugs := ARRAY[draft ->> 'category'];
  END IF;
  IF coalesce(array_length(v_label_slugs, 1), 0) = 0 THEN
    v_label_slugs := ARRAY['other'];
  END IF;

  IF v_comp_type IS NOT NULL THEN
    SELECT id INTO v_comp_type_id FROM competition_types WHERE slug = v_comp_type LIMIT 1;
  END IF;

  IF v_frequency IS NOT NULL AND v_frequency NOT IN ('one-off', 'daily', 'weekly', 'monthly', 'instant') THEN
    v_frequency := NULL;
  END IF;
  IF nullif(draft ->> 'endDate', '') IS NOT NULL THEN
    v_end_date := (draft ->> 'endDate')::date;
  END IF;
  IF nullif(draft ->> 'prizeValue', '') IS NOT NULL THEN
    v_prize := (draft ->> 'prizeValue')::numeric;
  END IF;

  v_canonical := canonicalize_url(v_url);
  v_hash := url_sha256(v_url);

  -- Tier 1: deterministic canonical URL hash. Checks both listing URLs and the
  -- extra channel URLs, so a known mirror is recognised too.
  SELECT found.id INTO v_existing
  FROM (
    SELECT c.id FROM competitions c WHERE c.url_hash = v_hash
    UNION ALL
    SELECT ch.competition_id FROM competition_channels ch WHERE ch.url_hash = v_hash
  ) AS found
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    v_appended := append_channel(v_existing, v_url, v_source);

    RETURN jsonb_build_object(
      'competitionId', v_existing,
      'decision', 'duplicate',
      'tier', 1,
      'similarity', NULL,
      'channelAppended', v_appended,
      'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_existing)
    );
  END IF;

  -- Semantic clustering on title embeddings. Skipped when the caller sent no
  -- embedding (the listing is then stored without a fingerprint).
  IF jsonb_typeof(payload -> 'embedding') = 'array' THEN
    IF jsonb_array_length(payload -> 'embedding') <> 768 THEN
      RAISE EXCEPTION 'Embedding must have 768 dimensions' USING ERRCODE = '22023';
    END IF;
    SELECT ARRAY(
      SELECT (value #>> '{}')::float8
      FROM jsonb_array_elements(payload -> 'embedding') AS value
    )::vector(768)
    INTO v_embedding;

    SELECT c.id, round((1 - (c.embedding <=> v_embedding))::numeric, 4)
      INTO v_existing, v_similarity
    FROM competitions c
    WHERE c.embedding IS NOT NULL
      AND c.status IN ('pending', 'live')
    ORDER BY c.embedding <=> v_embedding
    LIMIT 1;

    IF v_similarity IS NOT NULL AND v_similarity >= 0.85 THEN
      v_appended := append_channel(v_existing, v_url, v_source);

      RETURN jsonb_build_object(
        'competitionId', v_existing,
        'decision', 'merged',
        'tier', 2,
        'similarity', v_similarity,
        'channelAppended', v_appended,
        'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_existing)
      );
    END IF;

    v_existing := NULL;
  END IF;

  -- No match: create the listing as 'pending' for human review, attach labels
  -- (falling back to 'other'), and record the submitted URL as its first channel.
  INSERT INTO competitions (
    title, title_norm, description, url, canonical_url, url_hash,
    end_date, competition_type_id, entry_frequency,
    prize_value, prize_description, entry_question, entry_answer, embedding,
    status, source
  )
  VALUES (
    v_title, competition_title_key(v_title),
    coalesce(draft ->> 'description', ''), v_url, v_canonical, v_hash,
    v_end_date, v_comp_type_id, v_frequency, v_prize,
    nullif(draft ->> 'prizeDescription', ''),
    nullif(draft ->> 'entryQuestion', ''),
    nullif(draft ->> 'entryAnswer', ''),
    v_embedding, 'pending', v_source
  )
  RETURNING id INTO v_id;

  INSERT INTO competition_labels (competition_id, label_id)
  SELECT v_id, lbl.id
  FROM labels lbl
  WHERE lbl.slug = ANY(v_label_slugs)
  ON CONFLICT DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM competition_labels WHERE competition_id = v_id) THEN
    INSERT INTO competition_labels (competition_id, label_id)
    SELECT v_id, lbl.id FROM labels lbl WHERE lbl.slug = 'other'
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO competition_channels (competition_id, url, canonical_url, url_hash, source)
  VALUES (v_id, v_url, v_canonical, v_hash, v_source)
  ON CONFLICT (url_hash) DO NOTHING;

  RETURN jsonb_build_object(
    'competitionId', v_id,
    'decision', 'inserted',
    'tier', NULL,
    'similarity', NULL,
    'channelAppended', false,
    'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_id)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Forum sources
-- ---------------------------------------------------------------------------

-- Links a captured listing back to the forum thread it was found on. The forum
-- row is upserted by slug so a new forum needs no manual seeding.
-- Input : { competitionId, forumSlug, forumName, threadUrl, threadTitle?, forumBaseUrl? }
-- Output: { competitionId, forumId, threadUrl }
CREATE OR REPLACE FUNCTION api_attach_forum_source(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_competition uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_slug text := lower(btrim(coalesce(payload ->> 'forumSlug', '')));
  v_name text := btrim(coalesce(payload ->> 'forumName', ''));
  v_thread text := btrim(coalesce(payload ->> 'threadUrl', ''));
  v_title text := nullif(btrim(coalesce(payload ->> 'threadTitle', '')), '');
  v_forum uuid;
BEGIN
  IF v_competition IS NULL OR NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_competition) THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;
  IF v_slug = '' OR v_name = '' THEN
    RAISE EXCEPTION 'forumSlug and forumName are required' USING ERRCODE = '22023';
  END IF;
  IF v_thread = '' THEN
    RAISE EXCEPTION 'threadUrl is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO forums (slug, name, base_url)
  VALUES (v_slug, v_name, nullif(payload ->> 'forumBaseUrl', ''))
  ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
  RETURNING id INTO v_forum;

  INSERT INTO competition_forums (competition_id, forum_id, thread_url, thread_title)
  VALUES (v_competition, v_forum, v_thread, v_title)
  ON CONFLICT (competition_id, forum_id, thread_url) DO NOTHING;

  RETURN jsonb_build_object(
    'competitionId', v_competition,
    'forumId', v_forum,
    'threadUrl', v_thread
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Public directory
-- ---------------------------------------------------------------------------

-- api_list_competitions: the public directory query (public app, :4200).
-- Input : { userId?, search?, label?, competitionType?, trackingState?,
--           sort?: ending-soon|newest|prize-value|title, includeEnded?,
--           limit? (1-500, default 100), offset? }
-- Output: { items[], total, counts{all,neutral,entered,ignored}, labelFacets[] }
-- Only status 'live' rows are ever returned. `counts` and `labelFacets` ignore
-- the tracking and label filters respectively so the UI tabs keep stable totals.
CREATE OR REPLACE FUNCTION api_list_competitions(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_search text := btrim(coalesce(payload ->> 'search', ''));
  v_label text := coalesce(nullif(payload ->> 'label', ''), nullif(payload ->> 'category', ''), 'all');
  v_type text := coalesce(nullif(payload ->> 'competitionType', ''), 'all');
  v_tracking text := coalesce(nullif(payload ->> 'trackingState', ''), 'all');
  v_sort text := coalesce(nullif(payload ->> 'sort', ''), 'ending-soon');
  v_include_ended boolean := coalesce((payload ->> 'includeEnded')::boolean, false);
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 100), 1), 500);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
  result jsonb;
BEGIN
  IF v_sort NOT IN ('ending-soon', 'newest', 'prize-value', 'title') THEN
    v_sort := 'ending-soon';
  END IF;

  WITH live AS (
    SELECT c.*
    FROM competitions c
    WHERE c.status = 'live'
  ),
  candidates AS (
    SELECT l.*
    FROM live l
    LEFT JOIN competition_types ct ON ct.id = l.competition_type_id
    WHERE (v_search = ''
           OR l.title ILIKE '%' || v_search || '%'
           OR l.description ILIKE '%' || v_search || '%')
      AND (v_type = 'all' OR ct.slug = v_type)
      AND (v_include_ended OR l.end_date IS NULL OR l.end_date >= current_date)
  ),
  searched AS (
    SELECT c.*
    FROM candidates c
    WHERE v_label = 'all' OR EXISTS (
      SELECT 1
      FROM competition_labels cl
      JOIN labels lbl ON lbl.id = cl.label_id
      WHERE cl.competition_id = c.id AND lbl.slug = v_label
    )
  ),
  joined AS (
    SELECT s.*, coalesce(t.state::text, 'neutral') AS tracking
    FROM searched s
    LEFT JOIN competition_tracking t
      ON t.competition_id = s.id AND t.user_id = v_user
  ),
  filtered AS (
    SELECT * FROM joined WHERE v_tracking = 'all' OR tracking = v_tracking
  ),
  ordered AS (
    SELECT
      id,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort = 'ending-soon' THEN end_date END ASC NULLS LAST,
          CASE WHEN v_sort = 'newest' THEN first_seen_at END DESC,
          CASE WHEN v_sort = 'prize-value' THEN prize_value END DESC NULLS LAST,
          CASE WHEN v_sort = 'title' THEN lower(title) END ASC,
          title ASC,
          id ASC
      ) AS rn
    FROM filtered
  ),
  paged AS (
    SELECT * FROM ordered WHERE rn > v_offset AND rn <= v_offset + v_limit
  ),
  facets AS (
    SELECT lbl.slug AS label, count(*) AS count
    FROM candidates c
    JOIN competition_labels cl ON cl.competition_id = c.id
    JOIN labels lbl ON lbl.id = cl.label_id
    GROUP BY lbl.slug
  )
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(competition_json(c, v_user) ORDER BY p.rn)
      FROM paged p JOIN competitions c ON c.id = p.id
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'neutral', count(*) FILTER (WHERE tracking = 'neutral'),
        'entered', count(*) FILTER (WHERE tracking = 'entered'),
        'ignored', count(*) FILTER (WHERE tracking = 'ignored')
      ) FROM joined
    ),
    'labelFacets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('label', label, 'count', count) ORDER BY count DESC, label)
      FROM facets
    ), '[]'::jsonb)
  )
  INTO result;

  RETURN result;
END;
$$;

-- api_get_competition: one listing with its channels, forum threads and comments.
-- Input : { competitionId, userId? }   Output: { competition, channels[], forums[], comments[] }
-- Returns NULL when the id does not exist. Does not filter by status.
CREATE OR REPLACE FUNCTION api_get_competition(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'competition', competition_json(c, nullif(payload ->> 'userId', '')::uuid),
    'channels', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ch.id,
        'url', ch.url,
        'canonicalUrl', ch.canonical_url,
        'source', ch.source,
        'discoveredAt', ch.discovered_at
      ) ORDER BY ch.discovered_at)
      FROM competition_channels ch
      WHERE ch.competition_id = c.id
    ), '[]'::jsonb),
    'forums', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cf.id,
        'forumId', f.id,
        'forumSlug', f.slug,
        'forumName', f.name,
        'threadUrl', cf.thread_url,
        'threadTitle', cf.thread_title,
        'discoveredAt', cf.discovered_at
      ) ORDER BY cf.discovered_at)
      FROM competition_forums cf
      JOIN forums f ON f.id = cf.forum_id
      WHERE cf.competition_id = c.id
    ), '[]'::jsonb),
    'comments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cm.id,
        'userId', cm.user_id,
        'userName', u.display_name,
        'parentId', cm.parent_id,
        'content', cm.content,
        'isPinned', cm.is_pinned,
        'createdAt', cm.created_at,
        'updatedAt', cm.updated_at
      ) ORDER BY cm.is_pinned DESC, cm.created_at ASC)
      FROM competition_comments cm
      JOIN users u ON u.id = cm.user_id
      WHERE cm.competition_id = c.id
    ), '[]'::jsonb)
  )
  FROM competitions c
  WHERE c.id = (payload ->> 'competitionId')::uuid;
$$;

-- api_set_tracking: set a user's tracking state on a listing.
-- Input : { userId, competitionId, state: neutral|entered|ignored }
-- Output: { competitionId, state }. 'neutral' deletes the row (full reversion).
CREATE OR REPLACE FUNCTION api_set_tracking(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_competition uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_state text := coalesce(payload ->> 'state', 'neutral');
BEGIN
  IF v_user IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE id = v_user) THEN
    RAISE EXCEPTION 'Unknown user' USING ERRCODE = '22023';
  END IF;
  IF v_competition IS NULL OR NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_competition) THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;
  IF v_state NOT IN ('neutral', 'entered', 'ignored') THEN
    RAISE EXCEPTION 'Invalid tracking state: %', v_state USING ERRCODE = '22023';
  END IF;

  IF v_state = 'neutral' THEN
    -- Full reversion: no neutral rows are stored, so the listing is truly unselected.
    DELETE FROM competition_tracking
    WHERE user_id = v_user AND competition_id = v_competition;
  ELSE
    INSERT INTO competition_tracking (user_id, competition_id, state)
    VALUES (v_user, v_competition, v_state::tracking_state)
    ON CONFLICT (user_id, competition_id)
    DO UPDATE SET state = EXCLUDED.state, updated_at = now();
  END IF;

  RETURN jsonb_build_object('competitionId', v_competition, 'state', v_state);
END;
$$;

-- ---------------------------------------------------------------------------
-- Comments & Forum Thread APIs
-- ---------------------------------------------------------------------------

-- api_add_comment: post a comment or reply.
-- Input : { competitionId, userId, content, parentId? } (parent must be on the same listing)
-- Output: the new comment.
CREATE OR REPLACE FUNCTION api_add_comment(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_comp_id uuid := (payload ->> 'competitionId')::uuid;
  v_user_id uuid := (payload ->> 'userId')::uuid;
  v_parent_id uuid := nullif(payload ->> 'parentId', '')::uuid;
  v_content text := btrim(coalesce(payload ->> 'content', ''));
  v_id uuid;
BEGIN
  IF v_content = '' THEN
    RAISE EXCEPTION 'Comment content cannot be empty' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_comp_id) THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = v_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = '22023';
  END IF;
  IF v_parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM competition_comments WHERE id = v_parent_id AND competition_id = v_comp_id) THEN
    RAISE EXCEPTION 'Parent comment not found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO competition_comments (competition_id, user_id, parent_id, content)
  VALUES (v_comp_id, v_user_id, v_parent_id, v_content)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'competitionId', v_comp_id,
    'userId', v_user_id,
    'parentId', v_parent_id,
    'content', v_content,
    'createdAt', now()
  );
END;
$$;

-- Lookup lists for filters and the backoffice edit form. Payload is ignored.
CREATE OR REPLACE FUNCTION api_list_labels(payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'id', id,
      'slug', slug,
      'name', name,
      'icon', icon,
      'displayOrder', display_order
    ) ORDER BY display_order, name),
    '[]'::jsonb
  )
  FROM labels;
$$;

CREATE OR REPLACE FUNCTION api_list_competition_types(payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'id', id,
      'slug', slug,
      'name', name,
      'description', description
    ) ORDER BY name),
    '[]'::jsonb
  )
  FROM competition_types;
$$;

CREATE OR REPLACE FUNCTION api_list_forums(payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    jsonb_agg(jsonb_build_object(
      'id', id,
      'slug', slug,
      'name', name,
      'baseUrl', base_url
    ) ORDER BY name),
    '[]'::jsonb
  )
  FROM forums;
$$;

-- ---------------------------------------------------------------------------
-- Backoffice review
-- ---------------------------------------------------------------------------

-- api_review_queue: backoffice list of listings by status (default 'pending').
-- Input : { status?: pending|live|rejected|archived|all, search?, limit? (1-200), offset? }
-- Output: { items[], total }, newest first.
CREATE OR REPLACE FUNCTION api_review_queue(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_search text := btrim(coalesce(payload ->> 'search', ''));
  v_status text := coalesce(nullif(payload ->> 'status', ''), 'pending');
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 50), 1), 200);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
BEGIN
  IF v_status NOT IN ('pending', 'live', 'rejected', 'archived', 'all') THEN
    v_status := 'pending';
  END IF;

  RETURN (
    WITH pending AS (
      SELECT c.*
      FROM competitions c
      WHERE (v_status = 'all' OR c.status::text = v_status)
        AND (v_search = ''
             OR c.title ILIKE '%' || v_search || '%'
             OR coalesce(c.description, '') ILIKE '%' || v_search || '%')
    ),
    paged AS (
      SELECT * FROM pending ORDER BY first_seen_at DESC, id LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(competition_json(c) ORDER BY c.first_seen_at DESC, c.id)
        FROM paged c
      ), '[]'::jsonb),
      'total', (SELECT count(*) FROM pending)
    )
  );
END;
$$;

-- api_review_competition: the human-in-the-loop gate (backoffice, :4300).
-- Input : { competitionId, action: approve|reject|archive|reopen, overrides? }
--   overrides may edit title, description, url, endDate, labels[] (slugs),
--   competitionType, entryFrequency, prizeValue, prizeDescription, entryQuestion,
--   entryAnswer. They are applied first, then the status change.
-- Allowed transitions: approve from pending|archived (needs an end date),
--   reject from pending|live, archive from live|rejected, reopen from any state
--   back to pending. Anything else raises 22023.
-- This is the only function that can set status 'live'.
CREATE OR REPLACE FUNCTION api_review_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_action text := coalesce(payload ->> 'action', '');
  overrides jsonb := coalesce(payload -> 'overrides', '{}'::jsonb);
  v_status competition_status;
  v_url text;
  v_end_date date;
  v_label_ids uuid[];
  v_comp_type_id uuid;
  v_row competitions;
BEGIN
  IF v_id IS NULL OR NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_id) THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;
  IF v_action NOT IN ('approve', 'reject', 'archive', 'reopen') THEN
    RAISE EXCEPTION 'Unknown review action: %', v_action USING ERRCODE = '22023';
  END IF;

  IF overrides ? 'labels' THEN
    IF jsonb_typeof(overrides -> 'labels') <> 'array' THEN
      RAISE EXCEPTION 'overrides.labels must be an array of slugs' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(lbl.id) INTO v_label_ids
    FROM jsonb_array_elements_text(overrides -> 'labels') AS elem(slug)
    JOIN labels lbl ON lbl.slug = elem.slug;
    IF coalesce(array_length(v_label_ids, 1), 0) <> jsonb_array_length(overrides -> 'labels') THEN
      RAISE EXCEPTION 'Unknown label in %', overrides -> 'labels' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF overrides ? 'competitionType' THEN
    SELECT id INTO v_comp_type_id FROM competition_types WHERE slug = overrides ->> 'competitionType' LIMIT 1;
  END IF;

  IF overrides ? 'url' THEN
    v_url := btrim(coalesce(overrides ->> 'url', ''));
  END IF;

  IF overrides ? 'endDate' THEN
    IF jsonb_typeof(overrides -> 'endDate') = 'null' OR nullif(overrides ->> 'endDate', '') IS NULL THEN
      v_end_date := NULL;
    ELSE
      v_end_date := (overrides ->> 'endDate')::date;
    END IF;
  END IF;

  BEGIN
    UPDATE competitions SET
      title = CASE WHEN overrides ? 'title' AND nullif(overrides ->> 'title', '') IS NOT NULL
                   THEN btrim(overrides ->> 'title') ELSE title END,
      title_norm = competition_title_key(
        CASE WHEN overrides ? 'title' AND nullif(overrides ->> 'title', '') IS NOT NULL
             THEN btrim(overrides ->> 'title') ELSE title END),
      description = CASE WHEN overrides ? 'description' THEN coalesce(overrides ->> 'description', '') ELSE description END,
      url = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN v_url ELSE url END,
      canonical_url = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN canonicalize_url(v_url) ELSE canonical_url END,
      url_hash = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN url_sha256(v_url) ELSE url_hash END,
      end_date = CASE WHEN overrides ? 'endDate' THEN v_end_date ELSE end_date END,
      competition_type_id = CASE WHEN v_comp_type_id IS NOT NULL THEN v_comp_type_id ELSE competition_type_id END,
      entry_frequency = CASE WHEN overrides ? 'entryFrequency'
                             AND overrides ->> 'entryFrequency' IN ('one-off', 'daily', 'weekly', 'monthly', 'instant')
                             THEN overrides ->> 'entryFrequency' ELSE entry_frequency END,
      prize_value = CASE WHEN overrides ? 'prizeValue'
                         THEN nullif(overrides ->> 'prizeValue', '')::numeric ELSE prize_value END,
      prize_description = CASE WHEN overrides ? 'prizeDescription'
                               THEN nullif(overrides ->> 'prizeDescription', '') ELSE prize_description END,
      entry_question = CASE WHEN overrides ? 'entryQuestion'
                            THEN nullif(overrides ->> 'entryQuestion', '') ELSE entry_question END,
      entry_answer = CASE WHEN overrides ? 'entryAnswer'
                          THEN nullif(overrides ->> 'entryAnswer', '') ELSE entry_answer END
    WHERE id = v_id
    RETURNING * INTO v_row;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'That URL already exists on another listing'
        USING ERRCODE = '23505';
  END;

  IF v_label_ids IS NOT NULL THEN
    DELETE FROM competition_labels WHERE competition_id = v_id;
    INSERT INTO competition_labels (competition_id, label_id)
    SELECT v_id, unnest(v_label_ids)
    ON CONFLICT DO NOTHING;
  END IF;

  v_status := v_row.status;

  IF v_action = 'approve' THEN
    IF v_status NOT IN ('pending', 'archived') THEN
      RAISE EXCEPTION 'Cannot approve a % listing', v_status USING ERRCODE = '22023';
    END IF;
    IF v_row.end_date IS NULL THEN
      RAISE EXCEPTION 'An end date is required before publishing' USING ERRCODE = '22023';
    END IF;
    UPDATE competitions SET status = 'live', published_at = coalesce(published_at, now())
    WHERE id = v_id RETURNING * INTO v_row;
  ELSIF v_action = 'reject' THEN
    IF v_status NOT IN ('pending', 'live') THEN
      RAISE EXCEPTION 'Cannot reject a % listing', v_status USING ERRCODE = '22023';
    END IF;
    UPDATE competitions SET status = 'rejected' WHERE id = v_id RETURNING * INTO v_row;
  ELSIF v_action = 'archive' THEN
    IF v_status NOT IN ('live', 'rejected') THEN
      RAISE EXCEPTION 'Cannot archive a % listing', v_status USING ERRCODE = '22023';
    END IF;
    UPDATE competitions SET status = 'archived' WHERE id = v_id RETURNING * INTO v_row;
  ELSE
    UPDATE competitions SET status = 'pending', published_at = NULL
    WHERE id = v_id RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object('competition', competition_json(v_row));
END;
$$;

-- api_dashboard_stats: counts for the backoffice dashboard. `mergedChannels` is
-- how many extra URLs dedup folded onto existing listings.
CREATE OR REPLACE FUNCTION api_dashboard_stats(payload jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'pending', (SELECT count(*) FROM competitions WHERE status = 'pending'),
    'live', (SELECT count(*) FROM competitions WHERE status = 'live'),
    'rejected', (SELECT count(*) FROM competitions WHERE status = 'rejected'),
    'archived', (SELECT count(*) FROM competitions WHERE status = 'archived'),
    'channels', (SELECT count(*) FROM competition_channels),
    'mergedChannels', greatest(
      (SELECT count(*) FROM competition_channels) - (SELECT count(*) FROM competitions), 0),
    'forumSources', (SELECT count(*) FROM competition_forums),
    'totalComments', (SELECT count(*) FROM competition_comments)
  );
$$;
