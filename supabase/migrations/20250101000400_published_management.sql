-- Published listings management.
--   1. api_review_competition gains a 'save' action: apply the overrides and keep
--      the current status. It cannot set a status, so 'approve' stays the only
--      way to make a listing live. Otherwise identical to migration 4's version.
--   2. api_delete_competition: permanent delete of one listing. Labels, channels,
--      forum links, comments and tracking rows go with it (ON DELETE CASCADE).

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

-- api_delete_competition
-- Input : { competitionId }
-- Output: { deleted: true, id, title }. Raises 22023 when the listing does not exist.
CREATE OR REPLACE FUNCTION api_delete_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_title text;
BEGIN
  DELETE FROM competitions WHERE id = v_id RETURNING title INTO v_title;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown competition' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('deleted', true, 'id', v_id, 'title', v_title);
END;
$$;
