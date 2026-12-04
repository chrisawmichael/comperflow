-- 28: capture pages per listing.
--
-- Every capture already records the page it was taken from (capture_reports.page_url
-- and page_title, set by capture-api from the tab, not by the model) and the ids of
-- the listings it produced (capture_reports.competitions[].competitionId). This
-- function joins the two so the backoffice can show, for any listing, every page it
-- was captured from, whatever the model decided about the page.
--
-- It is admin-only (read-api /api/review/competition-captures); the public listing
-- page does not get it.

CREATE INDEX IF NOT EXISTS capture_reports_competitions_idx
  ON capture_reports USING gin (competitions jsonb_path_ops);

-- api_competition_captures: the captures that produced one listing, newest first.
-- Input : { competitionId }
-- Output: { items: [{ id, pageUrl, pageTitle, pageType, status, capturedAt }] }
CREATE OR REPLACE FUNCTION api_competition_captures(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'pageUrl', c.page_url,
        'pageTitle', c.page_title,
        'pageType', c.page_type,
        'status', c.status,
        'capturedAt', c.captured_at
      ) ORDER BY c.captured_at DESC, c.id)
      FROM capture_reports c
      WHERE c.competitions @> jsonb_build_array(
        jsonb_build_object('competitionId', nullif(payload ->> 'competitionId', ''))
      )
    ), '[]'::jsonb)
  );
$$;

-- Same revoke posture as migration 22: api_* functions are for the API's database role only.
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
