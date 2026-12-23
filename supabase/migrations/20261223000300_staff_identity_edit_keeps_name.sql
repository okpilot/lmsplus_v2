-- #2319: a staff edit without a change of the name keeps the newest name of the row.
-- Staff write of name and date of birth. A NULL name or date is not written.
CREATE OR REPLACE FUNCTION private.set_user_identity(
  p_user_id       uuid,
  p_full_name     text DEFAULT NULL,
  p_date_of_birth date DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;
  SELECT u.organization_id INTO v_org
  FROM public.users u
  WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  -- Two statements: naming date_of_birth in SET fires the confirmation trigger.
  IF p_date_of_birth IS NULL THEN
    UPDATE public.users u SET full_name = coalesce(p_full_name, u.full_name)
    WHERE u.id = p_user_id AND u.organization_id = v_org AND u.deleted_at IS NULL;
  ELSE
    UPDATE public.users u
    SET full_name = coalesce(p_full_name, u.full_name), date_of_birth = p_date_of_birth
    WHERE u.id = p_user_id AND u.organization_id = v_org AND u.deleted_at IS NULL;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_identity(
  p_user_id       uuid,
  p_full_name     text DEFAULT NULL,
  p_date_of_birth date DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT private.set_user_identity(p_user_id, p_full_name, p_date_of_birth) $$;
