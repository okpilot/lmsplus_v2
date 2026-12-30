-- #2397: the token of an ended sign-in and a deactivated person get no data at the next request. The
-- API itself checks only the signature and the expiry of an access token.
-- To switch the check off:
--   ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';
-- While it is off, a deactivated person can sign in and read what has no active check of its own.
-- Ban each deactivated person for that time.

-- Definer rights: no client role can read `auth.sessions`.
CREATE FUNCTION private.sign_in_is_live()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    JOIN public.users u ON u.id = s.user_id AND u.deleted_at IS NULL
    WHERE s.id = CASE
        WHEN pg_input_is_valid(auth.jwt() ->> 'session_id', 'uuid')
        THEN (auth.jwt() ->> 'session_id')::uuid
      END
      AND s.user_id = auth.uid()
      AND (s.not_after IS NULL OR s.not_after > now())
  )
$$;
REVOKE EXECUTE ON FUNCTION private.sign_in_is_live() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.sign_in_is_live() TO authenticated;

-- A deactivation and a reactivation end each sign-in of the person. A reactivation also lifts a ban:
-- the app versions before this one set one at a deactivation.
CREATE FUNCTION private.end_sign_ins_on_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM auth.sessions s WHERE s.user_id = NEW.id;
  IF NEW.deleted_at IS NULL THEN
    UPDATE auth.users a SET banned_until = NULL
    WHERE a.id = NEW.id AND a.banned_until IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.end_sign_ins_on_status_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_users_end_sign_ins
  AFTER UPDATE OF deleted_at ON public.users
  FOR EACH ROW
  WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION private.end_sign_ins_on_status_change();

-- Not exposed by the API. PostgREST runs the check as the role of the request, so each role needs it.
CREATE SCHEMA api_guard;
GRANT USAGE ON SCHEMA api_guard TO anon, authenticated, service_role;

CREATE FUNCTION api_guard.check_request()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN;
  END IF;
  IF private.sign_in_is_live() IS NOT TRUE THEN
    RAISE sqlstate 'PGRST' USING
      MESSAGE = '{"code":"sign_in_ended","message":"not_authenticated"}',
      DETAIL = '{"status":401,"headers":{}}';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION api_guard.check_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api_guard.check_request() TO anon, authenticated, service_role;

-- Storage does not run the request check, so its policies ask themselves.
DROP POLICY IF EXISTS question_images_public_read ON storage.objects;
DROP POLICY IF EXISTS question_images_admin_delete ON storage.objects;
DROP POLICY IF EXISTS question_images_admin_insert ON storage.objects;
DROP POLICY IF EXISTS question_images_admin_update ON storage.objects;

CREATE POLICY question_images_public_read
  ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
  );

CREATE POLICY question_images_admin_delete
  ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
    AND (SELECT public.is_admin())
    AND (storage.foldername(name))[1] = (
      SELECT users.organization_id::text FROM public.users WHERE users.id = (SELECT auth.uid()))
  );

CREATE POLICY question_images_admin_insert
  ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
    AND (SELECT public.is_admin())
    AND (storage.foldername(name))[1] = (
      SELECT users.organization_id::text FROM public.users WHERE users.id = (SELECT auth.uid()))
  );

CREATE POLICY question_images_admin_update
  ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
    AND (SELECT public.is_admin())
    AND (storage.foldername(name))[1] = (
      SELECT users.organization_id::text FROM public.users WHERE users.id = (SELECT auth.uid()))
  )
  WITH CHECK (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
    AND (SELECT public.is_admin())
    AND (storage.foldername(name))[1] = (
      SELECT users.organization_id::text FROM public.users WHERE users.id = (SELECT auth.uid()))
  );

-- A person who is deactivated already keeps no open sign-in and no ban. The ban of an active person
-- stays: an operator can have set it.
DELETE FROM auth.sessions s USING public.users u WHERE u.id = s.user_id AND u.deleted_at IS NOT NULL;
UPDATE auth.users a SET banned_until = NULL FROM public.users u
WHERE u.id = a.id AND u.deleted_at IS NOT NULL AND a.banned_until IS NOT NULL;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'api_guard.check_request';
NOTIFY pgrst, 'reload config';
