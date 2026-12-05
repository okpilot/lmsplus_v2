-- extend_internal_attempt (+5/+10/+15 min, cumulative cap 30 min); list_invigilation_roster: trailing extra_seconds. #1778
-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, attempt_not_running, extension_limit.
CREATE FUNCTION public.extend_internal_attempt(p_session_id uuid, p_seconds int, p_reason text)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_s record;
  v_reason text := btrim(COALESCE(p_reason, ''), E' \t\r\n\f\v');
  v_total int;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_session_id IS NULL OR p_seconds IS NULL OR p_seconds NOT IN (300, 600, 900)
     OR char_length(v_reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, p_session_id);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.staff_id, v_g.staff_role);
  SELECT qs.ended_at, qs.voided_at, qs.started_at, qs.time_limit_seconds, qs.extra_seconds INTO v_s
    FROM public.quiz_sessions qs
   WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id AND qs.mode = 'internal_exam' AND qs.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_s.ended_at IS NOT NULL OR v_s.voided_at IS NOT NULL OR v_s.time_limit_seconds IS NULL
     OR clock_timestamp() > v_s.started_at + (v_s.time_limit_seconds + v_s.extra_seconds) * interval '1 second' THEN
    RAISE EXCEPTION 'attempt_not_running';
  END IF;
  IF v_s.extra_seconds + p_seconds > 1800 THEN RAISE EXCEPTION 'extension_limit'; END IF;
  UPDATE public.quiz_sessions qs
     SET extra_seconds = qs.extra_seconds + p_seconds
   WHERE qs.id = p_session_id
  RETURNING qs.extra_seconds INTO v_total;
  INSERT INTO public.audit_events (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'internal_exam.time_extended', 'quiz_session', p_session_id,
    jsonb_build_object('sitting_id', v_a.sitting_id, 'student_id', v_a.student_id, 'added_seconds', p_seconds,
      'total_extra_seconds', v_total, 'reason', v_reason));
  RETURN v_total;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.extend_internal_attempt(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_internal_attempt(uuid, int, text) TO authenticated;

DROP FUNCTION public.list_invigilation_roster(uuid, integer, integer);
-- Tokens: not_authenticated, not_staff, sitting_not_found, invalid_input.
CREATE FUNCTION public.list_invigilation_roster(p_sitting_id uuid, p_limit int, p_offset int)
RETURNS TABLE(entry_id uuid, user_id uuid, full_name text, subject_short text, subject_name text, status text,
              session_id uuid, started_at timestamptz, total_questions int, answered_count int,
              time_limit_seconds int, last_activity timestamptz, score numeric, passed boolean, total_count int,
              id_checked_at timestamptz, admitted_at timestamptz, note_count int,
              end_reason text, end_reason_text text, end_actor text,
              ended_at timestamptz, email text, code text, code_expires_at timestamptz, code_emailed_at timestamptz,
              extra_seconds int)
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
                     WHEN q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= private.session_deadline(q.started_at, q.time_limit_seconds, q.extra_seconds)) THEN 'running'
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
         q.end_reason, q.end_reason_text, q.end_actor,
         q.ended_at,
         CASE WHEN v_g.staff_role = 'admin' THEN u.email END,
         CASE WHEN v_g.staff_role = 'admin' AND lc.voided_at IS NULL AND (lc.consumed_at IS NOT NULL OR lc.expires_at > now()) THEN lc.code END,
         lc.expires_at, lc.emailed_at, COALESCE(q.extra_seconds, 0)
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
