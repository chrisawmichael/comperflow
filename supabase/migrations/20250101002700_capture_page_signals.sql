-- 27: capture page signals.
--
-- The capture model now lists the signs it saw that a page is a forum or discussion
-- page (usernames, post counts, "Quote" links, a forum url) before it explains itself
-- and picks a page type. page_signals keeps that list so a misclassified page shows
-- what the model did and did not notice. page_reason now holds up to 1000 characters
-- (two or three sentences) instead of 240.

ALTER TABLE capture_reports ADD COLUMN IF NOT EXISTS page_signals jsonb NOT NULL DEFAULT '[]'::jsonb;

-- api_report_capture: as migration 26, plus pageSignals; pageReason up to 1000 characters.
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
  v_page_type text := nullif(payload ->> 'pageType', '');
  v_page_signals jsonb := CASE WHEN jsonb_typeof(payload -> 'pageSignals') = 'array' THEN payload -> 'pageSignals' ELSE '[]'::jsonb END;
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
  IF v_page_type IS NOT NULL AND v_page_type NOT IN ('competition', 'forum', 'other') THEN
    v_page_type := NULL;
  END IF;

  INSERT INTO capture_reports AS r (
    id, page_url, page_title, entry_url, page_type, page_reason, page_signals, captured_at, status, attempts, error,
    competitions, warnings, page_text, updated_at
  )
  VALUES (
    v_id,
    v_page_url,
    coalesce(payload ->> 'pageTitle', ''),
    nullif(payload ->> 'entryUrl', ''),
    v_page_type,
    left(nullif(btrim(coalesce(payload ->> 'pageReason', '')), ''), 1000),
    v_page_signals,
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
    page_type = excluded.page_type,
    page_reason = excluded.page_reason,
    page_signals = excluded.page_signals,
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

-- api_review_captures: as migration 26, plus pageSignals on each item.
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
          'pageType', p.page_type,
          'pageReason', p.page_reason,
          'pageSignals', p.page_signals,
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
