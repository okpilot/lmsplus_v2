-- #2319: the invigilator checks the identity of each candidate with the date of birth.

-- One row for each person with a live entry in the sitting. Read only.
-- Tokens: not_authenticated, not_staff, sitting_not_found.
CREATE FUNCTION private.get_sitting_birth_dates(p_sitting_id uuid)
RETURNS TABLE(user_id uuid, role text, date_of_birth date, date_of_birth_confirmed_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  -- Also refuses a cancelled sitting: it has deleted_at.
  PERFORM private.sitting_invigilator_check(v_g.org_id, p_sitting_id, v_g.staff_id, v_g.staff_role);
  IF EXISTS (
    SELECT 1 FROM public.exam_sittings s
    WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL
      AND s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at)
  ) THEN
    RAISE EXCEPTION 'sitting_not_found';
  END IF;
  RETURN QUERY
  SELECT u.id, u.role, u.date_of_birth, u.date_of_birth_confirmed_at
  -- security.md §15 exception (f): deactivated candidates stay listed
  FROM public.users u
  WHERE u.organization_id = v_g.org_id
    AND EXISTS (
      SELECT 1 FROM public.exam_sitting_entries e
      WHERE e.sitting_id = p_sitting_id AND e.user_id = u.id
        AND e.organization_id = v_g.org_id AND e.deleted_at IS NULL
    )
  ORDER BY u.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.get_sitting_birth_dates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_sitting_birth_dates(uuid) TO authenticated;

CREATE FUNCTION public.get_sitting_birth_dates(p_sitting_id uuid)
RETURNS TABLE(user_id uuid, role text, date_of_birth date, date_of_birth_confirmed_at timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT d.user_id, d.role, d.date_of_birth, d.date_of_birth_confirmed_at
  FROM private.get_sitting_birth_dates(p_sitting_id) d
$$;
REVOKE EXECUTE ON FUNCTION public.get_sitting_birth_dates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sitting_birth_dates(uuid) TO authenticated;
