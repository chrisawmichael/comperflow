-- Comp-Pulse database API.
-- Every application endpoint maps to one of these JSON-in / JSON-out functions.

-- ---------------------------------------------------------------------------
-- Tier 1 primitives
-- ---------------------------------------------------------------------------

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

  IF work ~* '^[A-Za-z][A-Za-z0-9+.-]*:' THEN
    scheme := lower(split_part(work, ':', 1));
    IF scheme NOT IN ('http', 'https') THEN
      RAISE EXCEPTION 'Unsupported URL protocol: %', scheme USING ERRCODE = '22023';
    END IF;
    rest := substr(work, strpos(work, ':') + 1);
  ELSE
    scheme := 'https';
    rest := work;
  END IF;

  IF left(rest, 2) = '//' THEN
    rest := substr(rest, 3);
  END IF;

  hash_pos := strpos(rest, '#');
  IF hash_pos > 0 THEN
    rest := left(rest, hash_pos - 1);
  END IF;

  q_pos := strpos(rest, '?');
  IF q_pos > 0 THEN
    query_part := substr(rest, q_pos + 1);
    rest := left(rest, q_pos - 1);
  END IF;

  slash_pos := strpos(rest, '/');
  IF slash_pos > 0 THEN
    authority := left(rest, slash_pos - 1);
    path_part := substr(rest, slash_pos);
  ELSE
    authority := rest;
    path_part := '';
  END IF;

  authority := regexp_replace(authority, '^.*@', '');
  authority := lower(authority);

  IF authority ~ ':[0-9]+$' THEN
    host := regexp_replace(authority, ':[0-9]+$', '');
    port := substring(authority from ':([0-9]+)$');
  ELSE
    host := authority;
  END IF;

  IF host = '' THEN
    RAISE EXCEPTION 'Invalid URL: %', raw USING ERRCODE = '22023';
  END IF;

  host := regexp_replace(host, '\.$', '');
  host := regexp_replace(host, '^www\.', '');

  IF (scheme = 'http' AND port = '80') OR (scheme = 'https' AND port = '443') THEN
    port := '';
  END IF;

  out_path := regexp_replace(path_part, '/{2,}', '/', 'g');
  IF out_path = '' THEN
    out_path := '/';
  END IF;
  IF length(out_path) > 1 THEN
    out_path := regexp_replace(out_path, '/+$', '');
  END IF;

  IF query_part <> '' THEN
    FOREACH param IN ARRAY string_to_array(query_part, '&') LOOP
      CONTINUE WHEN param = '';
      key := split_part(param, '=', 1);
      value := CASE WHEN strpos(param, '=') > 0 THEN substr(param, strpos(param, '=') + 1) ELSE '' END;
      CONTINUE WHEN key ~* '^utm_';
      CONTINUE WHEN lower(key) = ANY (tracking_query_params());
      kept := kept || (key || '=' || value);
    END LOOP;

    IF array_length(kept, 1) > 0 THEN
      SELECT array_agg(entry ORDER BY split_part(entry, '=', 1), split_part(entry, '=', 2))
        INTO kept
        FROM unnest(kept) AS entry;
    END IF;
  END IF;

  RETURN scheme || '://' || host
    || CASE WHEN port <> '' THEN ':' || port ELSE '' END
    || out_path
    || CASE WHEN array_length(kept, 1) > 0 THEN '?' || array_to_string(kept, '&') ELSE '' END;
END;
$$;

CREATE OR REPLACE FUNCTION url_sha256(raw text)
RETURNS char(64)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT encode(digest(canonicalize_url(raw), 'sha256'), 'hex')::char(64);
$$;

CREATE OR REPLACE FUNCTION normalize_promoter(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT btrim(
    regexp_replace(
      regexp_replace(
        lower(btrim(coalesce(p_name, ''))),
        '\y(limited|ltd|plc|llp|inc|co\.?|company|group|uk)\y', ' ', 'g'
      ),
      '[^a-z0-9]+', ' ', 'g'
    )
  );
$$;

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

CREATE OR REPLACE FUNCTION competition_json(c competitions, p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'promoter', coalesce((SELECT p.name FROM promoters p WHERE p.id = c.promoter_id), 'Unknown promoter'),
    'description', c.description,
    'url', c.url,
    'canonicalUrl', c.canonical_url,
    'endDate', to_char(c.end_date, 'YYYY-MM-DD'),
    'category', c.category,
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
    'firstSeenAt', c.first_seen_at,
    'updatedAt', c.updated_at,
    'publishedAt', c.published_at
  );
$$;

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
-- Ingestion: three-tier deduplication funnel
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION api_ingest_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  draft jsonb := coalesce(payload -> 'draft', '{}'::jsonb);
  v_title text := btrim(coalesce(draft ->> 'title', ''));
  v_url text := btrim(coalesce(draft ->> 'url', ''));
  v_promoter_name text := btrim(coalesce(draft ->> 'promoter', ''));
  v_category text := coalesce(nullif(draft ->> 'category', ''), 'other');
  v_frequency text := nullif(draft ->> 'entryFrequency', '');
  v_source text := coalesce(nullif(payload ->> 'source', ''), 'manual');
  v_source_id text := payload ->> 'sourceId';
  v_end_date date;
  v_prize numeric;
  v_embedding vector(768);
  v_promoter_id uuid;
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
  IF v_category NOT IN ('cash', 'cars', 'holidays', 'tech', 'gaming', 'food-drink',
                        'vouchers', 'tickets', 'home-garden', 'family', 'other') THEN
    v_category := 'other';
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

  -- Tier 1: deterministic canonical URL hash.
  SELECT found.id INTO v_existing
  FROM (
    SELECT c.id FROM competitions c WHERE c.url_hash = v_hash
    UNION ALL
    SELECT ch.competition_id FROM competition_channels ch WHERE ch.url_hash = v_hash
  ) AS found
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    v_appended := append_channel(v_existing, v_url, v_source);
    INSERT INTO dedup_events (source_id, incoming_url, canonical_url, url_hash, tier, decision, competition_id)
    VALUES (v_source_id, v_url, v_canonical, v_hash, 1, 'duplicate', v_existing);

    RETURN jsonb_build_object(
      'competitionId', v_existing,
      'decision', 'duplicate',
      'tier', 1,
      'similarity', NULL,
      'channelAppended', v_appended,
      'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_existing)
    );
  END IF;

  IF v_promoter_name <> '' THEN
    INSERT INTO promoters (name, name_norm)
    VALUES (v_promoter_name, normalize_promoter(v_promoter_name))
    ON CONFLICT (name_norm) DO NOTHING;
    SELECT id INTO v_promoter_id FROM promoters WHERE name_norm = normalize_promoter(v_promoter_name);
  END IF;

  -- Tier 2: composite promoter + end date constraint.
  IF v_promoter_id IS NOT NULL AND v_end_date IS NOT NULL THEN
    SELECT c.id INTO v_existing
    FROM competitions c
    WHERE c.promoter_id = v_promoter_id
      AND c.end_date = v_end_date
      AND c.status IN ('pending', 'live')
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      v_appended := append_channel(v_existing, v_url, v_source);
      INSERT INTO dedup_events (source_id, incoming_url, canonical_url, url_hash, tier, decision, competition_id)
      VALUES (v_source_id, v_url, v_canonical, v_hash, 2, 'merged', v_existing);

      RETURN jsonb_build_object(
        'competitionId', v_existing,
        'decision', 'merged',
        'tier', 2,
        'similarity', NULL,
        'channelAppended', v_appended,
        'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_existing)
      );
    END IF;
  END IF;

  -- Tier 3: semantic clustering on promoter + title embeddings.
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
      INSERT INTO dedup_events (source_id, incoming_url, canonical_url, url_hash, tier, decision, competition_id, similarity)
      VALUES (v_source_id, v_url, v_canonical, v_hash, 3, 'merged', v_existing, v_similarity);

      RETURN jsonb_build_object(
        'competitionId', v_existing,
        'decision', 'merged',
        'tier', 3,
        'similarity', v_similarity,
        'channelAppended', v_appended,
        'competition', (SELECT competition_json(c) FROM competitions c WHERE c.id = v_existing)
      );
    END IF;

    v_existing := NULL;
  END IF;

  INSERT INTO competitions (
    title, title_norm, promoter_id, description, url, canonical_url, url_hash,
    end_date, category, entry_frequency, prize_value, prize_description,
    entry_question, entry_answer, embedding, status, source
  )
  VALUES (
    v_title, competition_title_key(v_title), v_promoter_id,
    coalesce(draft ->> 'description', ''), v_url, v_canonical, v_hash,
    v_end_date, v_category, v_frequency, v_prize,
    nullif(draft ->> 'prizeDescription', ''),
    nullif(draft ->> 'entryQuestion', ''),
    nullif(draft ->> 'entryAnswer', ''),
    v_embedding, 'pending', v_source
  )
  RETURNING id INTO v_id;

  INSERT INTO competition_channels (competition_id, url, canonical_url, url_hash, source)
  VALUES (v_id, v_url, v_canonical, v_hash, v_source)
  ON CONFLICT (url_hash) DO NOTHING;

  INSERT INTO dedup_events (source_id, incoming_url, canonical_url, url_hash, tier, decision, competition_id)
  VALUES (v_source_id, v_url, v_canonical, v_hash, NULL, 'inserted', v_id);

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
-- Public directory
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION api_list_competitions(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_search text := btrim(coalesce(payload ->> 'search', ''));
  v_category text := coalesce(nullif(payload ->> 'category', ''), 'all');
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
    SELECT
      c.*,
      coalesce((SELECT p.name FROM promoters p WHERE p.id = c.promoter_id), 'Unknown promoter') AS promoter_name
    FROM competitions c
    WHERE c.status = 'live'
  ),
  searched AS (
    SELECT *
    FROM live
    WHERE (v_search = ''
           OR title ILIKE '%' || v_search || '%'
           OR description ILIKE '%' || v_search || '%'
           OR promoter_name ILIKE '%' || v_search || '%')
      AND (v_category = 'all' OR category = v_category)
      AND (v_include_ended OR end_date IS NULL OR end_date >= current_date)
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
    SELECT category, count(*) AS count FROM searched GROUP BY category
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
    'categoryFacets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('category', category, 'count', count) ORDER BY count DESC, category)
      FROM facets
    ), '[]'::jsonb)
  )
  INTO result;

  RETURN result;
END;
$$;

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
    ), '[]'::jsonb)
  )
  FROM competitions c
  WHERE c.id = (payload ->> 'competitionId')::uuid;
$$;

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
-- Backoffice review
-- ---------------------------------------------------------------------------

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
             OR coalesce(c.description, '') ILIKE '%' || v_search || '%'
             OR coalesce((SELECT p.name FROM promoters p WHERE p.id = c.promoter_id), '') ILIKE '%' || v_search || '%')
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

CREATE OR REPLACE FUNCTION api_review_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_action text := coalesce(payload ->> 'action', '');
  overrides jsonb := coalesce(payload -> 'overrides', '{}'::jsonb);
  v_status competition_status;
  v_promoter_id uuid;
  v_promoter_name text;
  v_url text;
  v_end_date date;
  v_row competitions;
BEGIN
  IF v_id IS NULL OR NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_id) THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;
  IF v_action NOT IN ('approve', 'reject', 'archive', 'reopen') THEN
    RAISE EXCEPTION 'Unknown review action: %', v_action USING ERRCODE = '22023';
  END IF;

  IF overrides ? 'promoter' THEN
    v_promoter_name := btrim(coalesce(overrides ->> 'promoter', ''));
    IF v_promoter_name <> '' THEN
      INSERT INTO promoters (name, name_norm)
      VALUES (v_promoter_name, normalize_promoter(v_promoter_name))
      ON CONFLICT (name_norm) DO NOTHING;
      SELECT id INTO v_promoter_id FROM promoters WHERE name_norm = normalize_promoter(v_promoter_name);
    END IF;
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
      promoter_id = CASE WHEN v_promoter_id IS NOT NULL THEN v_promoter_id ELSE promoter_id END,
      description = CASE WHEN overrides ? 'description' THEN coalesce(overrides ->> 'description', '') ELSE description END,
      url = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN v_url ELSE url END,
      canonical_url = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN canonicalize_url(v_url) ELSE canonical_url END,
      url_hash = CASE WHEN v_url IS NOT NULL AND v_url <> '' THEN url_sha256(v_url) ELSE url_hash END,
      end_date = CASE WHEN overrides ? 'endDate' THEN v_end_date ELSE end_date END,
      category = CASE WHEN overrides ? 'category'
                      AND overrides ->> 'category' IN ('cash', 'cars', 'holidays', 'tech', 'gaming',
                        'food-drink', 'vouchers', 'tickets', 'home-garden', 'family', 'other')
                      THEN overrides ->> 'category' ELSE category END,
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
      RAISE EXCEPTION 'That URL or promoter/end-date combination already exists on another listing'
        USING ERRCODE = '23505';
  END;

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
    'ingestedLast24h', (SELECT count(*) FROM dedup_events WHERE created_at > now() - interval '24 hours'),
    'lastIngestAt', (SELECT max(created_at) FROM dedup_events)
  );
$$;

CREATE OR REPLACE FUNCTION api_dedup_events(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 25), 1), 200);
BEGIN
  RETURN (
    WITH recent AS (
      SELECT * FROM dedup_events ORDER BY created_at DESC, id DESC LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', e.id,
          'sourceId', e.source_id,
          'incomingUrl', e.incoming_url,
          'canonicalUrl', e.canonical_url,
          'tier', e.tier,
          'decision', e.decision,
          'competitionId', e.competition_id,
          'similarity', e.similarity,
          'createdAt', e.created_at
        ) ORDER BY e.created_at DESC, e.id DESC)
        FROM recent e
      ), '[]'::jsonb),
      'total', (SELECT count(*) FROM dedup_events)
    )
  );
END;
$$;
