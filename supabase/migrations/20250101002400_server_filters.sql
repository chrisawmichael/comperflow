-- Server-side directory filters.
-- The public app used to download up to 500 live listings and filter them in the
-- browser, so a search only ever matched rows it had already downloaded. The
-- directory query now takes every chip: included prize types (`labels`) and
-- entry routes (`competitionTypes`), the same two as exclusions, and returns a
-- `routeFacets` count per entry route next to `labelFacets`.
-- Included values are OR-ed within a row, an exclusion always wins, and a
-- listing with no entry route is only dropped when a route is included by name.
-- `label` and `competitionType` (one value each) still work for older callers.
--
-- Input : { userId?, search?, labels[]?, excludeLabels[]?,
--           competitionTypes[]?, excludeCompetitionTypes[]?,
--           label?, competitionType?, trackingState?,
--           sort?: ending-soon|newest|prize-value|title,
--           sortDirection?: asc|desc, includeEnded?,
--           limit? (1-500, default 100), offset? }
-- Output: { items[] (each with siblings[]), total,
--           counts{all,neutral,entered,ignored}, labelFacets[], routeFacets[] }
-- Default direction per sort: ending-soon asc, newest desc, prize-value desc,
-- title asc. Rows with no end date or prize value come last in either direction.
-- Only status 'live' rows are ever returned. `counts` ignores only the tracking
-- tab, so the tab totals follow the chips; `labelFacets` and `routeFacets`
-- ignore both chip rows, so a chip count does not move while the user cycles a
-- chip. All of them apply `search` and `includeEnded`.
CREATE OR REPLACE FUNCTION api_list_competitions(payload jsonb)
RETURNS jsonb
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
  v_sort text := coalesce(nullif(payload ->> 'sort', ''), 'ending-soon');
  v_direction text := lower(coalesce(nullif(payload ->> 'sortDirection', ''), ''));
  v_include_ended boolean := coalesce((payload ->> 'includeEnded')::boolean, false);
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 100), 1), 500);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
  result jsonb;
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

  IF v_sort NOT IN ('ending-soon', 'newest', 'prize-value', 'title') THEN
    v_sort := 'ending-soon';
  END IF;
  IF v_direction NOT IN ('asc', 'desc') THEN
    v_direction := CASE WHEN v_sort IN ('newest', 'prize-value') THEN 'desc' ELSE 'asc' END;
  END IF;

  WITH base AS (
    SELECT c.*
    FROM competitions c
    WHERE c.status = 'live'
      AND (v_search = ''
           OR c.title ILIKE '%' || v_search || '%'
           OR c.description ILIKE '%' || v_search || '%')
      AND (v_include_ended OR c.end_date IS NULL OR c.end_date >= current_date)
  ),
  candidates AS (
    SELECT b.*
    FROM base b
    LEFT JOIN competition_types ct ON ct.id = b.competition_type_id
    WHERE (cardinality(v_types) = 0 OR ct.slug = ANY(v_types))
      AND (cardinality(v_exclude_types) = 0 OR ct.slug IS NULL OR ct.slug <> ALL(v_exclude_types))
  ),
  searched AS (
    SELECT c.*
    FROM candidates c
    WHERE (cardinality(v_labels) = 0 OR EXISTS (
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
      ))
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
  ),
  facets AS (
    SELECT lbl.slug AS label, count(*) AS count
    FROM base c
    JOIN competition_labels cl ON cl.competition_id = c.id
    JOIN labels lbl ON lbl.id = cl.label_id
    GROUP BY lbl.slug
  ),
  route_facets AS (
    SELECT ct.slug AS competition_type, count(*) AS count
    FROM base c
    JOIN competition_types ct ON ct.id = c.competition_type_id
    GROUP BY ct.slug
  )
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(competition_json(c, v_user) || jsonb_build_object('siblings', competition_siblings(c)) ORDER BY p.rn)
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
    ), '[]'::jsonb),
    'routeFacets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('competitionType', competition_type, 'count', count) ORDER BY count DESC, competition_type)
      FROM route_facets
    ), '[]'::jsonb)
  )
  INTO result;

  RETURN result;
END;
$$;
