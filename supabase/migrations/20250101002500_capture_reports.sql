-- 25: capture reports.
--
-- The extension's captures are spooled to files and processed one at a time, so
-- the extension no longer hears whether a capture worked. This table is the
-- record the backoffice reads instead. One row per capture id (written only by
-- ingest-api, on every state change of the spool file).
--
-- Two URLs are kept on purpose: page_url is the page the capture was taken from
-- (a forum thread, say) and entry_url is the competition's own entry link. They
-- can differ. competitions lists every listing found, each with its own url.
-- page_text is kept only while a capture has failed, so the page can be checked
-- by hand; it is cleared once the capture is done.
CREATE TABLE IF NOT EXISTS capture_reports (
  id uuid PRIMARY KEY,
  page_url text NOT NULL,
  page_title text NOT NULL DEFAULT '',
  entry_url text,
  captured_at timestamptz NOT NULL,
  status text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  error text,
  competitions jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  page_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capture_reports_status_check
    CHECK (status IN ('pending', 'processing', 'done', 'failed'))
);
CREATE INDEX IF NOT EXISTS capture_reports_status_idx
  ON capture_reports (status, updated_at DESC);
ALTER TABLE capture_reports ENABLE ROW LEVEL SECURITY;
-- api_report_capture: upsert a capture's state (called by ingest-api).
-- Input : { id, pageUrl, pageTitle?, entryUrl?, capturedAt?, status, attempts?, error?,
--           competitions?, warnings?, pageText?, updatedAt? }
-- Output: { id, status, applied } where applied is false for a stale event.
-- An event older than the stored updated_at is ignored. page_text keeps its old
-- value when the event has none, and is cleared when the status is done.
CREATE OR REPLACE FUNCTION api_report_capture(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
  v_page_url text := btrim(coalesce(payload ->> 'pageUrl', ''));
  v_status text := coalesce(payload ->> 'status', '');
  v_updated timestamptz := coalesce(nullif(payload ->> 'updatedAt', '')::timestamptz, now());
  v_captured timestamptz := coalesce(nullif(payload ->> 'capturedAt', '')::timestamptz, v_updated);
  v_applied int;
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Capture id is required' USING ERRCODE = '22023';
  END IF;
  IF v_page_url = '' THEN
    RAISE EXCEPTION 'Capture pageUrl is required' USING ERRCODE = '22023';
  END IF;
  IF v_status NOT IN ('pending', 'processing', 'done', 'failed') THEN
    RAISE EXCEPTION 'Unknown capture status' USING ERRCODE = '22023';
  END IF;
  INSERT INTO capture_reports AS r (
    id, page_url, page_title, entry_url, captured_at, status, attempts, error,
    competitions, warnings, page_text, updated_at
  )
  VALUES (
    v_id,
    v_page_url,
    coalesce(payload ->> 'pageTitle', ''),
    nullif(payload ->> 'entryUrl', ''),
    v_captured,
    v_status,
    coalesce((payload ->> 'attempts')::int, 0),
    nullif(payload ->> 'error', ''),
    coalesce(payload -> 'competitions', '[]'::jsonb),
    coalesce(payload -> 'warnings', '[]'::jsonb),
    CASE WHEN v_status = 'done' THEN NULL ELSE payload ->> 'pageText' END,
    v_updated
  )
  ON CONFLICT (id) DO UPDATE SET
    page_url = excluded.page_url,
    page_title = excluded.page_title,
    entry_url = excluded.entry_url,
    status = excluded.status,
    attempts = excluded.attempts,
    error = excluded.error,
    competitions = excluded.competitions,
    warnings = excluded.warnings,
    page_text = CASE WHEN excluded.status = 'done' THEN NULL ELSE coalesce(excluded.page_text, r.page_text) END,
    updated_at = excluded.updated_at
  WHERE r.updated_at <= excluded.updated_at;
  GET DIAGNOSTICS v_applied = ROW_COUNT;
  RETURN jsonb_build_object('id', v_id, 'status', v_status, 'applied', v_applied > 0);
END;
$$;
-- api_clear_capture: delete a capture's report row (called by ingest-api).
-- Input : { id }
-- Output: { id }
CREATE OR REPLACE FUNCTION api_clear_capture(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
BEGIN
  DELETE FROM capture_reports WHERE id = v_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Capture not found' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('id', v_id);
END;
$$;
-- api_review_captures: backoffice list of captures.
-- Input : { status?: pending|processing|done|failed|all, limit? (1-200), offset? }
-- Output: { items[], total, counts{pending,processing,done,failed} }, newest first.
-- Items carry hasPageText, never the text itself (see api_get_capture_page).
-- counts always cover the whole table, whatever the filter.
CREATE OR REPLACE FUNCTION api_review_captures(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_status text := coalesce(nullif(payload ->> 'status', ''), 'all');
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 50), 1), 200);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
BEGIN
  IF v_status NOT IN ('pending', 'processing', 'done', 'failed', 'all') THEN
    v_status := 'all';
  END IF;
  RETURN (
    WITH matching AS (
      SELECT c.*
      FROM capture_reports c
      WHERE v_status = 'all' OR c.status = v_status
    ),
    paged AS (
      SELECT * FROM matching ORDER BY captured_at DESC, id LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id,
          'pageUrl', p.page_url,
          'pageTitle', p.page_title,
          'entryUrl', p.entry_url,
          'capturedAt', p.captured_at,
          'status', p.status,
          'attempts', p.attempts,
          'error', p.error,
          'competitions', p.competitions,
          'warnings', p.warnings,
          'hasPageText', p.page_text IS NOT NULL,
          'createdAt', p.created_at,
          'updatedAt', p.updated_at
        ) ORDER BY p.captured_at DESC, p.id)
        FROM paged p
      ), '[]'::jsonb),
      'total', (SELECT count(*) FROM matching),
      'counts', jsonb_build_object(
        'pending', (SELECT count(*) FROM capture_reports WHERE status = 'pending'),
        'processing', (SELECT count(*) FROM capture_reports WHERE status = 'processing'),
        'done', (SELECT count(*) FROM capture_reports WHERE status = 'done'),
        'failed', (SELECT count(*) FROM capture_reports WHERE status = 'failed')
      )
    )
  );
END;
$$;
-- api_get_capture_page: the stored page text for one capture.
-- Input : { id }
-- Output: { id, pageUrl, pageTitle, pageText } or null when there is no such capture.
CREATE OR REPLACE FUNCTION api_get_capture_page(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'pageUrl', c.page_url,
    'pageTitle', c.page_title,
    'pageText', c.page_text
  )
  FROM capture_reports c
  WHERE c.id = nullif(payload ->> 'id', '')::uuid;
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
