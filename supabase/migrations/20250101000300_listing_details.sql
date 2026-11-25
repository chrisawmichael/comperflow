-- =============================================================================
-- Richer listing details (migration 4 of 4)
-- =============================================================================
-- WHAT: stores the extra details the capture model now extracts, so a listing
-- says how to enter and who can enter, not just what the prize is.
-- NEW COLUMNS on competitions (all optional; NULL means "not stated"):
--   start_date, winners_count, min_age, eligibility (free text, e.g. "UK only"),
--   purchase_required (true = purchase needed, false = stated free),
--   account_required (sign-up or login needed), entry_requirements (short actions
--   such as "Follow @brand"), terms_url.
-- NEW competition types: tiktok, youtube, email, text-to-win, instant-win,
--   creative, other (the original eight are in seed.sql). Keep in step with
--   COMPETITION_TYPE_SLUGS in libs/shared-models/models/constants.ts.
-- CHANGES TO FUNCTIONS (same inputs as before plus the new draft keys):
--   * competition_json returns the new fields.
--   * api_ingest_competition stores them. Bad values become NULL, never an error.
--   * api_review_competition accepts them as overrides so the backoffice can fix them.
-- NOT DONE YET: when a draft merges into an existing listing (Tier 1-3), the new
--   draft's extra fields are not copied onto the existing row.
-- =============================================================================

ALTER TABLE competitions ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS winners_count int CHECK (winners_count IS NULL OR winners_count > 0);
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS min_age int CHECK (min_age IS NULL OR min_age BETWEEN 1 AND 120);
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS eligibility text;
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS purchase_required boolean;
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS account_required boolean;
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS entry_requirements text[] NOT NULL DEFAULT '{}';
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS terms_url text;

-- Seed ids are fixed so the types behave the same on every machine.
INSERT INTO competition_types (id, slug, name, description) VALUES
  ('00000000-0000-4000-b000-000000000009', 'tiktok', 'TikTok', 'Follow, like or duet on TikTok'),
  ('00000000-0000-4000-b000-000000000010', 'youtube', 'YouTube', 'Subscribe or comment on YouTube'),
  ('00000000-0000-4000-b000-000000000011', 'email', 'Email Entry', 'Enter by sending an email'),
  ('00000000-0000-4000-b000-000000000012', 'text-to-win', 'Text to Win', 'Enter by SMS or phone'),
  ('00000000-0000-4000-b000-000000000013', 'instant-win', 'Instant Win', 'Play an instant-win game'),
  ('00000000-0000-4000-b000-000000000014', 'creative', 'Creative Contest', 'Photo, caption or video submission'),
  ('00000000-0000-4000-b000-000000000015', 'other', 'Other', 'Any other entry method')
ON CONFLICT (slug) DO NOTHING;

-- Output adds the new fields. Otherwise as in migration 3.
CREATE OR REPLACE FUNCTION competition_json(c competitions, p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'promoter', c.promoter,
    'description', c.description,
    'url', c.url,
    'canonicalUrl', c.canonical_url,
    'startDate', to_char(c.start_date, 'YYYY-MM-DD'),
    'endDate', to_char(c.end_date, 'YYYY-MM-DD'),
    'winnersCount', c.winners_count,
    'minAge', c.min_age,
    'eligibility', c.eligibility,
    'purchaseRequired', c.purchase_required,
    'accountRequired', c.account_required,
    'entryRequirements', to_jsonb(c.entry_requirements),
    'termsUrl', c.terms_url,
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

-- Stores the new draft fields. Otherwise as in migration 3.
CREATE OR REPLACE FUNCTION api_ingest_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  draft jsonb := coalesce(payload -> 'draft', '{}'::jsonb);
  v_title text := btrim(coalesce(draft ->> 'title', ''));
  v_promoter text := nullif(left(btrim(coalesce(draft ->> 'promoter', '')), 200), '');
  v_promoter_norm text;
  v_start_date date;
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

  v_promoter_norm := competition_title_key(v_promoter);
  -- Extra listing fields. Out-of-range or malformed values become NULL rather
  -- than failing the whole ingest.
  IF nullif(draft ->> 'startDate', '') IS NOT NULL THEN
    v_start_date := (draft ->> 'startDate')::date;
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
    ORDER BY c.first_seen_at
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      v_appended := append_channel(v_existing, v_url, v_source);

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
    ORDER BY c.embedding <=> v_embedding
    LIMIT 1;

    IF v_similarity IS NOT NULL AND v_similarity >= 0.85 THEN
      v_appended := append_channel(v_existing, v_url, v_source);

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
    title, title_norm, promoter, promoter_norm, start_date, winners_count, min_age,
    eligibility, purchase_required, account_required, entry_requirements, terms_url, description, url, canonical_url, url_hash,
    end_date, competition_type_id, entry_frequency,
    prize_value, prize_description, entry_question, entry_answer, embedding,
    status, source
  )
  VALUES (
    v_title, competition_title_key(v_title), v_promoter, v_promoter_norm, v_start_date, v_winners, v_min_age,
    v_eligibility, v_purchase, v_account, v_requirements, v_terms_url,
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

-- Accepts the new fields as overrides. Otherwise as in migration 3.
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
      promoter = CASE WHEN overrides ? 'promoter'
                      THEN nullif(left(btrim(coalesce(overrides ->> 'promoter', '')), 200), '') ELSE promoter END,
      promoter_norm = CASE WHEN overrides ? 'promoter'
                           THEN competition_title_key(overrides ->> 'promoter') ELSE promoter_norm END,
      start_date = CASE WHEN overrides ? 'startDate' THEN nullif(overrides ->> 'startDate', '')::date ELSE start_date END,
      winners_count = CASE WHEN overrides ? 'winnersCount' THEN nullif(overrides ->> 'winnersCount', '')::int ELSE winners_count END,
      min_age = CASE WHEN overrides ? 'minAge' THEN nullif(overrides ->> 'minAge', '')::int ELSE min_age END,
      eligibility = CASE WHEN overrides ? 'eligibility' THEN nullif(left(btrim(overrides ->> 'eligibility'), 200), '') ELSE eligibility END,
      purchase_required = CASE WHEN overrides ? 'purchaseRequired' THEN nullif(overrides ->> 'purchaseRequired', '')::boolean ELSE purchase_required END,
      account_required = CASE WHEN overrides ? 'accountRequired' THEN nullif(overrides ->> 'accountRequired', '')::boolean ELSE account_required END,
      entry_requirements = CASE WHEN overrides ? 'entryRequirements' AND jsonb_typeof(overrides -> 'entryRequirements') = 'array'
                                THEN ARRAY(SELECT left(btrim(value), 120) FROM jsonb_array_elements_text(overrides -> 'entryRequirements') AS value WHERE btrim(value) <> '')
                                ELSE entry_requirements END,
      terms_url = CASE WHEN overrides ? 'termsUrl' THEN nullif(btrim(overrides ->> 'termsUrl'), '') ELSE terms_url END,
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
