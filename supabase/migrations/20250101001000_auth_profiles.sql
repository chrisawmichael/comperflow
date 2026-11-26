-- Auth: link public.users to Supabase Auth, create profiles by trigger, enable
-- row level security and close the PostgREST door on the api_* functions.
-- Idempotent: safe to re-run.
-- 1. Profiles belong to auth users. Rows with no auth user (the old demo user)
-- are removed; their tracking and comments cascade.
DELETE FROM users WHERE id NOT IN (SELECT id FROM auth.users);
ALTER TABLE users ALTER COLUMN id DROP DEFAULT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_id_auth_fk' AND conrelid = 'public.users'::regclass) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_id_auth_fk FOREIGN KEY (id) REFERENCES auth.users (id) ON DELETE CASCADE;
  END IF;
END
$$;
-- 2. Create or sync the profile when an auth user is created or changes email.
CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.users (id, email, display_name)
  VALUES (
    NEW.id,
    coalesce(NEW.email, NEW.id::text || '@no-email.invalid'),
    coalesce(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      split_part(coalesce(NEW.email, NEW.id::text || '@no-email.invalid'), '@', 1)
    )
  )
  ON CONFLICT (id) DO NOTHING;
  IF TG_OP = 'UPDATE' AND NEW.email IS NOT NULL THEN
    UPDATE public.users SET email = NEW.email WHERE id = NEW.id AND email IS DISTINCT FROM NEW.email;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();
DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();
-- 3. Backfill profiles for auth users that already exist.
INSERT INTO users (id, email, display_name)
SELECT
  u.id,
  coalesce(u.email, u.id::text || '@no-email.invalid'),
  coalesce(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'name',
    split_part(coalesce(u.email, u.id::text || '@no-email.invalid'), '@', 1)
  )
FROM auth.users u
ON CONFLICT (id) DO NOTHING;
-- 4. Row level security (applies to anon/authenticated through PostgREST; the
-- API's own database role bypasses it).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE competition_tracking ENABLE ROW LEVEL SECURITY;
ALTER TABLE competition_comments ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    DROP POLICY IF EXISTS users_select_own ON users;
    CREATE POLICY users_select_own ON users FOR SELECT TO authenticated
      USING (id = (SELECT auth.uid()));

    DROP POLICY IF EXISTS tracking_own ON competition_tracking;
    CREATE POLICY tracking_own ON competition_tracking FOR ALL TO authenticated
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));

    DROP POLICY IF EXISTS comments_select_all ON competition_comments;
    CREATE POLICY comments_select_all ON competition_comments FOR SELECT TO anon, authenticated
      USING (true);
    DROP POLICY IF EXISTS comments_insert_own ON competition_comments;
    CREATE POLICY comments_insert_own ON competition_comments FOR INSERT TO authenticated
      WITH CHECK (user_id = (SELECT auth.uid()));
    DROP POLICY IF EXISTS comments_update_own ON competition_comments;
    CREATE POLICY comments_update_own ON competition_comments FOR UPDATE TO authenticated
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));
    DROP POLICY IF EXISTS comments_delete_own ON competition_comments;
    CREATE POLICY comments_delete_own ON competition_comments FOR DELETE TO authenticated
      USING (user_id = (SELECT auth.uid()));
  END IF;
END
$$;
-- 5. Identity lookup used by the API to confirm a token's user still exists.
CREATE OR REPLACE FUNCTION api_auth_identity(payload jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'emailVerified', u.email_confirmed_at IS NOT NULL
  )
  FROM auth.users u
  WHERE u.id = (payload ->> 'userId')::uuid
$$;
-- 6. api_* functions are called by the API's database role only, never through
-- PostgREST by anon or authenticated.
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
    WHERE n.nspname = 'public' AND (p.proname LIKE 'api\_%' OR p.proname = 'handle_new_auth_user')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', fn.sig);
    IF roles IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %s', fn.sig, roles);
    END IF;
  END LOOP;
  IF roles IS NOT NULL THEN
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, %s', roles);
  ELSE
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  END IF;
END
$$;
