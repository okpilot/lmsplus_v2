-- Recreates list_my_internal_exam_history() with a 14th column end_actor (admin | invigilator | NULL), the caller's own sessions only.

DROP FUNCTION public.list_my_internal_exam_history();

CREATE FUNCTION public.list_my_internal_exam_history()
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  subject_short text,
  started_at timestamptz,
  ended_at timestamptz,
  score_percentage numeric,
  passed boolean,
  total_questions int,
  answered_count int,
  attempt_number int,
  voided_at timestamptz,
  end_reason text,
  end_actor text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM 1 FROM users u WHERE u.id = v_user_id AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  RETURN QUERY
  WITH numbered AS (
    SELECT
      qs.id,
      qs.subject_id,
      qs.started_at,
      qs.ended_at,
      qs.score_percentage,
      qs.passed,
      qs.total_questions,
      qs.voided_at,
      qs.end_reason,
      qs.end_actor,
      row_number() OVER (PARTITION BY qs.subject_id ORDER BY qs.started_at)::int AS attempt_number
    FROM public.quiz_sessions qs
    WHERE qs.student_id = v_user_id
      AND qs.mode = 'internal_exam'
      AND qs.deleted_at IS NULL
  ),
  answers AS (
    SELECT
      qsa.session_id,
      count(DISTINCT qsa.question_id)::int AS answered_count
    FROM public.quiz_session_answers qsa
    WHERE qsa.session_id IN (SELECT n.id FROM numbered n)
    GROUP BY qsa.session_id
  )
  SELECT
    n.id,
    n.subject_id,
    s.name,
    s.short,
    n.started_at,
    n.ended_at,
    n.score_percentage,
    n.passed,
    n.total_questions,
    COALESCE(a.answered_count, 0),
    n.attempt_number,
    n.voided_at,
    n.end_reason,
    n.end_actor
  FROM numbered n
  LEFT JOIN public.easa_subjects s
    ON s.id = n.subject_id
  LEFT JOIN answers a
    ON a.session_id = n.id
  ORDER BY n.started_at DESC
  LIMIT 200;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_my_internal_exam_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_internal_exam_history() TO authenticated;
