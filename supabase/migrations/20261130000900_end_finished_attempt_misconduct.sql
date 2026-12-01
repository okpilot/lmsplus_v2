-- Admin ends a FINISHED internal-exam attempt as misconduct (#1778).
-- Tokens: not_authenticated, not_admin, admin_not_found, invalid_input, sitting_not_found, sitting_not_open,
-- attempt_not_finished, attempt_voided.
CREATE FUNCTION public.end_finished_attempt_misconduct(p_session_id uuid, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
  v_code record;
  v_s record;
  v_qs uuid[];
BEGIN
  SELECT * INTO v_g FROM private.sitting_admin_guard();
  IF p_session_id IS NULL OR char_length(v_text) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.admin_id, v_g.admin_role, p_session_id);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.admin_id, v_g.admin_role);
  SELECT c.id, c.voided_at INTO v_code FROM public.internal_exam_codes c
   WHERE c.consumed_session_id = p_session_id AND c.deleted_at IS NULL AND c.organization_id = v_g.org_id
   ORDER BY c.issued_at, c.id
   LIMIT 1
   FOR UPDATE;
  SELECT qs.ended_at, qs.voided_at INTO v_s FROM public.quiz_sessions qs
   WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id AND qs.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_s.ended_at IS NULL THEN RAISE EXCEPTION 'attempt_not_finished'; END IF;
  IF v_s.voided_at IS NOT NULL OR v_code.voided_at IS NOT NULL THEN RAISE EXCEPTION 'attempt_voided'; END IF;
  SELECT array_agg(DISTINCT r.question_id) INTO v_qs
    FROM public.counted_student_responses r WHERE r.session_id = p_session_id;
  UPDATE public.quiz_sessions
     SET voided_at = now(), score_percentage = NULL, passed = NULL, correct_count = 0,
         end_reason = 'misconduct', end_reason_text = v_text
   WHERE id = p_session_id;
  PERFORM 1 FROM public.fsrs_cards
   WHERE student_id = v_a.student_id AND question_id = ANY(COALESCE(v_qs, '{}'))
   ORDER BY question_id
   FOR UPDATE;
  UPDATE public.fsrs_cards fc
     SET last_was_correct = (SELECT r.is_correct FROM public.counted_student_responses r
                              WHERE r.student_id = fc.student_id AND r.question_id = fc.question_id
                                AND NOT EXISTS (SELECT 1 FROM public.quiz_sessions s
                                                 WHERE s.id = r.session_id AND s.mode = 'vfr_rt_exam')
                              ORDER BY r.created_at DESC LIMIT 1),
         updated_at = now()
   WHERE fc.student_id = v_a.student_id
     AND fc.question_id = ANY(COALESCE(v_qs, '{}'));
  INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.admin_id, v_g.admin_role, 'internal_exam.attempt_ended', 'quiz_session', p_session_id,
    jsonb_build_object('sitting_id', v_a.sitting_id, 'student_id', v_a.student_id,
      'reason', 'misconduct', 'was_finished', true));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.end_finished_attempt_misconduct(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_finished_attempt_misconduct(uuid, text) TO authenticated;

COMMENT ON COLUMN public.quiz_sessions.end_reason IS 'misconduct | technical; set once by end_internal_attempt or end_finished_attempt_misconduct (admin, finished attempt); no UPDATE grant.';
COMMENT ON COLUMN public.quiz_sessions.end_reason_text IS 'Free text for end_reason; set once by end_internal_attempt or end_finished_attempt_misconduct (admin, finished attempt); readable by the owning student.';
COMMENT ON COLUMN public.quiz_sessions.voided_at IS 'Set when an attempt is voided (admin void of a live attempt, end_internal_attempt, end_finished_attempt_misconduct); score_percentage and passed are NULL.';
