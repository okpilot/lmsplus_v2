-- A student reads no right or wrong of the own answers of a voided attempt (R-ASSESS-04, R-ASSESS-08).

-- No deleted_at filter: the check only closes rows.
CREATE POLICY "quiz_session_answers_select_not_voided"
  ON public.quiz_session_answers AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT EXISTS (
    SELECT 1 FROM public.quiz_sessions v
    WHERE v.id = quiz_session_answers.session_id
      AND v.student_id = (SELECT auth.uid())
      AND v.voided_at IS NOT NULL
  ));

-- A row without a session stays readable.
CREATE POLICY "student_responses_select_not_voided"
  ON public.student_responses AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT EXISTS (
    SELECT 1 FROM public.quiz_sessions v
    WHERE v.id = student_responses.session_id
      AND v.student_id = (SELECT auth.uid())
      AND v.voided_at IS NOT NULL
  ));

-- Definer rights: the two policies above close these rows to the student.
-- The own data export reads it. It never returns is_correct.
CREATE FUNCTION private.get_own_voided_answers()
RETURNS TABLE (
  source text,
  row_id uuid,
  session_id uuid,
  question_id uuid,
  selected_option_id text,
  response_text text,
  blank_index integer,
  response_time_ms integer,
  answered_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT (SELECT private.is_active_user()) THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  RETURN QUERY
  SELECT 'quiz_session_answers'::text, a.id, a.session_id, a.question_id, a.selected_option_id,
         a.response_text, a.blank_index, a.response_time_ms, a.answered_at
  FROM quiz_session_answers a
  JOIN quiz_sessions qs ON qs.id = a.session_id
  WHERE qs.student_id = auth.uid()
    AND qs.voided_at IS NOT NULL
    AND qs.deleted_at IS NULL
  UNION ALL
  SELECT 'student_responses'::text, r.id, r.session_id, r.question_id, r.selected_option_id,
         r.response_text, r.blank_index, r.response_time_ms, r.created_at
  FROM student_responses r
  JOIN quiz_sessions qs ON qs.id = r.session_id
  WHERE qs.student_id = auth.uid()
    AND r.student_id = auth.uid()
    AND qs.voided_at IS NOT NULL
    AND qs.deleted_at IS NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.get_own_voided_answers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_own_voided_answers() TO authenticated;

CREATE FUNCTION public.get_own_voided_answers()
RETURNS TABLE (
  source text,
  row_id uuid,
  session_id uuid,
  question_id uuid,
  selected_option_id text,
  response_text text,
  blank_index integer,
  response_time_ms integer,
  answered_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT * FROM private.get_own_voided_answers() $$;

REVOKE EXECUTE ON FUNCTION public.get_own_voided_answers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_own_voided_answers() TO authenticated;
