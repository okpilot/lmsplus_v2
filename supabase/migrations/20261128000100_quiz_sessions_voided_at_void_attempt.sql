ALTER TABLE public.quiz_sessions ADD COLUMN voided_at timestamptz;

ALTER TABLE public.quiz_sessions
  ADD CONSTRAINT quiz_sessions_voided_internal_exam
  CHECK (voided_at IS NULL OR (mode = 'internal_exam' AND ended_at IS NOT NULL AND score_percentage IS NULL AND passed IS NULL));

COMMENT ON COLUMN public.quiz_sessions.voided_at IS 'Set when an admin voids a live internal-exam attempt; score_percentage and passed stay NULL.';

CREATE OR REPLACE FUNCTION public.void_internal_exam_code(
  p_code_id uuid,
  p_reason  text
)
RETURNS TABLE(code_id uuid, session_id uuid, session_ended boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id        uuid := auth.uid();
  v_admin_org       uuid;
  v_admin_role      text;
  v_code_org        uuid;
  v_code_consumed   timestamptz;
  v_code_voided     timestamptz;
  v_code_session_id uuid;
  v_code_entry      uuid;
  v_session_ended   timestamptz;
  v_session_done    boolean := false;
  v_session_updated int;
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;

  IF p_reason IS NULL OR p_reason ~ '^[[:space:]]*$' THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF length(p_reason) > 500 THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF btrim(p_reason) IN ('sitting_closed','sitting_cancelled','entry_removed','reissued_after_expiry','passed_elsewhere') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  SELECT u.organization_id, u.role INTO v_admin_org, v_admin_role
  FROM public.users u
  WHERE u.id = v_admin_id AND u.deleted_at IS NULL;
  IF v_admin_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  SELECT iec.organization_id, iec.consumed_at, iec.voided_at, iec.consumed_session_id, iec.sitting_entry_id
  INTO v_code_org, v_code_consumed, v_code_voided, v_code_session_id, v_code_entry
  FROM public.internal_exam_codes iec
  WHERE iec.id = p_code_id
    AND iec.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  IF v_code_org <> v_admin_org THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  IF v_code_voided IS NOT NULL THEN
    RAISE EXCEPTION 'code_voided';
  END IF;

  IF v_code_entry IS NOT NULL AND (v_code_consumed IS NULL OR v_code_session_id IS NULL) THEN
    RAISE EXCEPTION 'sitting_code';
  END IF;

  IF v_code_consumed IS NOT NULL AND v_code_session_id IS NOT NULL THEN
    SELECT qs.ended_at
    INTO v_session_ended
    FROM public.quiz_sessions qs
    WHERE qs.id = v_code_session_id
      AND qs.organization_id = v_admin_org
      AND qs.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'session_state_changed';
    END IF;

    IF v_session_ended IS NOT NULL THEN
      RAISE EXCEPTION 'cannot_void_finished_attempt';
    END IF;

    IF v_session_ended IS NULL THEN
      UPDATE public.quiz_sessions
      SET ended_at      = now(),
          voided_at     = now(),
          correct_count = 0
      WHERE id = v_code_session_id
        AND organization_id = v_admin_org
        AND deleted_at IS NULL;
      GET DIAGNOSTICS v_session_updated = ROW_COUNT;
      IF v_session_updated = 0 THEN
        RAISE EXCEPTION 'session_state_changed';
      END IF;

      v_session_done := true;

      INSERT INTO public.audit_events
        (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
      VALUES (
        v_admin_org,
        v_admin_id,
        v_admin_role,
        'internal_exam.expired',
        'quiz_session',
        v_code_session_id,
        jsonb_build_object('reason', 'admin_voided')
      );
    END IF;
  END IF;

  UPDATE public.internal_exam_codes
  SET voided_at   = now(),
      voided_by   = v_admin_id,
      void_reason = p_reason
  WHERE id = p_code_id;

  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (
    v_admin_org,
    v_admin_id,
    v_admin_role,
    'internal_exam.code_voided',
    'internal_exam_code',
    p_code_id,
    jsonb_build_object(
      'reason',       p_reason,
      'was_consumed', (v_code_consumed IS NOT NULL),
      'session_ended', v_session_done
    )
  );

  RETURN QUERY SELECT p_code_id, v_code_session_id, v_session_done;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.void_internal_exam_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_internal_exam_code(uuid, text) TO authenticated;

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
  voided_at timestamptz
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
    n.voided_at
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

UPDATE public.quiz_sessions qs
SET voided_at = qs.ended_at,
    score_percentage = NULL,
    passed = NULL,
    correct_count = 0
FROM public.internal_exam_codes c
WHERE c.consumed_session_id = qs.id
  AND c.consumed_at IS NOT NULL
  AND c.voided_at IS NOT NULL
  AND qs.mode = 'internal_exam'
  AND qs.ended_at IS NOT NULL
  AND qs.deleted_at IS NULL;
