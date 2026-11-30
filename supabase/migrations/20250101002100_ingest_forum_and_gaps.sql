-- 21: one-call ingest. api_ingest_competition now also fills gaps on a matched
-- listing and links the forum thread the draft came from, in the same
-- transaction, so a capture can no longer leave a listing without its link.
--   ingest_competition_core   the previous api_ingest_competition body (renamed, internal)
--   api_ingest_competition    wrapper: core, then api_fill_competition_gaps when the decision
--                             is not 'inserted', then api_attach_forum_source when payload.forum
--                             is set. Output is the core result plus `filled` (text[]).
-- Input : the core payload plus optional forum { slug, name, threadUrl, threadTitle? }.
-- Re-running this file is safe: the rename only runs while the core does not exist yet.
DO $$
BEGIN
  IF to_regprocedure('ingest_competition_core(jsonb)') IS NULL THEN
    ALTER FUNCTION api_ingest_competition(jsonb) RENAME TO ingest_competition_core;
  END IF;
END
$$;
CREATE OR REPLACE FUNCTION api_ingest_competition(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_result jsonb := ingest_competition_core(payload);
  v_id uuid := (v_result ->> 'competitionId')::uuid;
  v_filled jsonb := '[]'::jsonb;
  v_forum jsonb := payload -> 'forum';
BEGIN
  IF v_result ->> 'decision' <> 'inserted' THEN
    v_filled := coalesce(
      api_fill_competition_gaps(jsonb_build_object('competitionId', v_id, 'draft', payload -> 'draft')) -> 'filled',
      '[]'::jsonb
    );
  END IF;
  IF jsonb_typeof(v_forum) = 'object' THEN
    PERFORM api_attach_forum_source(jsonb_build_object(
      'competitionId', v_id,
      'forumSlug', v_forum -> 'slug',
      'forumName', v_forum -> 'name',
      'threadUrl', v_forum -> 'threadUrl',
      'threadTitle', v_forum -> 'threadTitle'
    ));
  END IF;
  RETURN v_result || jsonb_build_object('filled', v_filled);
END;
$$;
-- Same revoke posture as migration 10: api_* functions are for the API's database role only.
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
    WHERE n.nspname = 'public' AND (p.proname LIKE 'api\_%' OR p.proname = 'ingest_competition_core')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn.sig);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn.sig, roles);
    END IF;
  END LOOP;
END
$$;
