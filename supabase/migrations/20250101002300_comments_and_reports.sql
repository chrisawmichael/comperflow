-- 23: comments and reports.
--
-- Comments already existed end to end (table, RLS, api_add_comment, the thread
-- embedded in api_get_competition) but nothing rendered them. api_add_comment is
-- redefined here to return the same shape api_get_competition sends, so a new
-- comment can be dropped straight into a thread, and to bound the content: the
-- route's 64 KiB body limit is not a comment limit.
--
-- Reports are new. One row per person per listing per reason, so a double submit
-- updates the note instead of queueing the same complaint twice; the partial
-- unique index is what makes that upsert possible.
CREATE TABLE IF NOT EXISTS competition_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id uuid NOT NULL REFERENCES competitions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reason text NOT NULL,
  note text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT competition_reports_reason_check
    CHECK (reason IN ('wrong-prize', 'dead-link', 'wrong-end-date', 'duplicate', 'spam', 'other')),
  CONSTRAINT competition_reports_status_check
    CHECK (status IN ('open', 'resolved', 'dismissed'))
);

CREATE UNIQUE INDEX IF NOT EXISTS competition_reports_open_once
  ON competition_reports (competition_id, user_id, reason)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS competition_reports_status_idx
  ON competition_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS competition_reports_comp_idx
  ON competition_reports (competition_id);

-- Reports are read and written only through the API's database role. RLS is on
-- with no policies, so a direct anon/authenticated client sees nothing.
ALTER TABLE competition_reports ENABLE ROW LEVEL SECURITY;

-- api_get_competition: unchanged from migration 1 except each comment now carries
-- its competitionId, which is what the shared CompetitionComment type expects.
CREATE OR REPLACE FUNCTION api_get_competition(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'competition', competition_json(c, nullif(payload ->> 'userId', '')::uuid),
    'channels', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ch.id,
        'url', ch.url,
        'canonicalUrl', ch.canonical_url,
        'source', ch.source,
        'discoveredAt', ch.discovered_at,
        'mergeTier', ch.merge_tier,
        'mergeSimilarity', ch.merge_similarity
      ) ORDER BY ch.discovered_at)
      FROM competition_channels ch
      WHERE ch.competition_id = c.id
    ), '[]'::jsonb),
    'forums', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cf.id,
        'forumId', f.id,
        'forumSlug', f.slug,
        'forumName', f.name,
        'threadUrl', cf.thread_url,
        'threadTitle', cf.thread_title,
        'discoveredAt', cf.discovered_at
      ) ORDER BY cf.discovered_at)
      FROM competition_forums cf
      JOIN forums f ON f.id = cf.forum_id
      WHERE cf.competition_id = c.id
    ), '[]'::jsonb),
    'comments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cm.id,
        'competitionId', cm.competition_id,
        'userId', cm.user_id,
        'userName', u.display_name,
        'parentId', cm.parent_id,
        'content', cm.content,
        'isPinned', cm.is_pinned,
        'createdAt', cm.created_at,
        'updatedAt', cm.updated_at
      ) ORDER BY cm.is_pinned DESC, cm.created_at ASC)
      FROM competition_comments cm
      JOIN users u ON u.id = cm.user_id
      WHERE cm.competition_id = c.id
    ), '[]'::jsonb)
  )
  FROM competitions c
  WHERE c.id = (payload ->> 'competitionId')::uuid;
$$;

-- api_add_comment: post a comment or a reply. Same output shape as the comments
-- in api_get_competition (id, userId, userName, parentId, content, isPinned,
-- createdAt, updatedAt). Content is trimmed and limited to 2000 characters.
CREATE OR REPLACE FUNCTION api_add_comment(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_comp_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_user_id uuid := nullif(payload ->> 'userId', '')::uuid;
  v_parent_id uuid := nullif(payload ->> 'parentId', '')::uuid;
  v_content text := btrim(coalesce(payload ->> 'content', ''));
  v_comment competition_comments;
BEGIN
  IF v_content = '' THEN
    RAISE EXCEPTION 'Comment content cannot be empty' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_content) > 2000 THEN
    RAISE EXCEPTION 'Comment is too long (2000 characters max)' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_comp_id) THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = v_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = '22023';
  END IF;
  IF v_parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM competition_comments WHERE id = v_parent_id AND competition_id = v_comp_id) THEN
    RAISE EXCEPTION 'Parent comment not found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO competition_comments (competition_id, user_id, parent_id, content)
  VALUES (v_comp_id, v_user_id, v_parent_id, v_content)
  RETURNING * INTO v_comment;

  RETURN jsonb_build_object(
    'id', v_comment.id,
    'competitionId', v_comment.competition_id,
    'userId', v_comment.user_id,
    'userName', (SELECT display_name FROM users WHERE id = v_comment.user_id),
    'parentId', v_comment.parent_id,
    'content', v_comment.content,
    'isPinned', v_comment.is_pinned,
    'createdAt', v_comment.created_at,
    'updatedAt', v_comment.updated_at
  );
END;
$$;

-- api_report_competition: a signed-in person flags a listing.
-- Input : { competitionId, userId, reason, note? }
-- Output: { id, competitionId, reason, note, status, createdAt }
-- A second open report for the same listing and reason updates its note.
CREATE OR REPLACE FUNCTION api_report_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_comp_id uuid := nullif(payload ->> 'competitionId', '')::uuid;
  v_user_id uuid := nullif(payload ->> 'userId', '')::uuid;
  v_reason text := btrim(coalesce(payload ->> 'reason', ''));
  v_note text := nullif(left(btrim(coalesce(payload ->> 'note', '')), 500), '');
  v_report competition_reports;
BEGIN
  IF v_reason NOT IN ('wrong-prize', 'dead-link', 'wrong-end-date', 'duplicate', 'spam', 'other') THEN
    RAISE EXCEPTION 'Unknown report reason' USING ERRCODE = '22023';
  END IF;
  IF v_comp_id IS NULL OR NOT EXISTS (SELECT 1 FROM competitions WHERE id = v_comp_id) THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = '22023';
  END IF;
  IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE id = v_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = '22023';
  END IF;

  INSERT INTO competition_reports (competition_id, user_id, reason, note)
  VALUES (v_comp_id, v_user_id, v_reason, v_note)
  ON CONFLICT (competition_id, user_id, reason) WHERE status = 'open'
  DO UPDATE SET note = coalesce(excluded.note, competition_reports.note)
  RETURNING * INTO v_report;

  RETURN jsonb_build_object(
    'id', v_report.id,
    'competitionId', v_report.competition_id,
    'reason', v_report.reason,
    'note', v_report.note,
    'status', v_report.status,
    'createdAt', v_report.created_at
  );
END;
$$;

-- api_review_reports: backoffice triage list.
-- Input : { status?: open|resolved|dismissed|all, limit? (1-200), offset? }
-- Output: { items[], total }, newest first, with the listing and reporter.
CREATE OR REPLACE FUNCTION api_review_reports(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_status text := coalesce(nullif(payload ->> 'status', ''), 'open');
  v_limit int := least(greatest(coalesce((payload ->> 'limit')::int, 50), 1), 200);
  v_offset int := greatest(coalesce((payload ->> 'offset')::int, 0), 0);
BEGIN
  IF v_status NOT IN ('open', 'resolved', 'dismissed', 'all') THEN
    v_status := 'open';
  END IF;

  RETURN (
    WITH matching AS (
      SELECT r.*
      FROM competition_reports r
      WHERE v_status = 'all' OR r.status = v_status
    ),
    paged AS (
      SELECT * FROM matching ORDER BY created_at DESC, id LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id,
          'competitionId', p.competition_id,
          'competitionTitle', c.title,
          'competitionUrl', c.url,
          'competitionStatus', c.status,
          'reason', p.reason,
          'note', p.note,
          'status', p.status,
          'createdAt', p.created_at,
          'resolvedAt', p.resolved_at,
          'reporterName', u.display_name
        ) ORDER BY p.created_at DESC, p.id)
        FROM paged p
        JOIN competitions c ON c.id = p.competition_id
        JOIN users u ON u.id = p.user_id
      ), '[]'::jsonb),
      'total', (SELECT count(*) FROM matching)
    )
  );
END;
$$;

-- api_resolve_report: close or reopen a report (admin, called by ingest-api).
-- Input : { reportId, status: open|resolved|dismissed, userId }
-- Output: { id, status, resolvedAt }
CREATE OR REPLACE FUNCTION api_resolve_report(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid := nullif(payload ->> 'reportId', '')::uuid;
  v_status text := coalesce(nullif(payload ->> 'status', ''), '');
  v_report competition_reports;
BEGIN
  IF v_status NOT IN ('open', 'resolved', 'dismissed') THEN
    RAISE EXCEPTION 'Unknown report status' USING ERRCODE = '22023';
  END IF;

  UPDATE competition_reports SET
    status = v_status,
    resolved_at = CASE WHEN v_status = 'open' THEN NULL ELSE now() END,
    resolved_by = CASE WHEN v_status = 'open' THEN NULL ELSE nullif(payload ->> 'userId', '')::uuid END
  WHERE id = v_id
  RETURNING * INTO v_report;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'id', v_report.id,
    'status', v_report.status,
    'resolvedAt', v_report.resolved_at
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
