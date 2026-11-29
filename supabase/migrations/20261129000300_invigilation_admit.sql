-- ID check + admission per sitting entry; admitted flag on roster and student codes. #1778
ALTER TABLE public.exam_sitting_entries
  ADD COLUMN id_checked_at timestamptz,
  ADD COLUMN id_checked_by uuid,
  ADD COLUMN admitted_at   timestamptz,
  ADD COLUMN admitted_by   uuid,
  ADD CONSTRAINT exam_sitting_entries_id_checked_by_fkey FOREIGN KEY (id_checked_by) REFERENCES public.users(id),
  ADD CONSTRAINT exam_sitting_entries_admitted_by_fkey FOREIGN KEY (admitted_by) REFERENCES public.users(id),
  ADD CONSTRAINT exam_sitting_entries_id_checked_pair_chk CHECK ((id_checked_at IS NULL) = (id_checked_by IS NULL)),
  ADD CONSTRAINT exam_sitting_entries_admitted_pair_chk CHECK ((admitted_at IS NULL) = (admitted_by IS NULL)),
  ADD CONSTRAINT exam_sitting_entries_admitted_requires_id_check_chk CHECK (admitted_at IS NULL OR id_checked_at IS NOT NULL);
GRANT SELECT (id_checked_at, admitted_at) ON public.exam_sitting_entries TO authenticated;

-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_closed, sitting_day_ended, sitting_not_open, entry_has_attempt.
CREATE FUNCTION public.admit_sitting_entry(p_entry_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_s public.exam_sittings;
  v_e public.exam_sitting_entries;
  v_sid uuid;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_entry_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT e.sitting_id INTO v_sid FROM public.exam_sitting_entries e
   WHERE e.id = p_entry_id AND e.organization_id = v_g.org_id AND e.deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  v_s := private.sitting_lock(v_g.org_id, v_sid, true);
  IF v_g.staff_role <> 'admin' AND v_s.invigilator_id IS DISTINCT FROM v_g.staff_id THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_s.status <> 'open' THEN RAISE EXCEPTION 'sitting_not_open'; END IF;
  PERFORM private.prune_passed_entries(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  SELECT e.* INTO v_e FROM public.exam_sitting_entries e
   WHERE e.id = p_entry_id AND e.sitting_id = v_sid AND e.organization_id = v_g.org_id AND e.deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_e.admitted_at IS NOT NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.internal_exam_codes c
               LEFT JOIN public.quiz_sessions q ON q.id = c.consumed_session_id
              WHERE c.sitting_entry_id = p_entry_id AND c.organization_id = v_g.org_id AND c.consumed_at IS NOT NULL
                AND c.deleted_at IS NULL AND c.voided_at IS NULL
                AND (q.id IS NULL OR (q.deleted_at IS NULL AND q.voided_at IS NULL))) THEN
    RAISE EXCEPTION 'entry_has_attempt';
  END IF;

  UPDATE public.exam_sitting_entries e
     SET id_checked_at = COALESCE(e.id_checked_at, v_now),
         id_checked_by = COALESCE(e.id_checked_by, v_g.staff_id),
         admitted_at = v_now,
         admitted_by = v_g.staff_id
   WHERE e.id = p_entry_id;

  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_sitting.entry_admitted', 'exam_sitting', v_sid,
    jsonb_build_object('entry_id', p_entry_id, 'student_id', v_e.user_id, 'subject_id', v_e.subject_id,
                       'remote', v_s.mode = 'remote'));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.admit_sitting_entry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admit_sitting_entry(uuid) TO authenticated;

DROP FUNCTION public.list_invigilation_roster(uuid, integer, integer);
-- Tokens: not_authenticated, not_staff, sitting_not_found, invalid_input.
CREATE FUNCTION public.list_invigilation_roster(p_sitting_id uuid, p_limit int, p_offset int)
RETURNS TABLE(entry_id uuid, user_id uuid, full_name text, subject_short text, subject_name text, status text,
              session_id uuid, started_at timestamptz, total_questions int, answered_count int,
              time_limit_seconds int, last_activity timestamptz, score numeric, passed boolean, total_count int,
              id_checked_at timestamptz, admitted_at timestamptz)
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
         (count(*) OVER ())::int, e.id_checked_at, e.admitted_at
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

DROP FUNCTION public.list_my_active_internal_exam_codes();
CREATE FUNCTION public.list_my_active_internal_exam_codes()
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  subject_short text,
  expires_at timestamptz,
  issued_at timestamptz,
  sitting_id uuid,
  sitting_scheduled_at timestamptz,
  sitting_mode text,
  sitting_status text,
  permitted_materials text,
  admitted boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_org uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  SELECT u.organization_id INTO v_org FROM users u WHERE u.id = v_user_id AND u.deleted_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;
  PERFORM private.close_expired_sittings(v_org);

  RETURN QUERY
  SELECT iec.id, iec.subject_id, s.name, s.short, iec.expires_at, iec.issued_at,
         es.id, es.scheduled_at, es.mode, es.status, es.permitted_materials,
         (iec.sitting_entry_id IS NULL OR e.admitted_at IS NOT NULL)
  FROM public.internal_exam_codes iec
  -- security.md §15 exception (d)(ii): subject name lookup for an exam code
  LEFT JOIN public.easa_subjects s ON s.id = iec.subject_id
  LEFT JOIN public.exam_sitting_entries e ON e.id = iec.sitting_entry_id AND e.deleted_at IS NULL
  LEFT JOIN public.exam_sittings es ON es.id = e.sitting_id AND es.deleted_at IS NULL
  WHERE iec.student_id = v_user_id
    AND iec.consumed_at IS NULL
    AND iec.voided_at IS NULL
    AND iec.deleted_at IS NULL
    AND (iec.sitting_entry_id IS NULL OR es.id IS NOT NULL)
    AND (iec.expires_at > now() OR es.status = 'scheduled')
    AND (es.id IS NULL OR NOT private.sitting_day_ended(es.scheduled_at))
  ORDER BY COALESCE(es.scheduled_at, iec.expires_at) ASC
  LIMIT 100;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_my_active_internal_exam_codes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_active_internal_exam_codes() TO authenticated;
