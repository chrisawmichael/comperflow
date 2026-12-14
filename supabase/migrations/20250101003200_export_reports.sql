-- The personal-data export also lists the reader reports the user sent
-- (competition_reports.user_id), which the first version left out. Idempotent.
-- Grants are unchanged: CREATE OR REPLACE keeps the revokes from the account_data migration.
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
    ), '[]'::jsonb),
    'reports', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'competitionId', r.competition_id,
        'competitionTitle', c.title,
        'reason', r.reason,
        'note', r.note,
        'status', r.status,
        'createdAt', r.created_at,
        'resolvedAt', r.resolved_at
      ) ORDER BY r.created_at, r.id)
      FROM public.competition_reports r
      JOIN public.competitions c ON c.id = r.competition_id
      WHERE r.user_id = v_user
    ), '[]'::jsonb)
  );
END
$$;
