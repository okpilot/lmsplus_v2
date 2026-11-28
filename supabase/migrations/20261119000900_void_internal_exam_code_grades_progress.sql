-- void_internal_exam_code grades saved quiz_session_progress answers before ending a live attempt. Body from 20261119000200.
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
  v_session_total   int;
  v_session_config  jsonb;
  v_session_student uuid;
  v_session_mode    text;
  v_pass_mark       int;
  v_answered        int;
  v_correct_count   int;
  v_score           numeric(5,2);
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

  -- Capture the admin's org AND role once, at authorization time, from a
  -- single deleted_at-filtered read. The two audit inserts below reuse the
  -- cached role instead of re-querying users.role — a re-query would return
  -- NULL (and abort the whole RPC on audit_events.actor_role NOT NULL) if the
  -- admin row is soft-deleted mid-call, rolling back an already-authorized
  -- void. Mirrors the cached-role pattern in mig 078 (batch_submit).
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
    -- Defense-in-depth: scope both the SELECT and the UPDATE to the admin's
    -- org. The code-org guard above (v_code_org = v_admin_org) makes a foreign
    -- session unreachable today, but a SECURITY DEFINER write that depends on
    -- a single upstream invariant is the wrong shape for cross-org safety.
    SELECT qs.ended_at, qs.total_questions, qs.config, qs.student_id, qs.mode
    INTO v_session_ended, v_session_total, v_session_config, v_session_student, v_session_mode
    FROM public.quiz_sessions qs
    WHERE qs.id = v_code_session_id
      AND qs.organization_id = v_admin_org
      AND qs.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      -- The consumed code points at a session that is gone (soft-deleted
      -- after consume, or cross-org). Distinct root cause from the ROW_COUNT
      -- guard below (concurrent writer between SELECT and UPDATE), but reuse
      -- session_state_changed so the caller gets the same "please refresh"
      -- signal instead of a silent void on a phantom session.
      RAISE EXCEPTION 'session_state_changed';
    END IF;

    IF v_session_ended IS NOT NULL THEN
      RAISE EXCEPTION 'cannot_void_finished_attempt';
    END IF;

    IF v_session_ended IS NULL THEN
      BEGIN
        PERFORM public._grade_session_progress(v_code_session_id, v_session_student, v_admin_org, v_session_mode);
        SELECT s.answered_n, s.correct_n, s.score_pct
        INTO v_answered, v_correct_count, v_score
        FROM public._score_graded_session(v_code_session_id, v_session_mode, v_session_config, v_session_total) s;
      EXCEPTION WHEN raise_exception OR data_exception THEN
        RAISE WARNING '[void_internal_exam_code] session % not graded: %', v_code_session_id, SQLERRM;
        v_answered := 0; v_correct_count := 0; v_score := 0;
      END;

      v_pass_mark := (v_session_config->>'pass_mark')::int;

      UPDATE public.quiz_sessions
      SET ended_at         = now(),
          correct_count    = v_correct_count,
          score_percentage = v_score,
          passed           = false
      WHERE id = v_code_session_id
        AND organization_id = v_admin_org
        AND deleted_at IS NULL;
      GET DIAGNOSTICS v_session_updated = ROW_COUNT;
      IF v_session_updated = 0 THEN
        -- A concurrent writer ended/deleted the session between SELECT and
        -- UPDATE, or org guard rejected it. Fail loudly rather than silently
        -- proceed to audit a write that didn't happen.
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
        jsonb_build_object(
          'reason',           'admin_voided',
          'score',            v_score,
          'answered_count',   v_answered,
          'correct_count',    v_correct_count,
          'total_questions',  v_session_total,
          'pass_mark',        v_pass_mark,
          'passed',           false
        )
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
