-- Sibling entry routes.
-- Since migration 8 (route_listings) one prize entered several ways (Instagram,
-- Facebook, a web form, ...) is stored as one listing per route, with nothing linking
-- them. competition_siblings finds the other live routes of a listing using the Tier 2
-- key: same promoter and same end date. Both must be known, so listings without a
-- promoter or end date never have siblings. A promoter running two different
-- competitions that close on the same day would show as siblings; the backoffice can
-- correct that by editing the promoter or date.
-- api_list_competitions adds `siblings` to each item. Otherwise identical to migration 9.

-- Output: [{ id, title, url, competitionType, competitionTypeName }], ordered by type name.
CREATE OR REPLACE FUNCTION competition_siblings(c competitions)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'title', s.title,
      'url', s.url,
      'competitionType', ct.slug,
      'competitionTypeName', ct.name
    ) ORDER BY ct.name NULLS LAST, s.first_seen_at), '[]'::jsonb)
  FROM competitions s
  LEFT JOIN competition_types ct ON ct.id = s.competition_type_id
  WHERE coalesce(c.promoter_norm, '') <> ''
    AND c.end_date IS NOT NULL
    AND s.id <> c.id
    AND s.status = 'live'
    AND s.promoter_norm = c.promoter_norm
    AND s.end_date = c.end_date;
$$;

-- api_list_competitions: the public directory query (public app, :4200).
-- Input : { userId?, search?, label?, competitionType?, trackingState?,
--           sort?: ending-soon|newest|prize-value|title,
--           sortDirection?: asc|desc, includeEnded?,
--           limit? (1-500, default 100), offset? }
-- Output: { items[] (each with siblings[]), total, counts{all,neutral,entered,ignored}, labelFacets[] }
-- Default direction per sort: ending-soon asc, newest desc, prize-value desc, title asc.
-- Rows with no end date or prize value come last in either direction.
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
  v_direction text := lower(coalesce(nullif(payload ->> 'sortDirection', ''), ''));
  v_include_ended boolean := coalesce((payload ->> 'includeEnded')::boolean, false);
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
    FROM candidates c
    JOIN competition_labels cl ON cl.competition_id = c.id
    JOIN labels lbl ON lbl.id = cl.label_id
    GROUP BY lbl.slug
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
    ), '[]'::jsonb)
  )
  INTO result;

  RETURN result;
END;
$$;
