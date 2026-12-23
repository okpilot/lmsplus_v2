-- A student's internal exam stays live until it is closed (ended, settled, voided or deleted), whatever its deadline, while the student is in the session's organisation; otherwise the deadline applies.
-- Staff, and mock and VFR RT exams, keep the deadline: get_live_internal_exam returns nothing for staff, so no block screen leads them to close an own attempt.
-- A NULL limit never expires.
CREATE OR REPLACE FUNCTION private.live_exam_mode()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT qs.mode FROM public.quiz_sessions qs
  WHERE qs.student_id = auth.uid()
    AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
    AND qs.mode NOT IN ('smart_review', 'quick_quiz', 'discovery')
    AND ((qs.mode = 'internal_exam'
          AND EXISTS (SELECT 1 FROM public.users u
                      WHERE u.id = auth.uid() AND u.role = 'student' AND u.deleted_at IS NULL
                        AND u.organization_id = qs.organization_id))
         OR COALESCE(now() <= private.session_deadline(qs.started_at, qs.time_limit_seconds, qs.extra_seconds), true))
  LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION private.live_exam_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.live_exam_mode() TO authenticated;
