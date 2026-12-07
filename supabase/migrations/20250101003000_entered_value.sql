-- 30: entered value.
--
-- directory_aggregates (and so api_list_competitions and api_competitions_summary) also
-- returns enteredValue: the sum of prize_value over the caller's Entered listings, with
-- the same scope as `counts` (search and chips, every tracking tab). Listings with no
-- stated prize value add nothing. Signed out, nothing is Entered, so it is 0.

-- directory_aggregates: as migration 29, plus enteredValue.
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
    'enteredValue', (
      SELECT coalesce(sum(c.prize_value), 0)
      FROM dr r
      JOIN competitions c ON c.id = r.r_id
      WHERE r.r_in_chips AND r.r_tracking = 'entered'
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
