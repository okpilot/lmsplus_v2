-- #1939: staff reads and sitting close grade abandoned internal-exam attempts past their deadline.
CREATE OR REPLACE FUNCTION private.settle_overdue_internal_attempts(p_org uuid, p_sitting_id uuid, p_limit int DEFAULT 25)
RETURNS int
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  v_n int := 0;
  v_answered int;
  v_correct_count int;
  v_score numeric(5,2);
  v_passed boolean;
  v_reason text;
  v_p1 numeric;
  v_p2 numeric;
  v_p3 numeric;
  v_role text;
BEGIN
  -- sitting before session: same order as end_internal_attempt and prune_passed_entries
  -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
  PERFORM 1 FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = p_org FOR UPDATE;
  FOR r IN
    SELECT qs.id, qs.student_id, qs.organization_id, qs.mode, qs.config, qs.total_questions,
           qs.started_at, qs.time_limit_seconds, qs.extra_seconds
      FROM public.quiz_sessions qs
     WHERE qs.organization_id = p_org AND qs.mode = 'internal_exam'
       AND qs.ended_at IS NULL AND qs.voided_at IS NULL AND qs.deleted_at IS NULL
       AND qs.started_at IS NOT NULL AND qs.time_limit_seconds IS NOT NULL
       AND now() > private.session_deadline(qs.started_at, qs.time_limit_seconds, qs.extra_seconds)
       AND EXISTS (SELECT 1 FROM public.internal_exam_codes c
                     JOIN public.exam_sitting_entries e ON e.id = c.sitting_entry_id
                    WHERE c.consumed_session_id = qs.id AND e.sitting_id = p_sitting_id AND c.deleted_at IS NULL AND e.deleted_at IS NULL)
     ORDER BY qs.id LIMIT p_limit FOR UPDATE OF qs SKIP LOCKED
  LOOP
    BEGIN
      v_answered := NULL; v_correct_count := NULL; v_score := NULL; v_passed := NULL; v_reason := NULL;
      v_p1 := NULL; v_p2 := NULL; v_p3 := NULL; v_role := NULL;
      BEGIN
        PERFORM _grade_session_progress(r.id, r.student_id, r.organization_id, r.mode);
        SELECT s.answered_n, s.correct_n, s.score_pct, s.passed_flag, s.p1, s.p2, s.p3
        INTO v_answered, v_correct_count, v_score, v_passed, v_p1, v_p2, v_p3
        FROM _score_graded_session(r.id, r.mode, r.config, r.total_questions) s;
        v_reason := CASE WHEN v_answered > 0 THEN 'overdue_with_answers' ELSE 'overdue_zero_answers' END;
      EXCEPTION WHEN raise_exception OR data_exception THEN
        RAISE WARNING '[settle_overdue_internal_attempts] session % not graded: %', r.id, SQLERRM;
        v_answered := 0; v_correct_count := 0; v_score := 0; v_passed := false;
        v_reason := 'overdue_config_unusable';
      END;

      UPDATE public.quiz_sessions
         SET ended_at = private.session_deadline(r.started_at, r.time_limit_seconds, r.extra_seconds), correct_count = v_correct_count, score_percentage = v_score, passed = v_passed
       WHERE id = r.id;

      -- security.md §15 exception (f)
      SELECT u.role INTO v_role FROM public.users u WHERE u.id = r.student_id;

      INSERT INTO public.audit_events
        (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
      VALUES (r.organization_id, r.student_id, v_role, 'internal_exam.expired', 'quiz_session', r.id,
        jsonb_build_object('total_questions', r.total_questions, 'answered_count', v_answered,
                           'correct_count', v_correct_count, 'score', v_score, 'passed', v_passed,
                           'reason', v_reason, 'automatic', true));
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'settle_overdue_internal_attempts: session % skipped: %', r.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.settle_overdue_internal_attempts(uuid, uuid, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.close_exam_sitting_core(
  p_sitting_id uuid, p_actor uuid, p_role text, p_automatic boolean
)
RETURNS TABLE(outcome text, closed_at timestamptz, codes_voided int, attempts_running int, absent_count int)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s public.exam_sittings;
  v_actor uuid := p_actor;
  v_role text := p_role;
  v_closed timestamptz;
  v_voided int := 0;
  v_running int := 0;
  v_absent int := 0;
  v_emailed int := 0;
BEGIN
  -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
  SELECT * INTO v_s FROM public.exam_sittings s WHERE s.id = p_sitting_id FOR UPDATE;
  IF NOT FOUND OR v_s.status IN ('closed', 'cancelled') THEN
    RETURN QUERY SELECT 'noop'::text, NULL::timestamptz, 0, 0, 0;
    RETURN;
  END IF;

  IF v_s.status = 'open' THEN
    IF p_automatic THEN v_actor := v_s.started_by; END IF;
    IF v_role IS NULL THEN
      -- security.md §15 exception (f)
      SELECT u.role INTO v_role FROM public.users u WHERE u.id = v_actor;
    END IF;
    PERFORM private.settle_overdue_internal_attempts(v_s.organization_id, p_sitting_id, 25);
    PERFORM private.prune_passed_entries(v_s.organization_id, p_sitting_id, v_actor, v_role);
    v_voided := private.void_unused_sitting_codes(p_sitting_id, NULL, 'sitting_closed', v_actor, v_role, v_s.organization_id);
    v_closed := CASE WHEN p_automatic THEN private.sitting_day_end(v_s.scheduled_at) - interval '1 microsecond' ELSE now() END;
    UPDATE public.exam_sittings s SET closed_at = v_closed, closed_by = v_actor, updated_at = now(),
           ended_automatically = p_automatic
     WHERE s.id = p_sitting_id;

    SELECT count(*) INTO v_running
      FROM public.internal_exam_codes c
      JOIN public.exam_sitting_entries e ON e.id = c.sitting_entry_id
      JOIN public.quiz_sessions qs ON qs.id = c.consumed_session_id
     WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
       AND c.deleted_at IS NULL;
    SELECT count(*) INTO v_absent
      FROM public.exam_sitting_entries e
     WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.internal_exam_codes c
                        WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL
                           AND c.deleted_at IS NULL);

    INSERT INTO public.audit_events
      (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
    VALUES (v_s.organization_id, v_actor, v_role, 'exam_sitting.closed', 'exam_sitting', p_sitting_id,
      jsonb_build_object('codes_voided', v_voided, 'attempts_running', v_running,
                         'absent_count', v_absent, 'automatic', p_automatic));
    RETURN QUERY SELECT 'closed'::text, v_closed, v_voided, v_running, v_absent;
    RETURN;
  END IF;

  -- scheduled
  IF NOT p_automatic THEN
    RETURN QUERY SELECT 'noop'::text, NULL::timestamptz, 0, 0, 0;
    RETURN;
  END IF;
  v_actor := v_s.created_by;
  -- security.md §15 exception (f)
  SELECT u.role INTO v_role FROM public.users u WHERE u.id = v_actor;
  SELECT count(*) INTO v_emailed
    FROM public.internal_exam_codes c
    JOIN public.exam_sitting_entries e ON e.id = c.sitting_entry_id
   WHERE e.sitting_id = p_sitting_id AND c.consumed_at IS NULL AND c.voided_at IS NULL
     AND c.deleted_at IS NULL AND c.emailed_at IS NOT NULL;
  UPDATE public.exam_sittings s SET deleted_at = now(), deleted_by = v_actor, updated_at = now(),
         ended_automatically = true
   WHERE s.id = p_sitting_id;
  v_voided := private.void_unused_sitting_codes(p_sitting_id, NULL, 'sitting_cancelled', v_actor, v_role, v_s.organization_id);
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_s.organization_id, v_actor, v_role, 'exam_sitting.cancelled', 'exam_sitting', p_sitting_id,
    jsonb_build_object('codes_voided', v_voided, 'automatic', true, 'reason', 'never_started',
                       'emailed_codes_pending_notice', v_emailed));
  RETURN QUERY SELECT 'cancelled'::text, NULL::timestamptz, v_voided, 0, 0;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.close_exam_sitting_core(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_invigilation_sitting(p_sitting_id uuid)
RETURNS TABLE(sitting_id uuid, scheduled_at timestamptz, mode text, status text, invigilator_name text,
              permitted_materials text, started_at timestamptz, closed_at timestamptz,
              day_ended boolean, not_due boolean,
              candidates int, entries int, unstarted_codes int, running int, finished int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_actor uuid;
  v_arole text;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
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
  PERFORM private.settle_overdue_internal_attempts(v_g.org_id, p_sitting_id, 25);
  SELECT COALESCE(s.started_by, s.created_by) INTO v_actor FROM public.exam_sittings s
   WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL AND s.status IN ('scheduled', 'open');
  IF v_actor IS NOT NULL THEN
    -- security.md §15 exception (f)
    SELECT u.role INTO v_arole FROM public.users u WHERE u.id = v_actor;
    PERFORM private.prune_passed_entries(v_g.org_id, p_sitting_id, v_actor, v_arole);
  END IF;
  RETURN QUERY
  SELECT s.id, s.scheduled_at, s.mode, x.eff_status, COALESCE(iu.full_name, 'Unknown'),
         s.permitted_materials, s.started_at,
         s.closed_at,
         private.sitting_day_ended(s.scheduled_at),
         (now() AT TIME ZONE 'UTC')::date < (s.scheduled_at AT TIME ZONE 'UTC')::date,
         lc.candidates, lc.entries, lc.unstarted_codes, lc.running, lc.finished
    FROM public.exam_sittings s
    CROSS JOIN LATERAL (
      SELECT CASE WHEN s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at) THEN 'cancelled'
                  WHEN s.status = 'open' AND private.sitting_day_ended(s.scheduled_at) THEN 'closed'
                  ELSE s.status END AS eff_status
    ) x
    -- security.md §15 exception (f): invigilator name lookup
    LEFT JOIN public.users iu ON iu.id = s.invigilator_id
    CROSS JOIN LATERAL private.sitting_live_counts(s.id) lc
   WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id AND s.deleted_at IS NULL
     AND x.eff_status <> 'cancelled';
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_invigilation_sitting(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invigilation_sitting(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_exam_sitting_summary(p_sitting_id uuid)
RETURNS TABLE(status text, scheduled_at timestamptz, candidates int, deactivated_candidates int, entries int,
              entries_without_code int, codes_issued int, entries_with_attempt int,
              pending_removal_notices int, day_ended boolean,
              attempts_running int, entries_not_started int, students_not_started int, entries_issuable int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_s public.exam_sittings;
  v_cand int;
  v_deact int;
  v_entries int;
  v_issued int;
  v_attempt int;
  v_pending int;
  v_running int;
  v_ns_entries int;
  v_ns_students int;
  v_issuable int;
BEGIN
  SELECT * INTO v_g FROM private.sitting_admin_guard();
  -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
  SELECT * INTO v_s FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_s.status IN ('scheduled', 'open') AND private.sitting_day_ended(v_s.scheduled_at) THEN
    PERFORM 1 FROM private.close_exam_sitting_core(p_sitting_id, NULL, NULL, true);
    -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
    SELECT * INTO v_s FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id;
  END IF;
  -- target first, then the others with SKIP LOCKED: the only blocking lock is the target's.
  PERFORM private.close_expired_sittings(v_g.org_id);
  PERFORM private.settle_overdue_internal_attempts(v_g.org_id, p_sitting_id, 25);
  IF v_s.status IN ('scheduled', 'open') THEN
    PERFORM private.prune_passed_entries(v_g.org_id, p_sitting_id, v_g.admin_id, v_g.admin_role);
    -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
    SELECT * INTO v_s FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.organization_id = v_g.org_id;
  END IF;

  -- security.md §15 exception (f)
  SELECT count(*), count(*) FILTER (WHERE u.deleted_at IS NOT NULL) INTO v_cand, v_deact
    FROM public.exam_sitting_candidates c JOIN public.users u ON u.id = c.user_id
   WHERE c.sitting_id = p_sitting_id AND c.deleted_at IS NULL;
  SELECT count(*) INTO v_entries FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL;
  SELECT count(*) INTO v_issued FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM public.internal_exam_codes c WHERE c.sitting_entry_id = e.id AND c.deleted_at IS NULL
                  AND (c.voided_at IS NULL OR c.consumed_at IS NOT NULL));
  SELECT count(*) INTO v_attempt FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM public.internal_exam_codes c WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL
                  AND c.deleted_at IS NULL);
  SELECT count(*) INTO v_running FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM public.internal_exam_codes c JOIN public.quiz_sessions q ON q.id = c.consumed_session_id
                  WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL AND q.ended_at IS NULL
                    AND q.deleted_at IS NULL AND c.deleted_at IS NULL);
  SELECT count(*), count(DISTINCT e.user_id) INTO v_ns_entries, v_ns_students FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.internal_exam_codes c WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL
                  AND c.deleted_at IS NULL);
  v_issuable := 0;
  IF v_s.status IN ('scheduled', 'open') THEN
    SELECT count(*) INTO v_issuable FROM private.sitting_issue_plan(v_g.org_id, p_sitting_id, NULL, NULL) p WHERE p.action <> 'skip';
  END IF;
  SELECT count(DISTINCT n.user_id) FILTER (WHERE n.kind = 'sitting_cancelled')
         + count(*) FILTER (WHERE n.kind = 'entry_auto_removed') INTO v_pending
    FROM private.pending_notice_rows(v_g.org_id, p_sitting_id, v_s.status = 'cancelled') n;

  RETURN QUERY SELECT v_s.status, v_s.scheduled_at, v_cand, v_deact, v_entries, v_entries - v_issued, v_issued,
                      v_attempt, v_pending, private.sitting_day_ended(v_s.scheduled_at),
                      v_running, v_ns_entries, v_ns_students, v_issuable;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_exam_sitting_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_exam_sitting_summary(uuid) TO authenticated;
