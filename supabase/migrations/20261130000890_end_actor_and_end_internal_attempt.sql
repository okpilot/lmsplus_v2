-- quiz_sessions.end_actor: who ended the attempt, by the caller's role (admin | invigilator). #1778
-- Backfill from the attempt_ended audit row; no audit row -> invigilator. CHECKs ride NOT VALID, then VALIDATE in the same transaction.
ALTER TABLE public.quiz_sessions ADD COLUMN end_actor text;

UPDATE public.quiz_sessions q
   SET end_actor = CASE WHEN EXISTS (SELECT 1 FROM public.audit_events a
                                      WHERE a.event_type = 'internal_exam.attempt_ended' AND a.resource_id = q.id
                                        AND a.organization_id = q.organization_id AND a.actor_role = 'admin')
                        THEN 'admin' ELSE 'invigilator' END
 WHERE q.end_reason IS NOT NULL;

ALTER TABLE public.quiz_sessions
  ADD CONSTRAINT quiz_sessions_end_actor_chk
  CHECK (end_actor IS NULL OR end_actor IN ('invigilator', 'admin')) NOT VALID,
  ADD CONSTRAINT quiz_sessions_end_actor_reason_chk
  CHECK ((end_actor IS NULL) = (end_reason IS NULL)) NOT VALID;

COMMENT ON COLUMN public.quiz_sessions.end_actor IS 'admin | invigilator, by the role of the caller that ended the attempt; NULL iff end_reason NULL; set with end_reason; no UPDATE grant.';
COMMENT ON COLUMN public.quiz_sessions.end_reason IS 'misconduct | technical; set once by end_internal_attempt or end_finished_attempt_misconduct (admin, finished attempt); no UPDATE grant.';
COMMENT ON COLUMN public.quiz_sessions.end_reason_text IS 'Free text for end_reason; set once by end_internal_attempt or end_finished_attempt_misconduct (admin, finished attempt); readable by the owning student.';
COMMENT ON COLUMN public.quiz_sessions.voided_at IS 'Set when an attempt is voided (admin void of a live attempt, end_internal_attempt, end_finished_attempt_misconduct); score_percentage and passed are NULL.';

-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, attempt_not_running.
CREATE OR REPLACE FUNCTION public.end_internal_attempt(p_session_id uuid, p_reason text, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
  v_code uuid;
  v_s record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_session_id IS NULL OR p_reason IS NULL OR p_reason NOT IN ('misconduct', 'technical')
     OR char_length(v_text) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, p_session_id);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.staff_id, v_g.staff_role);
  SELECT c.id INTO v_code FROM public.internal_exam_codes c
   WHERE c.consumed_session_id = p_session_id AND c.deleted_at IS NULL AND c.organization_id = v_g.org_id
   ORDER BY c.issued_at, c.id
   LIMIT 1
   FOR UPDATE;
  SELECT qs.ended_at, qs.started_at, qs.time_limit_seconds, qs.extra_seconds INTO v_s FROM public.quiz_sessions qs
   WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id AND qs.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_s.ended_at IS NOT NULL
     OR (v_s.time_limit_seconds IS NOT NULL
         AND clock_timestamp() > private.session_deadline(v_s.started_at, v_s.time_limit_seconds, v_s.extra_seconds)
         AND (p_reason = 'technical' OR v_g.staff_role <> 'admin')) THEN
    RAISE EXCEPTION 'attempt_not_running';
  END IF;
  UPDATE public.quiz_sessions
     SET ended_at = now(), voided_at = now(), correct_count = 0, end_reason = p_reason, end_reason_text = v_text,
         end_actor = CASE WHEN v_g.staff_role = 'admin' THEN 'admin' ELSE 'invigilator' END
   WHERE id = p_session_id;
  IF p_reason = 'technical' THEN
    UPDATE public.internal_exam_codes
       SET voided_at = now(), voided_by = v_g.staff_id, void_reason = 'attempt_ended_technical'
     WHERE id = v_code;
    INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
    VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'internal_exam.code_voided', 'internal_exam_code', v_code,
      jsonb_build_object('reason', 'attempt_ended_technical', 'was_consumed', true, 'session_ended', true,
        'sitting_id', v_a.sitting_id, 'student_id', v_a.student_id));
  END IF;
  INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'internal_exam.attempt_ended', 'quiz_session', p_session_id,
    jsonb_build_object('sitting_id', v_a.sitting_id, 'student_id', v_a.student_id, 'reason', p_reason));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.end_internal_attempt(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_internal_attempt(uuid, text, text) TO authenticated;


ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_end_actor_chk;
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_end_actor_reason_chk;
