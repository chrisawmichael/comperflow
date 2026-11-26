-- Account data: personal-data export and account deletion for the signed-in user.
-- Both functions are called by the API's database role only. Idempotent.
-- 1. Export everything the app holds about one user. NULL when the user is unknown.
-- The password hash (auth.users.encrypted_password) is never selected.
CREATE OR REPLACE FUNCTION api_export_my_data(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (payload ->> 'userId')::uuid;
  v_auth record;
  v_profile record;
BEGIN
  SELECT u.email, u.email_confirmed_at, u.last_sign_in_at INTO v_auth
  FROM auth.users u WHERE u.id = v_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT p.id, p.email, p.display_name, p.created_at INTO v_profile
  FROM public.users p WHERE p.id = v_user;
  RETURN jsonb_build_object(
    'exportedAt', now(),
    'profile', jsonb_build_object(
      'id', v_user,
      'email', coalesce(v_profile.email, v_auth.email),
      'displayName', v_profile.display_name,
      'createdAt', v_profile.created_at
    ),
    'signIn', jsonb_build_object(
      'emailConfirmedAt', v_auth.email_confirmed_at,
      'lastSignInAt', v_auth.last_sign_in_at,
      'methods', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'provider', i.provider,
          'providerId', i.provider_id,
          'createdAt', i.created_at,
          'lastSignInAt', i.last_sign_in_at
        ) ORDER BY i.created_at)
        FROM auth.identities i WHERE i.user_id = v_user
      ), '[]'::jsonb)
    ),
    'tracking', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'competitionId', t.competition_id,
        'competitionTitle', c.title,
        'state', t.state,
        'updatedAt', t.updated_at
      ) ORDER BY t.updated_at, t.competition_id)
      FROM public.competition_tracking t
      JOIN public.competitions c ON c.id = t.competition_id
      WHERE t.user_id = v_user
    ), '[]'::jsonb),
    'comments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'competitionId', m.competition_id,
        'competitionTitle', c.title,
        'parentId', m.parent_id,
        'content', m.content,
        'isPinned', m.is_pinned,
        'createdAt', m.created_at,
        'updatedAt', m.updated_at
      ) ORDER BY m.created_at, m.id)
      FROM public.competition_comments m
      JOIN public.competitions c ON c.id = m.competition_id
      WHERE m.user_id = v_user
    ), '[]'::jsonb)
  );
END
$$;
-- 2. Delete the account. Removing the auth.users row cascades to the profile,
-- tracking, comments (and replies under them) and GoTrue's own tables, in one
-- transaction. The typed email must match the account's email.
CREATE OR REPLACE FUNCTION api_delete_account(payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (payload ->> 'userId')::uuid;
  v_confirm text := lower(btrim(coalesce(payload ->> 'confirmEmail', '')));
  v_email text;
  v_found boolean;
  v_comments integer;
  v_replies integer;
  v_tracking integer;
BEGIN
  SELECT true, coalesce(u.email, p.email) INTO v_found, v_email
  FROM auth.users u
  LEFT JOIN public.users p ON p.id = u.id
  WHERE u.id = v_user;
  IF v_found IS NOT TRUE THEN
    RETURN jsonb_build_object('deleted', false, 'commentsDeleted', 0, 'repliesDeleted', 0, 'trackingDeleted', 0);
  END IF;
  IF v_confirm = '' OR v_confirm IS DISTINCT FROM lower(btrim(coalesce(v_email, ''))) THEN
    RAISE EXCEPTION 'Confirmation email does not match' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_comments FROM public.competition_comments WHERE user_id = v_user;
  SELECT count(*) INTO v_tracking FROM public.competition_tracking WHERE user_id = v_user;
  WITH RECURSIVE thread AS (
    SELECT c.id, c.user_id FROM public.competition_comments c WHERE c.user_id = v_user
    UNION
    SELECT r.id, r.user_id FROM public.competition_comments r JOIN thread t ON r.parent_id = t.id
  )
  SELECT count(*) INTO v_replies FROM thread WHERE user_id <> v_user;
  DELETE FROM auth.users WHERE id = v_user;
  RETURN jsonb_build_object(
    'deleted', true,
    'commentsDeleted', v_comments,
    'repliesDeleted', v_replies,
    'trackingDeleted', v_tracking
  );
END
$$;
-- 3. Not callable through PostgREST by anon or authenticated.
DO $$
DECLARE
  fn text;
  roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles
  FROM pg_roles WHERE rolname IN ('anon', 'authenticated');
  FOREACH fn IN ARRAY ARRAY['public.api_export_my_data(jsonb)', 'public.api_delete_account(jsonb)']
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn, roles);
    END IF;
  END LOOP;
END
$$;
