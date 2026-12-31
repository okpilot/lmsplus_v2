-- #2397: a live sign-in is also one with a password, as in the app (Decision 430).
CREATE OR REPLACE FUNCTION private.sign_in_is_live()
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
      AND auth.jwt() -> 'amr' @> '[{"method":"password"}]'::jsonb
  )
$$;
