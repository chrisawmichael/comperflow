-- 22: gap fill tops up entry requirements. A capture of a listing that is already
-- stored now adds the entry actions the listing does not have, after the ones it
-- has and in the capture's order, instead of only filling an empty list. That is
-- what lets a re-capture of a page fix a list written before the prompt asked for
-- bonus or extra entries.
--
-- Nothing else changes: a listing's own steps keep their wording and their place,
-- an empty list is still filled whole, and every other field is still
-- fill-only. api_fill_competition_gaps is the only function redefined here.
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
  v_suggested text := nullif(left(btrim(coalesce(draft ->> 'suggestedLabel', '')), 60), '');
  v_start_date date;
  v_draw_date date;
  v_end_date date;
  v_prize numeric;
  v_winners int;
  v_min_age int;
  v_purchase boolean;
  v_account boolean;
  v_requirements text[] := '{}';
  v_type_id uuid;
  v_frequency text := nullif(draft ->> 'entryFrequency', '');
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
    IF nullif(draft ->> 'drawDate', '') IS NOT NULL THEN v_draw_date := (draft ->> 'drawDate')::date; END IF;
  EXCEPTION WHEN others THEN v_draw_date := NULL; END;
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
  IF v_frequency IS NOT NULL AND v_frequency NOT IN ('one-off', 'daily', 'weekly', 'monthly', 'instant') THEN
    v_frequency := NULL;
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
    draw_date = coalesce(draw_date, v_draw_date),
    entry_frequency = coalesce(entry_frequency, v_frequency),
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
    -- Only on a listing that still carries Other, so a reviewer's relabel is not undone.
    suggested_label = CASE WHEN suggested_label IS NULL AND v_suggested IS NOT NULL AND EXISTS (
                             SELECT 1 FROM competition_labels cl JOIN labels l ON l.id = cl.label_id
                             WHERE cl.competition_id = v_id AND l.slug = 'other')
                           THEN v_suggested ELSE suggested_label END,
    -- Fill an empty list whole, otherwise add only the steps the listing does not have.
    -- Existing steps keep their wording and their order; a step that differs only in case
    -- or surrounding spaces counts as the same one.
    entry_requirements = CASE
      WHEN coalesce(array_length(v_requirements, 1), 0) = 0 THEN entry_requirements
      WHEN coalesce(array_length(entry_requirements, 1), 0) = 0 THEN v_requirements
      ELSE (
        WITH merged AS (
          SELECT DISTINCT ON (lower(btrim(step))) btrim(step) AS step, position
          FROM unnest(entry_requirements || v_requirements) WITH ORDINALITY AS all_steps(step, position)
          WHERE btrim(coalesce(step, '')) <> ''
          ORDER BY lower(btrim(step)), position
        )
        SELECT array_agg(step ORDER BY position) FROM merged
      )
    END
  WHERE id = v_id
  RETURNING * INTO v_new;

  IF v_new.promoter IS DISTINCT FROM v_old.promoter THEN v_filled := array_append(v_filled, 'promoter'); END IF;
  IF v_new.description IS DISTINCT FROM v_old.description THEN v_filled := array_append(v_filled, 'description'); END IF;
  IF v_new.start_date IS DISTINCT FROM v_old.start_date THEN v_filled := array_append(v_filled, 'startDate'); END IF;
  IF v_new.end_date IS DISTINCT FROM v_old.end_date THEN v_filled := array_append(v_filled, 'endDate'); END IF;
  IF v_new.draw_date IS DISTINCT FROM v_old.draw_date THEN v_filled := array_append(v_filled, 'drawDate'); END IF;
  IF v_new.entry_frequency IS DISTINCT FROM v_old.entry_frequency THEN v_filled := array_append(v_filled, 'entryFrequency'); END IF;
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
  IF v_new.suggested_label IS DISTINCT FROM v_old.suggested_label THEN v_filled := array_append(v_filled, 'suggestedLabel'); END IF;
  IF v_questions_changed THEN v_filled := array_append(v_filled, 'entryQuestions'); END IF;

  RETURN jsonb_build_object('filled', to_jsonb(v_filled), 'competition', competition_json(v_new));
END;
$$;
-- Same revoke posture as migration 10: api_* functions are for the API's database role only.
DO $$
DECLARE
  fn record;
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles
  FROM pg_roles WHERE rolname IN ('anon', 'authenticated');
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'api\_%'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn.sig);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn.sig, roles);
    END IF;
  END LOOP;
END
$$;
