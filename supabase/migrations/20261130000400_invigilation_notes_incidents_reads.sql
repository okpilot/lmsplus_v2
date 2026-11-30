-- Attempt notes + sitting incidents: readers, incident edit/delete, roster note_count. #1778
-- Trim set: space, tab, CR, LF, FF, VT.
-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, incident_not_found, not_author.
CREATE FUNCTION public.list_attempt_notes(p_session_id uuid)
RETURNS TABLE(id uuid, note text, author_id uuid, author_name text, created_at timestamptz,
              edited_at timestamptz, edited_by_name text, total_count int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_session_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  PERFORM 1 FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, p_session_id);
  RETURN QUERY
  SELECT n.id, n.note, n.author_id, COALESCE(a.full_name, 'Unknown'), n.created_at, n.edited_at,
         CASE WHEN n.edited_by IS NULL THEN NULL ELSE COALESCE(e.full_name, 'Unknown') END,
         (count(*) OVER ())::int
    FROM public.exam_attempt_notes n
    -- security.md §15 exception (f): deactivated authors stay named
    JOIN public.users a ON a.id = n.author_id
    LEFT JOIN public.users e ON e.id = n.edited_by
   WHERE n.session_id = p_session_id AND n.organization_id = v_g.org_id AND n.deleted_at IS NULL
   ORDER BY n.created_at, n.id
   LIMIT 500;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_attempt_notes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_attempt_notes(uuid) TO authenticated;

CREATE FUNCTION public.list_sitting_incidents(p_sitting_id uuid)
RETURNS TABLE(id uuid, category text, incident_text text, author_id uuid, author_name text,
              created_at timestamptz, edited_at timestamptz, edited_by_name text, total_count int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_sitting_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, p_sitting_id, v_g.staff_id, v_g.staff_role);
  RETURN QUERY
  SELECT i.id, i.category, i.incident_text, i.author_id, COALESCE(a.full_name, 'Unknown'), i.created_at, i.edited_at,
         CASE WHEN i.edited_by IS NULL THEN NULL ELSE COALESCE(e.full_name, 'Unknown') END,
         (count(*) OVER ())::int
    FROM public.exam_sitting_incidents i
    -- security.md §15 exception (f): deactivated authors stay named
    JOIN public.users a ON a.id = i.author_id
    LEFT JOIN public.users e ON e.id = i.edited_by
   WHERE i.sitting_id = p_sitting_id AND i.organization_id = v_g.org_id AND i.deleted_at IS NULL
   ORDER BY i.created_at DESC, i.id
   LIMIT 500;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_sitting_incidents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_sitting_incidents(uuid) TO authenticated;

CREATE FUNCTION public.edit_sitting_incident(p_incident_id uuid, p_category text, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_i public.exam_sitting_incidents;
  v_sid uuid;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_incident_id IS NULL OR p_category IS NULL
     OR p_category NOT IN ('disturbance', 'technical', 'suspected_misconduct', 'other')
     OR char_length(v_text) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> incident_not_found after author check
  SELECT i.sitting_id INTO v_sid FROM public.exam_sitting_incidents i
   WHERE i.id = p_incident_id AND i.organization_id = v_g.org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  PERFORM private.lock_open_sitting(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> incident_not_found after author check
  SELECT * INTO v_i FROM public.exam_sitting_incidents i
   WHERE i.id = p_incident_id AND i.organization_id = v_g.org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_g.staff_role <> 'admin' AND v_i.author_id <> v_g.staff_id THEN RAISE EXCEPTION 'not_author'; END IF;
  IF v_i.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'incident_not_found'; END IF;
  IF v_text = v_i.incident_text AND p_category = v_i.category THEN RETURN; END IF;
  UPDATE public.exam_sitting_incidents i
     SET category = p_category, incident_text = v_text, edited_at = now(), edited_by = v_g.staff_id
   WHERE i.id = v_i.id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_sitting.incident_edited', 'exam_sitting', v_sid,
    jsonb_build_object('incident_id', v_i.id, 'category', p_category));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.edit_sitting_incident(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_sitting_incident(uuid, text, text) TO authenticated;

CREATE FUNCTION public.delete_sitting_incident(p_incident_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_i public.exam_sitting_incidents;
  v_sid uuid;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_incident_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> incident_not_found after author check
  SELECT i.sitting_id INTO v_sid FROM public.exam_sitting_incidents i
   WHERE i.id = p_incident_id AND i.organization_id = v_g.org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  PERFORM private.lock_open_sitting(v_g.org_id, v_sid, v_g.staff_id, v_g.staff_role);
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> incident_not_found after author check
  SELECT * INTO v_i FROM public.exam_sitting_incidents i
   WHERE i.id = p_incident_id AND i.organization_id = v_g.org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_g.staff_role <> 'admin' AND v_i.author_id <> v_g.staff_id THEN RAISE EXCEPTION 'not_author'; END IF;
  IF v_i.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'incident_not_found'; END IF;
  UPDATE public.exam_sitting_incidents i
     SET deleted_at = now(), deleted_by = v_g.staff_id
   WHERE i.id = v_i.id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_sitting.incident_deleted', 'exam_sitting', v_sid,
    jsonb_build_object('incident_id', v_i.id));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_sitting_incident(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_sitting_incident(uuid) TO authenticated;

DROP FUNCTION public.list_invigilation_roster(uuid, integer, integer);
-- Tokens: not_authenticated, not_staff, sitting_not_found, invalid_input.
CREATE FUNCTION public.list_invigilation_roster(p_sitting_id uuid, p_limit int, p_offset int)
RETURNS TABLE(entry_id uuid, user_id uuid, full_name text, subject_short text, subject_name text, status text,
              session_id uuid, started_at timestamptz, total_questions int, answered_count int,
              time_limit_seconds int, last_activity timestamptz, score numeric, passed boolean, total_count int,
              id_checked_at timestamptz, admitted_at timestamptz, note_count int)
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
         COALESCE((SELECT count(*) FROM public.exam_attempt_notes n WHERE n.session_id = q.id AND n.organization_id = v_g.org_id AND n.deleted_at IS NULL), 0)::int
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
