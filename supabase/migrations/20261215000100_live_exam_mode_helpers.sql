-- #1397: the caller's live exam, read by the policies and RPCs of 20261215000200..001000.
-- private.live_exam_mode() is the only copy of the "live" predicate: an exam-mode session that is
-- neither ended nor deleted and not past its deadline (a NULL time limit never expires).
-- No auth.uid() raise: RLS policies evaluate it, and a NULL uid matches no session, so it returns NULL.

CREATE OR REPLACE FUNCTION private.live_exam_mode()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT qs.mode
  FROM public.quiz_sessions qs
  WHERE qs.student_id = auth.uid()
    AND qs.ended_at IS NULL
    AND qs.deleted_at IS NULL
    AND qs.mode NOT IN ('smart_review', 'quick_quiz', 'discovery')
    AND COALESCE(now() <= private.session_deadline(qs.started_at, qs.time_limit_seconds, qs.extra_seconds), true)
  LIMIT 1
$$;

REVOKE EXECUTE ON FUNCTION private.live_exam_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.live_exam_mode() TO authenticated;

-- The live internal exam of a student caller. No row: no live internal exam, or a staff caller.
-- uq_one_active_session_per_student leaves at most one active row, so the mode gate selects it.
CREATE OR REPLACE FUNCTION public.get_live_internal_exam()
RETURNS TABLE (session_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_role text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT u.role INTO v_role
  FROM users u WHERE u.id = v_uid AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;
  IF v_role <> 'student' THEN
    RETURN;
  END IF;

  IF private.live_exam_mode() IS DISTINCT FROM 'internal_exam' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT qs.id
  FROM quiz_sessions qs
  WHERE qs.student_id = v_uid
    AND qs.mode = 'internal_exam'
    AND qs.ended_at IS NULL
    AND qs.deleted_at IS NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_live_internal_exam() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_live_internal_exam() TO authenticated;
