-- Tracking: the server is the source of truth.
-- 1. directory_rows / directory_aggregates hold the directory's filtering and counting
--    once. api_list_competitions (rows + aggregates) and the new
--    api_competitions_summary (aggregates only) both call them, so the page and the
--    tab totals cannot disagree. api_list_competitions returns exactly what it did in
--    migration 24.
-- 2. api_set_tracking re-reads the listing after the write and returns it as the
--    directory list does (competition_json for the caller, plus siblings), so the
--    response is the confirmation and the client replaces one row with it.

-- directory_rows: every live listing that passes `search` and `includeEnded`, with the
-- caller's tracking state and two flags.
--   r_in_chips: passes the prize-type and entry-route chips (included OR-ed, an
--               exclusion always wins, a listing with no route is only dropped when a
--               route is included by name).
--   r_in_tab  : passes the `trackingState` tab.
-- Input : the api_list_competitions filters (sort and paging are ignored).
-- Output: one row per listing, r_id / r_tracking / r_in_chips / r_in_tab.
CREATE OR REPLACE FUNCTION directory_rows(payload jsonb)
RETURNS TABLE (r_id uuid, r_tracking text, r_in_chips boolean, r_in_tab boolean)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_search text := btrim(coalesce(payload ->> 'search', ''));
  v_labels text[] := '{}';
  v_exclude_labels text[] := '{}';
  v_types text[] := '{}';
  v_exclude_types text[] := '{}';
  v_legacy_label text := nullif(btrim(coalesce(payload ->> 'label', '')), '');
  v_legacy_type text := nullif(btrim(coalesce(payload ->> 'competitionType', '')), '');
  v_tracking text := coalesce(nullif(payload ->> 'trackingState', ''), 'all');
  v_include_ended boolean := coalesce((payload ->> 'includeEnded')::boolean, false);
BEGIN
  SELECT coalesce(array_agg(btrim(value)), '{}')
  INTO v_labels
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(payload -> 'labels') = 'array' THEN payload -> 'labels' ELSE '[]'::jsonb END
  ) AS value
  WHERE btrim(value) <> '';
  IF v_legacy_label IS NOT NULL AND v_legacy_label <> 'all' THEN
    v_labels := v_labels || v_legacy_label;
  END IF;
  SELECT coalesce(array_agg(btrim(value)), '{}')
  INTO v_exclude_labels
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(payload -> 'excludeLabels') = 'array' THEN payload -> 'excludeLabels' ELSE '[]'::jsonb END
  ) AS value
  WHERE btrim(value) <> '';
  SELECT coalesce(array_agg(btrim(value)), '{}')
  INTO v_types
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(payload -> 'competitionTypes') = 'array' THEN payload -> 'competitionTypes' ELSE '[]'::jsonb END
  ) AS value
  WHERE btrim(value) <> '';
  IF v_legacy_type IS NOT NULL AND v_legacy_type <> 'all' THEN
    v_types := v_types || v_legacy_type;
  END IF;
  SELECT coalesce(array_agg(btrim(value)), '{}')
  INTO v_exclude_types
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(payload -> 'excludeCompetitionTypes') = 'array' THEN payload -> 'excludeCompetitionTypes' ELSE '[]'::jsonb END
  ) AS value
  WHERE btrim(value) <> '';

  RETURN QUERY
  SELECT
    c.id,
    coalesce(t.state::text, 'neutral'),
    (cardinality(v_types) = 0 OR ct.slug = ANY(v_types))
      AND (cardinality(v_exclude_types) = 0 OR ct.slug IS NULL OR ct.slug <> ALL(v_exclude_types))
      AND (cardinality(v_labels) = 0 OR EXISTS (
        SELECT 1
        FROM competition_labels cl
        JOIN labels lbl ON lbl.id = cl.label_id
        WHERE cl.competition_id = c.id AND lbl.slug = ANY(v_labels)
      ))
      AND (cardinality(v_exclude_labels) = 0 OR NOT EXISTS (
        SELECT 1
        FROM competition_labels cl
        JOIN labels lbl ON lbl.id = cl.label_id
        WHERE cl.competition_id = c.id AND lbl.slug = ANY(v_exclude_labels)
      )),
    v_tracking = 'all' OR coalesce(t.state::text, 'neutral') = v_tracking
  FROM competitions c
  LEFT JOIN competition_types ct ON ct.id = c.competition_type_id
  LEFT JOIN competition_tracking t ON t.competition_id = c.id AND t.user_id = v_user
  WHERE c.status = 'live'
    AND (v_search = ''
         OR c.title ILIKE '%' || v_search || '%'
         OR c.description ILIKE '%' || v_search || '%')
    AND (v_include_ended OR c.end_date IS NULL OR c.end_date >= current_date);
END;
$$;

-- directory_aggregates: { total, counts, labelFacets, routeFacets } for the same filters.
-- `total` follows chips and tab. `counts` ignores only the tab. The facets ignore both
-- chip rows, so a chip count does not move while the user cycles a chip.
CREATE OR REPLACE FUNCTION directory_aggregates(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH dr AS (
    SELECT * FROM directory_rows(payload)
  ),
  facets AS (
    SELECT lbl.slug AS label, count(*) AS count
    FROM dr r
    JOIN competition_labels cl ON cl.competition_id = r.r_id
    JOIN labels lbl ON lbl.id = cl.label_id
    GROUP BY lbl.slug
  ),
  route_facets AS (
    SELECT ct.slug AS competition_type, count(*) AS count
    FROM dr r
    JOIN competitions c ON c.id = r.r_id
    JOIN competition_types ct ON ct.id = c.competition_type_id
    GROUP BY ct.slug
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM dr WHERE r_in_chips AND r_in_tab),
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'neutral', count(*) FILTER (WHERE r_tracking = 'neutral'),
        'entered', count(*) FILTER (WHERE r_tracking = 'entered'),
        'ignored', count(*) FILTER (WHERE r_tracking = 'ignored')
      ) FROM dr WHERE r_in_chips
    ),
    'labelFacets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('label', label, 'count', count) ORDER BY count DESC, label)
      FROM facets
    ), '[]'::jsonb),
    'routeFacets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('competitionType', competition_type, 'count', count) ORDER BY count DESC, competition_type)
      FROM route_facets
    ), '[]'::jsonb)
  );
$$;

-- api_competitions_summary: the list's total, tab counts and facets, without rows.
-- Input : the api_list_competitions filters, no sort or paging
-- Output: { total, counts{all,neutral,entered,ignored}, labelFacets[], routeFacets[] }
CREATE OR REPLACE FUNCTION api_competitions_summary(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT directory_aggregates(payload);
$$;

-- api_list_competitions: same input and output as migration 24. Only the filtering and
-- aggregation moved into directory_rows / directory_aggregates.
CREATE OR REPLACE FUNCTION api_list_competitions(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_sort text := coalesce(nullif(payload ->> 'sort', ''), 'ending-soon');
  v_direction text := lower(coalesce(nullif(payload ->> 'sortDirection', ''), ''));
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 100), 1), 500);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
  result jsonb;
BEGIN
  IF v_sort NOT IN ('ending-soon', 'newest', 'prize-value', 'title') THEN
    v_sort := 'ending-soon';
  END IF;
  IF v_direction NOT IN ('asc', 'desc') THEN
    v_direction := CASE WHEN v_sort IN ('newest', 'prize-value') THEN 'desc' ELSE 'asc' END;
  END IF;
  WITH filtered AS (
    SELECT c.*
    FROM directory_rows(payload) r
    JOIN competitions c ON c.id = r.r_id
    WHERE r.r_in_chips AND r.r_in_tab
  ),
  ordered AS (
    SELECT
      id,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort = 'ending-soon' AND v_direction = 'asc' THEN end_date END ASC NULLS LAST,
          CASE WHEN v_sort = 'ending-soon' AND v_direction = 'desc' THEN end_date END DESC NULLS LAST,
          CASE WHEN v_sort = 'newest' AND v_direction = 'asc' THEN first_seen_at END ASC,
          CASE WHEN v_sort = 'newest' AND v_direction = 'desc' THEN first_seen_at END DESC,
          CASE WHEN v_sort = 'prize-value' AND v_direction = 'asc' THEN prize_value END ASC NULLS LAST,
          CASE WHEN v_sort = 'prize-value' AND v_direction = 'desc' THEN prize_value END DESC NULLS LAST,
          CASE WHEN v_sort = 'title' AND v_direction = 'asc' THEN lower(title) END ASC,
          CASE WHEN v_sort = 'title' AND v_direction = 'desc' THEN lower(title) END DESC,
          title ASC,
          id ASC
      ) AS rn
    FROM filtered
  ),
  paged AS (
    SELECT * FROM ordered WHERE rn > v_offset AND rn <= v_offset + v_limit
  )
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(competition_json(c, v_user) || jsonb_build_object('siblings', competition_siblings(c)) ORDER BY p.rn)
      FROM paged p JOIN competitions c ON c.id = p.id
    ), '[]'::jsonb)
  ) || directory_aggregates(payload)
  INTO result;
  RETURN result;
END;
$$;

-- api_set_tracking: set a user's tracking state on a listing.
-- Input : { userId, competitionId, state: neutral|entered|ignored }
-- Output: the listing as stored after the write, read back for that user: the same
--         shape as a directory list item (competition_json plus siblings), with
--         `trackingState` the stored state. 'neutral' deletes the row (full reversion).
CREATE OR REPLACE FUNCTION api_set_tracking(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_user uuid := nullif(payload ->> 'userId', '')::uuid;
  v_competition uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_state text := coalesce(payload ->> 'state', 'neutral');
  v_row competitions;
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

  SELECT * INTO v_row FROM competitions WHERE id = v_competition;
  RETURN competition_json(v_row, v_user) || jsonb_build_object('siblings', competition_siblings(v_row));
END;
$$;

-- Same revoke posture as migration 28: these functions are for the API's database role only.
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
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'api\_%' OR p.proname IN ('directory_rows', 'directory_aggregates'))
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn.sig);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn.sig, roles);
    END IF;
  END LOOP;
END
$$;
