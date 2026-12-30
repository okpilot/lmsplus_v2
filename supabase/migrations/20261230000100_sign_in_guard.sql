-- #2397: the token of an ended sign-in gets no data at the next request. The API itself checks only
-- the signature and the expiry of an access token.
-- To switch the check off:
--   ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';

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

CREATE FUNCTION private.end_sign_ins(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org   uuid;
  v_role  text;
  v_ended int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;
  SELECT u.organization_id, u.role INTO v_org, v_role
  FROM public.users u
  WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  PERFORM 1 FROM public.users u
  WHERE u.id = p_user_id AND u.organization_id = v_org AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;

  DELETE FROM auth.sessions s WHERE s.user_id = p_user_id;
  GET DIAGNOSTICS v_ended = ROW_COUNT;
  IF v_ended > 0 THEN
    INSERT INTO public.audit_events
      (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
    VALUES (
      v_org, auth.uid(), v_role, 'user.sign_ins_ended', 'user', p_user_id,
      jsonb_build_object('sign_ins_ended', v_ended)
    );
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.end_sign_ins(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.end_sign_ins(uuid) TO authenticated;

CREATE FUNCTION public.end_sign_ins(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT private.end_sign_ins(p_user_id) $$;
REVOKE EXECUTE ON FUNCTION public.end_sign_ins(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_sign_ins(uuid) TO authenticated;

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

-- A person who is deactivated already keeps no open sign-in.
DELETE FROM auth.sessions s USING public.users u WHERE u.id = s.user_id AND u.deleted_at IS NOT NULL;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'api_guard.check_request';
NOTIFY pgrst, 'reload config';
