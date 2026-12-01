ALTER TABLE public.quiz_sessions ADD COLUMN end_reason text, ADD COLUMN end_reason_text text;

ALTER TABLE public.quiz_sessions
  ADD CONSTRAINT quiz_sessions_end_reason_chk
  CHECK (end_reason IS NULL OR end_reason IN ('misconduct', 'technical')) NOT VALID,
  ADD CONSTRAINT quiz_sessions_end_reason_text_chk
  CHECK ((end_reason IS NULL) = (end_reason_text IS NULL)
         AND (end_reason_text IS NULL
              OR (char_length(end_reason_text) BETWEEN 1 AND 500 AND end_reason_text = btrim(end_reason_text)))) NOT VALID,
  ADD CONSTRAINT quiz_sessions_end_reason_voided_chk
  CHECK (end_reason IS NULL OR voided_at IS NOT NULL) NOT VALID;

COMMENT ON COLUMN public.quiz_sessions.end_reason IS 'misconduct | technical; set once by end_internal_attempt; no UPDATE grant.';
COMMENT ON COLUMN public.quiz_sessions.end_reason_text IS 'Invigilator free text for end_reason; set once by end_internal_attempt; readable by the owning student.';

-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, attempt_not_running.
CREATE FUNCTION public.end_internal_attempt(p_session_id uuid, p_reason text, p_text text)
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
     SET ended_at = now(), voided_at = now(), correct_count = 0, end_reason = p_reason, end_reason_text = v_text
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

DROP FUNCTION public.list_invigilation_roster(uuid, integer, integer);
-- Tokens: not_authenticated, not_staff, sitting_not_found, invalid_input.
CREATE FUNCTION public.list_invigilation_roster(p_sitting_id uuid, p_limit int, p_offset int)
RETURNS TABLE(entry_id uuid, user_id uuid, full_name text, subject_short text, subject_name text, status text,
              session_id uuid, started_at timestamptz, total_questions int, answered_count int,
              time_limit_seconds int, last_activity timestamptz, score numeric, passed boolean, total_count int,
              id_checked_at timestamptz, admitted_at timestamptz, note_count int,
              end_reason text, end_reason_text text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_status text;
  v_actor uuid;
  v_arole text;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_limit IS NULL OR p_offset IS NULL OR p_limit < 1 OR p_limit > 500 OR p_offset < 0 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, p_sitting_id, v_g.staff_id, v_g.staff_role);
  IF EXISTS (SELECT 1 FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL
                AND s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at)) THEN
    RAISE EXCEPTION 'sitting_not_found';
  END IF;
  IF EXISTS (SELECT 1 FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL
                AND s.status = 'open' AND private.sitting_day_ended(s.scheduled_at)) THEN
    PERFORM 1 FROM private.close_exam_sitting_core(p_sitting_id, NULL, NULL, true);
  END IF;
  -- others are locked with SKIP LOCKED, so the only lock that can wait is the target's.
  PERFORM private.close_expired_sittings(v_g.org_id);
  SELECT COALESCE(s.started_by, s.created_by) INTO v_actor FROM public.exam_sittings s
   WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL AND s.status IN ('scheduled', 'open');
  IF v_actor IS NOT NULL THEN
    -- security.md §15 exception (f)
    SELECT u.role INTO v_arole FROM public.users u WHERE u.id = v_actor;
    PERFORM private.prune_passed_entries(v_g.org_id, p_sitting_id, v_actor, v_arole);
  END IF;
  SELECT CASE WHEN s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at) THEN 'cancelled'
              WHEN s.status = 'open' AND private.sitting_day_ended(s.scheduled_at) THEN 'closed'
              ELSE s.status END
    INTO v_status
    FROM public.exam_sittings s
   WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL;
  IF v_status IS NULL OR v_status = 'cancelled' THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  RETURN QUERY
  SELECT e.id, e.user_id, COALESCE(u.full_name, 'Unknown'), sj.short, sj.name,
         CASE WHEN lc.consumed_at IS NOT NULL AND lc.voided_at IS NOT NULL THEN 'voided_attempt'
              WHEN lc.consumed_at IS NOT NULL THEN
                CASE WHEN q.id IS NULL THEN 'discarded'
                     WHEN q.voided_at IS NOT NULL THEN 'voided_attempt'
                     WHEN q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= q.started_at + (q.time_limit_seconds + 30) * interval '1 second') THEN 'running'
                     ELSE 'finished' END
              WHEN v_status = 'closed' THEN 'absent'
              WHEN lc.id IS NULL THEN 'no_code'
              WHEN lc.voided_at IS NOT NULL THEN 'voided'
              WHEN lc.expires_at <= now() THEN 'expired'
              WHEN v_status = 'scheduled' THEN 'waiting'
              ELSE 'ready' END,
         q.id, q.started_at, q.total_questions, CASE WHEN q.id IS NULL THEN NULL ELSE pr.answered END, q.time_limit_seconds,
         CASE WHEN q.id IS NULL THEN NULL ELSE COALESCE(pr.last_at, q.started_at) END,
         CASE WHEN lc.voided_at IS NULL THEN q.score_percentage::numeric END,
         CASE WHEN lc.voided_at IS NULL THEN q.passed END,
         (count(*) OVER ())::int, e.id_checked_at, e.admitted_at,
         COALESCE((SELECT count(*) FROM public.exam_attempt_notes n WHERE n.session_id = q.id AND n.organization_id = v_g.org_id AND n.deleted_at IS NULL), 0)::int,
         q.end_reason, q.end_reason_text
    FROM public.exam_sitting_entries e
    -- security.md §15 exception (f): deactivated candidates stay listed
    JOIN public.users u ON u.id = e.user_id AND u.organization_id = v_g.org_id
    -- security.md §15 exception (d)(ii): subject name lookup for the entry record
    JOIN public.easa_subjects sj ON sj.id = e.subject_id
    LEFT JOIN LATERAL (
      SELECT k.* FROM public.internal_exam_codes k
       WHERE k.sitting_entry_id = e.id AND k.deleted_at IS NULL
       ORDER BY (k.voided_at IS NULL OR k.consumed_at IS NOT NULL) DESC, k.issued_at DESC, k.id
       LIMIT 1) lc ON true
    LEFT JOIN public.quiz_sessions q ON q.id = lc.consumed_session_id AND q.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE p.answer IS NOT NULL)::int AS answered, max(p.updated_at) AS last_at
        FROM public.quiz_session_progress p WHERE p.session_id = q.id) pr ON true
   WHERE e.sitting_id = p_sitting_id AND e.organization_id = v_g.org_id AND e.deleted_at IS NULL
   ORDER BY COALESCE(u.full_name, 'Unknown'), u.id, sj.short, e.id
   LIMIT p_limit OFFSET p_offset;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_invigilation_roster(uuid, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_invigilation_roster(uuid, int, int) TO authenticated;
