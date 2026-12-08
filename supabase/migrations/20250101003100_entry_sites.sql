-- 31: entry sites.
--
-- Tier 2 (promoter + closing date) and tier 3 (title similarity) no longer merge two listings
-- whose entry links are on different websites. Publishers run the same prize on several of
-- their sites, each with its own form and draw (for example one prize on womansweekly.com and
-- on whatsontv.co.uk), and those are separate competitions. Tier 1 (the same canonical link)
-- is unchanged.
--
-- entry_site               new: the website of a canonical link
-- same_entry_site          new: true when two canonical links are on the same website
-- ingest_competition_core  redefined in full from migration 18, adding same_entry_site to
--                          tiers 2 and 3. api_ingest_competition (migration 22) calls it unchanged.
-- Re-running this file is safe: CREATE OR REPLACE.

-- The host without a leading "www." for http(s), the address domain for mailto:.
-- NULL when it cannot be read.
CREATE OR REPLACE FUNCTION entry_site(url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN url ~* '^https?://' THEN
      nullif(regexp_replace(lower(substring(url FROM '^[A-Za-z]+://([^/:?#]+)')), '^www\.', ''), '')
    WHEN url ~* '^mailto:' THEN
      nullif(lower(substring(url FROM '^[A-Za-z]+:[^@?]*@([^?&]+)')), '')
  END;
$$;

-- Hosts are compared whole: comps.example.co.uk and competitions.example.co.uk are different
-- sites. A link whose site cannot be read never blocks a merge.
CREATE OR REPLACE FUNCTION same_entry_site(a text, b text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT entry_site(a) IS NULL OR entry_site(b) IS NULL OR entry_site(a) = entry_site(b);
$$;

CREATE OR REPLACE FUNCTION ingest_competition_core(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  draft jsonb := coalesce(payload -> 'draft', '{}'::jsonb);
  v_title text := btrim(coalesce(draft ->> 'title', ''));
  v_promoter text := nullif(left(btrim(coalesce(draft ->> 'promoter', '')), 200), '');
  v_promoter_norm text;
  v_start_date date;
  v_draw_date date;
  v_winners int;
  v_min_age int;
  v_eligibility text := nullif(left(btrim(coalesce(draft ->> 'eligibility', '')), 200), '');
  v_purchase boolean;
  v_account boolean;
  v_requirements text[] := '{}';
  v_terms_url text := nullif(btrim(coalesce(draft ->> 'termsUrl', '')), '');
  v_url text := btrim(coalesce(draft ->> 'url', ''));
  v_comp_type text := nullif(draft ->> 'competitionType', '');
  v_frequency text := nullif(draft ->> 'entryFrequency', '');
  v_source text := coalesce(nullif(payload ->> 'source', ''), 'manual');
  v_end_date date;
  v_prize numeric;
  v_embedding vector(768);
  v_label_slugs text[] := '{}';
  v_suggested text := nullif(left(btrim(coalesce(draft ->> 'suggestedLabel', '')), 60), '');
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
  -- A suggestion only belongs on an Other listing.
  IF NOT ('other' = ANY(v_label_slugs)) THEN
    v_suggested := NULL;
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

  v_promoter_norm := competition_title_key(v_promoter);
  -- Extra listing fields. Out-of-range or malformed values become NULL rather
  -- than failing the whole ingest.
  IF nullif(draft ->> 'startDate', '') IS NOT NULL THEN
    v_start_date := (draft ->> 'startDate')::date;
  END IF;
  IF nullif(draft ->> 'drawDate', '') IS NOT NULL THEN
    v_draw_date := (draft ->> 'drawDate')::date;
  END IF;
  IF (draft ->> 'winnersCount') ~ '^[0-9]{1,6}$' AND (draft ->> 'winnersCount')::int BETWEEN 1 AND 100000 THEN
    v_winners := (draft ->> 'winnersCount')::int;
  END IF;
  IF (draft ->> 'minAge') ~ '^[0-9]{1,3}$' AND (draft ->> 'minAge')::int BETWEEN 1 AND 120 THEN
    v_min_age := (draft ->> 'minAge')::int;
  END IF;
  IF draft ->> 'purchaseRequired' IN ('true', 'false') THEN
    v_purchase := (draft ->> 'purchaseRequired')::boolean;
  END IF;
  IF draft ->> 'accountRequired' IN ('true', 'false') THEN
    v_account := (draft ->> 'accountRequired')::boolean;
  END IF;
  IF jsonb_typeof(draft -> 'entryRequirements') = 'array' THEN
    SELECT coalesce(array_agg(req), '{}') INTO v_requirements
    FROM (
      SELECT DISTINCT left(btrim(value), 120) AS req
      FROM jsonb_array_elements_text(draft -> 'entryRequirements') AS value
      WHERE btrim(value) <> ''
      LIMIT 8
    ) AS reqs;
  END IF;
  IF v_terms_url IS NOT NULL AND v_terms_url !~* '^https?://' THEN
    v_terms_url := NULL;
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

  -- Tier 2: composite constraint. The same promoter closing on the same date is
  -- treated as the same competition. Needs both values: an unknown promoter or an
  -- unknown end date never matches, so incomplete drafts fall through to Tier 3.
  IF v_promoter_norm <> '' AND v_end_date IS NOT NULL THEN
    SELECT c.id INTO v_existing
    FROM competitions c
    WHERE c.promoter_norm = v_promoter_norm
      AND c.end_date = v_end_date
      AND c.status IN ('pending', 'live')
      -- Different entry routes (say Instagram and Facebook) are separate listings.
      AND same_entry_route(v_comp_type_id, c.competition_type_id)
      -- The same prize on another website is that site's own competition.
      AND same_entry_site(v_canonical, c.canonical_url)
    ORDER BY c.first_seen_at
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      v_appended := append_channel(v_existing, v_url, v_source, 2::smallint, NULL);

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

  -- Tier 3: semantic clustering on title embeddings. Skipped when the caller sent no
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
      AND same_entry_route(v_comp_type_id, c.competition_type_id)
      -- The same prize on another website is that site's own competition.
      AND same_entry_site(v_canonical, c.canonical_url)
    ORDER BY c.embedding <=> v_embedding
    LIMIT 1;

    IF v_similarity IS NOT NULL AND v_similarity >= 0.85 THEN
      v_appended := append_channel(v_existing, v_url, v_source, 3::smallint, v_similarity);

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

  -- No match: create the listing as 'pending' for human review, attach labels
  -- (falling back to 'other'), and record the submitted URL as its first channel.
  INSERT INTO competitions (
    title, title_norm, promoter, promoter_norm, start_date, draw_date, winners_count, min_age,
    eligibility, purchase_required, account_required, entry_requirements, terms_url, description, url, canonical_url, url_hash,
    end_date, competition_type_id, entry_frequency,
    prize_value, prize_description, suggested_label, embedding,
    status, source
  )
  VALUES (
    v_title, competition_title_key(v_title), v_promoter, v_promoter_norm, v_start_date, v_draw_date, v_winners, v_min_age,
    v_eligibility, v_purchase, v_account, v_requirements, v_terms_url,
    coalesce(draft ->> 'description', ''), v_url, v_canonical, v_hash,
    v_end_date, v_comp_type_id, v_frequency, v_prize,
    nullif(draft ->> 'prizeDescription', ''), v_suggested,
    v_embedding, 'pending', v_source
  )
  RETURNING id INTO v_id;
  PERFORM competition_questions_fill(v_id, competition_questions_normalise(draft -> 'entryQuestions'));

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

