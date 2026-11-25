-- Redefines api_fill_competition_gaps from migration 6 (fill_gaps) so that a draft
-- with an answer but no question (a forum post that only says "Answer: X") can
-- fill the answer of a listing that has no question yet.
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
  v_question text := nullif(btrim(coalesce(draft ->> 'entryQuestion', '')), '');
  v_answer text := nullif(btrim(coalesce(draft ->> 'entryAnswer', '')), '');
  v_start_date date;
  v_end_date date;
  v_prize numeric;
  v_winners int;
  v_min_age int;
  v_purchase boolean;
  v_account boolean;
  v_requirements text[] := '{}';
  v_type_id uuid;
  v_take_question boolean;
  v_take_answer boolean;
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

  -- A question and its answer travel together. An answer is only taken for the
  -- question the listing already has, never paired with a different one.
  v_take_question := v_old.entry_question IS NULL AND v_question IS NOT NULL;
  v_take_answer := v_old.entry_answer IS NULL AND v_answer IS NOT NULL AND (
    v_take_question
    OR (v_old.entry_question IS NOT NULL AND v_question IS NOT NULL
        AND competition_title_key(v_old.entry_question) = competition_title_key(v_question))
    OR (v_old.entry_question IS NULL AND v_question IS NULL)
  );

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
                              THEN v_requirements ELSE entry_requirements END,
    entry_question = CASE WHEN v_take_question THEN v_question ELSE entry_question END,
    entry_answer = CASE WHEN v_take_answer THEN v_answer ELSE entry_answer END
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
  IF v_new.entry_question IS DISTINCT FROM v_old.entry_question THEN v_filled := array_append(v_filled, 'entryQuestion'); END IF;
  IF v_new.entry_answer IS DISTINCT FROM v_old.entry_answer THEN v_filled := array_append(v_filled, 'entryAnswer'); END IF;

  RETURN jsonb_build_object('filled', to_jsonb(v_filled), 'competition', competition_json(v_new));
END;
$$;
