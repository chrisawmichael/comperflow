-- Several entry questions and answers per competition.
-- competition_questions replaces competitions.entry_question and entry_answer
-- (dropped at the end; there is no data copy, development data is cleared with
-- `supabase db reset`). Each row is one question and/or its answer, in page order.
-- A row may hold only an answer (a forum post that says "Answer: X"), which a
-- later capture can complete with the question.
-- Redefined in full, otherwise identical to the earlier versions:
--   competition_json          (migration 4, listing_details)
--   api_review_competition    (migration 5, published_management)
--   api_fill_competition_gaps (migration 7, fill_gaps_answer_only)
--   api_ingest_competition    (migration 8, route_listings)
-- Re-running this file is safe: IF NOT EXISTS, CREATE OR REPLACE, DROP COLUMN IF EXISTS.

CREATE TABLE IF NOT EXISTS competition_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  position int NOT NULL CHECK (position >= 0),
  kind text NOT NULL DEFAULT 'question' CHECK (kind IN ('question', 'tiebreaker')),
  question text CHECK (char_length(question) <= 2000),
  answer text CHECK (char_length(answer) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (competition_id, position),
  CHECK (question IS NOT NULL OR answer IS NOT NULL)
);

-- Only the API's database role reads or writes this table.
ALTER TABLE competition_questions ENABLE ROW LEVEL SECURITY;

-- Matching key for a question: normalised text without a trailing "Options: ...".
CREATE OR REPLACE FUNCTION competition_question_key(p_question text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN nullif(btrim(coalesce(p_question, '')), '') IS NULL THEN NULL
         ELSE competition_title_key(regexp_replace(p_question, '\s*options:.*$', '', 'is')) END;
$$;

-- Cleans a list of {question, answer, kind}: trims, drops empty rows, drops
-- repeated questions, keeps the first 10 (MAX_ENTRY_QUESTIONS in shared-models).
-- Anything that is not an array gives an empty list.
CREATE OR REPLACE FUNCTION competition_questions_normalise(p_items jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('question', t.q, 'answer', t.a, 'kind', t.k) ORDER BY t.ord), '[]'::jsonb)
  FROM (
    SELECT s.q, s.a, s.k, s.ord
    FROM (
      SELECT p.q, p.a, p.k, p.ord,
             row_number() OVER (
               PARTITION BY coalesce(competition_question_key(p.q), 'row ' || p.ord)
               ORDER BY p.ord
             ) AS rn
      FROM (
        SELECT
          CASE WHEN jsonb_typeof(e.value -> 'question') = 'string'
               THEN nullif(left(btrim(e.value ->> 'question'), 2000), '') END AS q,
          CASE WHEN jsonb_typeof(e.value -> 'answer') = 'string'
               THEN nullif(left(btrim(e.value ->> 'answer'), 2000), '') END AS a,
          CASE WHEN e.value ->> 'kind' = 'tiebreaker' THEN 'tiebreaker' ELSE 'question' END AS k,
          e.ord
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END)
             WITH ORDINALITY AS e(value, ord)
        WHERE jsonb_typeof(e.value) = 'object'
      ) AS p
      WHERE p.q IS NOT NULL OR p.a IS NOT NULL
    ) AS s
    WHERE s.rn = 1
    ORDER BY s.ord
    LIMIT 10
  ) AS t;
$$;

-- The ordered list the apps receive.
CREATE OR REPLACE FUNCTION competition_questions_json(p_competition_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('question', q.question, 'answer', q.answer, 'kind', q.kind) ORDER BY q.position
  ), '[]'::jsonb)
  FROM competition_questions q
  WHERE q.competition_id = p_competition_id;
$$;

-- Adds what a listing is missing, never overwriting, reordering or deleting.
-- Per incoming item, matched by question key (never by position):
--   1. a row with the same key: its answer is set only when it has none;
--   2. else an answer-only row with the same answer (or the item has no answer)
--      adopts the question;
--   3. else the item is appended while the listing has fewer than 10 rows;
--   an answer-only item is stored only when the listing has no rows.
-- Returns true when anything changed.
CREATE OR REPLACE FUNCTION competition_questions_fill(p_competition_id uuid, p_items jsonb)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  item jsonb;
  v_q text;
  v_a text;
  v_kind text;
  v_key text;
  v_row competition_questions;
  v_count int;
  v_changed boolean := false;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  FOR item IN SELECT e.value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(value, ord) ORDER BY e.ord LOOP
    v_q := nullif(item ->> 'question', '');
    v_a := nullif(item ->> 'answer', '');
    v_kind := CASE WHEN item ->> 'kind' = 'tiebreaker' THEN 'tiebreaker' ELSE 'question' END;
    SELECT count(*) INTO v_count FROM competition_questions WHERE competition_id = p_competition_id;
    IF v_q IS NULL THEN
      IF v_a IS NOT NULL AND v_count = 0 THEN
        INSERT INTO competition_questions (competition_id, position, kind, question, answer)
        VALUES (p_competition_id, 0, v_kind, NULL, v_a);
        v_changed := true;
      END IF;
      CONTINUE;
    END IF;
    v_key := competition_question_key(v_q);
    SELECT * INTO v_row FROM competition_questions
    WHERE competition_id = p_competition_id AND competition_question_key(question) = v_key
    ORDER BY position LIMIT 1;
    IF FOUND THEN
      IF v_row.answer IS NULL AND v_a IS NOT NULL THEN
        UPDATE competition_questions SET answer = v_a WHERE id = v_row.id;
        v_changed := true;
      END IF;
      CONTINUE;
    END IF;
    SELECT * INTO v_row FROM competition_questions
    WHERE competition_id = p_competition_id AND question IS NULL AND (v_a IS NULL OR answer = v_a)
    ORDER BY position LIMIT 1;
    IF FOUND THEN
      UPDATE competition_questions SET question = v_q, kind = v_kind WHERE id = v_row.id;
      v_changed := true;
      CONTINUE;
    END IF;
    IF v_count < 10 THEN
      INSERT INTO competition_questions (competition_id, position, kind, question, answer)
      SELECT p_competition_id, coalesce(max(position) + 1, 0), v_kind, v_q, v_a
      FROM competition_questions WHERE competition_id = p_competition_id;
      v_changed := true;
    END IF;
  END LOOP;
  RETURN v_changed;
END;
$$;

-- Replaces the whole list (backoffice save). An empty list clears it.
CREATE OR REPLACE FUNCTION competition_questions_replace(p_competition_id uuid, p_items jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM competition_questions WHERE competition_id = p_competition_id;
  INSERT INTO competition_questions (competition_id, position, kind, question, answer)
  SELECT p_competition_id, (e.ord - 1)::int, e.value ->> 'kind',
         nullif(e.value ->> 'question', ''), nullif(e.value ->> 'answer', '')
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(value, ord);
END;
$$;

-- Privileges: no access for anon or authenticated (same shape as migration 11).
DO $$
DECLARE
  fn text;
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles
  FROM pg_roles WHERE rolname IN ('anon', 'authenticated');
  EXECUTE 'REVOKE ALL ON TABLE competition_questions FROM PUBLIC';
  IF roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON TABLE competition_questions FROM %s', roles);
  END IF;
  FOREACH fn IN ARRAY ARRAY[
    'competition_question_key(text)',
    'competition_questions_normalise(jsonb)',
    'competition_questions_json(uuid)',
    'competition_questions_fill(uuid, jsonb)',
    'competition_questions_replace(uuid, jsonb)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn, roles);
    END IF;
  END LOOP;
END
$$;

-- Output carries entryQuestions instead of entryQuestion and entryAnswer.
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
    'entryQuestions', competition_questions_json(c.id),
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

-- Stores the entry questions through competition_questions_fill.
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
      -- Different entry routes (say Instagram and Facebook) are separate listings.
      AND (v_comp_type_id IS NULL OR c.competition_type_id IS NULL OR c.competition_type_id = v_comp_type_id)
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
      AND (v_comp_type_id IS NULL OR c.competition_type_id IS NULL OR c.competition_type_id = v_comp_type_id)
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
    prize_value, prize_description, embedding,
    status, source
  )
  VALUES (
    v_title, competition_title_key(v_title), v_promoter, v_promoter_norm, v_start_date, v_winners, v_min_age,
    v_eligibility, v_purchase, v_account, v_requirements, v_terms_url,
    coalesce(draft ->> 'description', ''), v_url, v_canonical, v_hash,
    v_end_date, v_comp_type_id, v_frequency, v_prize,
    nullif(draft ->> 'prizeDescription', ''),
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

-- api_review_competition: the human-in-the-loop gate (backoffice, :4300).
-- Input : { competitionId, action: approve|reject|archive|reopen|save, overrides? }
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
  IF v_action NOT IN ('approve', 'reject', 'archive', 'reopen', 'save') THEN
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

  IF overrides ? 'entryQuestions' AND jsonb_typeof(overrides -> 'entryQuestions') <> 'array' THEN
    RAISE EXCEPTION 'overrides.entryQuestions must be an array' USING ERRCODE = '22023';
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
                               THEN nullif(overrides ->> 'prizeDescription', '') ELSE prize_description END
    WHERE id = v_id
    RETURNING * INTO v_row;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'That URL already exists on another listing'
        USING ERRCODE = '23505';
  END;

  IF overrides ? 'entryQuestions' THEN
    PERFORM competition_questions_replace(v_id, competition_questions_normalise(overrides -> 'entryQuestions'));
  END IF;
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
  ELSIF v_action = 'save' THEN
    -- Edit only: the status is left alone. A live listing must stay publishable.
    IF v_status = 'live' AND v_row.end_date IS NULL THEN
      RAISE EXCEPTION 'A live listing needs an end date' USING ERRCODE = '22023';
    END IF;
  ELSE
    UPDATE competitions SET status = 'pending', published_at = NULL
    WHERE id = v_id RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object('competition', competition_json(v_row));
END;
$$;

-- api_fill_competition_gaps: when a capture matches a listing that already
-- exists, copy in details the listing is missing. It only ever fills empty
-- values; anything already set (including edits made in the backoffice) stays.
-- Input : { competitionId, draft } where draft has the same shape as api_ingest_competition's.
-- Output: { filled: text[], competition }. `filled` names the camelCase fields that were set.
-- The status is never touched. Raises 22023 when the listing does not exist.
CREATE OR REPLACE FUNCTION api_fill_competition_gaps(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  draft jsonb := coalesce(payload -> 'draft', '{}'::jsonb);
  v_old competitions;
  v_new competitions;
  v_promoter text := nullif(left(btrim(coalesce(draft ->> 'promoter', '')), 200), '');
  v_description text := nullif(btrim(coalesce(draft ->> 'description', '')), '');
  v_eligibility text := nullif(left(btrim(coalesce(draft ->> 'eligibility', '')), 200), '');
  v_terms_url text := nullif(btrim(coalesce(draft ->> 'termsUrl', '')), '');
  v_prize_description text := nullif(btrim(coalesce(draft ->> 'prizeDescription', '')), '');
  v_start_date date;
  v_end_date date;
  v_prize numeric;
  v_winners int;
  v_min_age int;
  v_purchase boolean;
  v_account boolean;
  v_requirements text[] := '{}';
  v_type_id uuid;
  v_questions_changed boolean;
  v_filled text[] := '{}';
BEGIN
  SELECT * INTO v_old FROM competitions WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;

  -- Malformed values become NULL, as in api_ingest_competition.
  BEGIN
    IF nullif(draft ->> 'startDate', '') IS NOT NULL THEN v_start_date := (draft ->> 'startDate')::date; END IF;
  EXCEPTION WHEN others THEN v_start_date := NULL; END;
  BEGIN
    IF nullif(draft ->> 'endDate', '') IS NOT NULL THEN v_end_date := (draft ->> 'endDate')::date; END IF;
  EXCEPTION WHEN others THEN v_end_date := NULL; END;
  BEGIN
    IF nullif(draft ->> 'prizeValue', '') IS NOT NULL THEN v_prize := (draft ->> 'prizeValue')::numeric; END IF;
  EXCEPTION WHEN others THEN v_prize := NULL; END;
  IF (draft ->> 'winnersCount') ~ '^[0-9]{1,6}$' AND (draft ->> 'winnersCount')::int BETWEEN 1 AND 100000 THEN
    v_winners := (draft ->> 'winnersCount')::int;
  END IF;
  IF (draft ->> 'minAge') ~ '^[0-9]{1,3}$' AND (draft ->> 'minAge')::int BETWEEN 1 AND 120 THEN
    v_min_age := (draft ->> 'minAge')::int;
  END IF;
  IF draft ->> 'purchaseRequired' IN ('true', 'false') THEN v_purchase := (draft ->> 'purchaseRequired')::boolean; END IF;
  IF draft ->> 'accountRequired' IN ('true', 'false') THEN v_account := (draft ->> 'accountRequired')::boolean; END IF;
  IF v_terms_url IS NOT NULL AND v_terms_url !~* '^https?://' THEN v_terms_url := NULL; END IF;
  IF jsonb_typeof(draft -> 'entryRequirements') = 'array' THEN
    SELECT coalesce(array_agg(req), '{}') INTO v_requirements
    FROM (
      SELECT DISTINCT left(btrim(value), 120) AS req
      FROM jsonb_array_elements_text(draft -> 'entryRequirements') AS value
      WHERE btrim(value) <> ''
      LIMIT 8
    ) AS reqs;
  END IF;
  IF nullif(draft ->> 'competitionType', '') IS NOT NULL THEN
    SELECT id INTO v_type_id FROM competition_types WHERE slug = draft ->> 'competitionType' LIMIT 1;
  END IF;

  -- Entry questions are filled per question (see competition_questions_fill):
  -- missing ones are added, existing ones are never overwritten or reordered.
  v_questions_changed := competition_questions_fill(v_id, competition_questions_normalise(draft -> 'entryQuestions'));
  UPDATE competitions SET
    promoter = coalesce(promoter, v_promoter),
    promoter_norm = CASE WHEN promoter IS NULL AND v_promoter IS NOT NULL
                         THEN competition_title_key(v_promoter) ELSE promoter_norm END,
    description = CASE WHEN coalesce(description, '') = '' AND v_description IS NOT NULL
                       THEN v_description ELSE description END,
    start_date = coalesce(start_date, v_start_date),
    end_date = coalesce(end_date, v_end_date),
    prize_value = coalesce(prize_value, v_prize),
    prize_description = coalesce(prize_description, v_prize_description),
    winners_count = coalesce(winners_count, v_winners),
    min_age = coalesce(min_age, v_min_age),
    eligibility = coalesce(eligibility, v_eligibility),
    purchase_required = coalesce(purchase_required, v_purchase),
    account_required = coalesce(account_required, v_account),
    terms_url = coalesce(terms_url, v_terms_url),
    competition_type_id = coalesce(competition_type_id, v_type_id),
    entry_requirements = CASE WHEN coalesce(array_length(entry_requirements, 1), 0) = 0
                              THEN v_requirements ELSE entry_requirements END
  WHERE id = v_id
  RETURNING * INTO v_new;

  IF v_new.promoter IS DISTINCT FROM v_old.promoter THEN v_filled := array_append(v_filled, 'promoter'); END IF;
  IF v_new.description IS DISTINCT FROM v_old.description THEN v_filled := array_append(v_filled, 'description'); END IF;
  IF v_new.start_date IS DISTINCT FROM v_old.start_date THEN v_filled := array_append(v_filled, 'startDate'); END IF;
  IF v_new.end_date IS DISTINCT FROM v_old.end_date THEN v_filled := array_append(v_filled, 'endDate'); END IF;
  IF v_new.prize_value IS DISTINCT FROM v_old.prize_value THEN v_filled := array_append(v_filled, 'prizeValue'); END IF;
  IF v_new.prize_description IS DISTINCT FROM v_old.prize_description THEN v_filled := array_append(v_filled, 'prizeDescription'); END IF;
  IF v_new.winners_count IS DISTINCT FROM v_old.winners_count THEN v_filled := array_append(v_filled, 'winnersCount'); END IF;
  IF v_new.min_age IS DISTINCT FROM v_old.min_age THEN v_filled := array_append(v_filled, 'minAge'); END IF;
  IF v_new.eligibility IS DISTINCT FROM v_old.eligibility THEN v_filled := array_append(v_filled, 'eligibility'); END IF;
  IF v_new.purchase_required IS DISTINCT FROM v_old.purchase_required THEN v_filled := array_append(v_filled, 'purchaseRequired'); END IF;
  IF v_new.account_required IS DISTINCT FROM v_old.account_required THEN v_filled := array_append(v_filled, 'accountRequired'); END IF;
  IF v_new.terms_url IS DISTINCT FROM v_old.terms_url THEN v_filled := array_append(v_filled, 'termsUrl'); END IF;
  IF v_new.competition_type_id IS DISTINCT FROM v_old.competition_type_id THEN v_filled := array_append(v_filled, 'competitionType'); END IF;
  IF v_new.entry_requirements IS DISTINCT FROM v_old.entry_requirements THEN v_filled := array_append(v_filled, 'entryRequirements'); END IF;
  IF v_questions_changed THEN v_filled := array_append(v_filled, 'entryQuestions'); END IF;

  RETURN jsonb_build_object('filled', to_jsonb(v_filled), 'competition', competition_json(v_new));
END;
$$;

-- Last: the old single question and answer columns go.
ALTER TABLE competitions DROP COLUMN IF EXISTS entry_question, DROP COLUMN IF EXISTS entry_answer;
