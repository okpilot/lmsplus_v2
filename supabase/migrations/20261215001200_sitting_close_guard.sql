-- A sitting cannot be closed by hand while a started exam in it is running (user decision 2026-12-15; reverses Decision 275, amends 244). #1397
-- One running predicate: private.sitting_running_count. Manual close raises attempts_running; the automatic close never raises.
CREATE OR REPLACE FUNCTION private.sitting_running_count(p_sitting_id uuid)
RETURNS int
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT count(*)::int
    FROM public.exam_sitting_entries e
   WHERE e.sitting_id = p_sitting_id AND e.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM public.exam_sittings s WHERE s.id = p_sitting_id AND s.deleted_at IS NULL)
     AND EXISTS (SELECT 1 FROM public.internal_exam_codes k
                   JOIN public.quiz_sessions q ON q.id = k.consumed_session_id
                  WHERE k.sitting_entry_id = e.id AND k.consumed_at IS NOT NULL AND k.deleted_at IS NULL AND k.voided_at IS NULL
                    AND q.deleted_at IS NULL AND q.voided_at IS NULL
                    AND q.ended_at IS NULL
                    AND (q.time_limit_seconds IS NULL OR now() <= private.session_deadline(q.started_at, q.time_limit_seconds, q.extra_seconds)))
$$;
REVOKE EXECUTE ON FUNCTION private.sitting_running_count(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.sitting_live_counts(p_sitting_id uuid)
RETURNS TABLE(candidates int, entries int, unstarted_codes int, running int, finished int)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    (SELECT count(*)::int FROM public.exam_sitting_candidates c
      WHERE c.sitting_id = s.id AND c.deleted_at IS NULL),
    (SELECT count(*)::int FROM public.exam_sitting_entries e
      WHERE e.sitting_id = s.id AND e.deleted_at IS NULL),
    CASE WHEN s.status = 'closed' OR private.sitting_day_ended(s.scheduled_at) THEN 0
         ELSE (SELECT count(*)::int FROM public.exam_sitting_entries e
                WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
                  AND EXISTS (SELECT 1 FROM public.internal_exam_codes k
                               WHERE k.sitting_entry_id = e.id AND k.deleted_at IS NULL
                                 AND k.voided_at IS NULL AND k.consumed_at IS NULL
                                 AND k.expires_at > now()))
    END,
    private.sitting_running_count(s.id),
    (SELECT count(*)::int FROM public.exam_sitting_entries e
      WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM public.internal_exam_codes k
                      JOIN public.quiz_sessions q ON q.id = k.consumed_session_id
                     WHERE k.sitting_entry_id = e.id AND k.consumed_at IS NOT NULL AND k.deleted_at IS NULL AND k.voided_at IS NULL
                       AND q.deleted_at IS NULL AND q.voided_at IS NULL
                       AND NOT (q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= private.session_deadline(q.started_at, q.time_limit_seconds, q.extra_seconds)))))
  FROM public.exam_sittings s
  WHERE s.id = p_sitting_id AND s.deleted_at IS NULL
$$;
REVOKE EXECUTE ON FUNCTION private.sitting_live_counts(uuid) FROM PUBLIC, anon, authenticated;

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
    IF NOT p_automatic THEN
      v_running := private.sitting_running_count(p_sitting_id);
      IF v_running > 0 THEN RAISE EXCEPTION 'attempts_running'; END IF;
    END IF;
    PERFORM private.prune_passed_entries(v_s.organization_id, p_sitting_id, v_actor, v_role);
    v_voided := private.void_unused_sitting_codes(p_sitting_id, NULL, 'sitting_closed', v_actor, v_role, v_s.organization_id);
    v_closed := CASE WHEN p_automatic THEN private.sitting_day_end(v_s.scheduled_at) - interval '1 microsecond' ELSE now() END;
    UPDATE public.exam_sittings s SET closed_at = v_closed, closed_by = v_actor, updated_at = now(),
           ended_automatically = p_automatic
     WHERE s.id = p_sitting_id;

    v_running := private.sitting_running_count(p_sitting_id);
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
  v_running := private.sitting_running_count(p_sitting_id);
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
