-- Staff (admin + instructor) guard: returns (staff id, org, role).
CREATE OR REPLACE FUNCTION private.sitting_staff_guard()
RETURNS TABLE(staff_id uuid, org_id uuid, staff_role text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_role text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  SELECT u.organization_id, u.role INTO v_org, v_role
    FROM public.users u
   WHERE u.id = v_uid AND u.deleted_at IS NULL AND u.role IN ('admin', 'instructor');
  IF v_org IS NULL THEN RAISE EXCEPTION 'not_staff'; END IF;
  RETURN QUERY SELECT v_uid, v_org, v_role;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.sitting_staff_guard() FROM PUBLIC, anon, authenticated;

-- Admin: any live sitting of the org. Instructor: only a sitting they invigilate. One token for every miss.
CREATE OR REPLACE FUNCTION private.sitting_invigilator_check(p_org uuid, p_sitting_id uuid, p_uid uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.exam_sittings s
     WHERE s.id = p_sitting_id AND s.organization_id = p_org AND s.deleted_at IS NULL
       AND (p_role = 'admin' OR s.invigilator_id = p_uid)
  ) THEN
    RAISE EXCEPTION 'sitting_not_found';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.sitting_invigilator_check(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- Unscoped by caller: run sitting_staff_guard + sitting_invigilator_check first.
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
    (SELECT count(*)::int FROM public.exam_sitting_entries e
      WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM public.internal_exam_codes k
                      JOIN public.quiz_sessions q ON q.id = k.consumed_session_id
                     WHERE k.sitting_entry_id = e.id AND k.consumed_at IS NOT NULL AND k.deleted_at IS NULL AND k.voided_at IS NULL
                       AND q.deleted_at IS NULL AND q.voided_at IS NULL
                       AND q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= q.started_at + (q.time_limit_seconds + 30) * interval '1 second'))),
    (SELECT count(*)::int FROM public.exam_sitting_entries e
      WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM public.internal_exam_codes k
                      JOIN public.quiz_sessions q ON q.id = k.consumed_session_id
                     WHERE k.sitting_entry_id = e.id AND k.consumed_at IS NOT NULL AND k.deleted_at IS NULL AND k.voided_at IS NULL
                       AND q.deleted_at IS NULL AND q.voided_at IS NULL
                       AND NOT (q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= q.started_at + (q.time_limit_seconds + 30) * interval '1 second'))))
  FROM public.exam_sittings s
  WHERE s.id = p_sitting_id AND s.deleted_at IS NULL
$$;
REVOKE EXECUTE ON FUNCTION private.sitting_live_counts(uuid) FROM PUBLIC, anon, authenticated;

-- Tokens: not_authenticated, not_staff, invalid_input.
CREATE OR REPLACE FUNCTION public.list_my_invigilation_sittings(p_scope text, p_limit int, p_offset int)
RETURNS TABLE(sitting_id uuid, scheduled_at timestamptz, mode text, status text, invigilator_name text,
              candidates int, entries int, unstarted_codes int, running int, finished int, total_count int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_scope IS NULL OR p_limit IS NULL OR p_offset IS NULL OR p_scope NOT IN ('today', 'upcoming', 'past')
     OR p_limit < 1 OR p_limit > 100 OR p_offset < 0 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  PERFORM private.close_expired_sittings(v_g.org_id);
  RETURN QUERY
  WITH base AS (
    SELECT s.id AS sid, s.scheduled_at AS sat, s.mode AS smode, x.eff_status AS est,
           COALESCE(iu.full_name, 'Unknown') AS iname
      FROM public.exam_sittings s
      CROSS JOIN LATERAL (
        SELECT CASE WHEN s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at) THEN 'cancelled'
                    WHEN s.status = 'open' AND private.sitting_day_ended(s.scheduled_at) THEN 'closed'
                    ELSE s.status END AS eff_status
      ) x
      -- security.md §15 exception (f): invigilator name lookup
      LEFT JOIN public.users iu ON iu.id = s.invigilator_id
     WHERE s.organization_id = v_g.org_id AND s.deleted_at IS NULL AND x.eff_status <> 'cancelled'
       AND (v_g.staff_role = 'admin' OR s.invigilator_id = v_g.staff_id)
       AND CASE p_scope
             WHEN 'today' THEN (s.scheduled_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
             WHEN 'upcoming' THEN (s.scheduled_at AT TIME ZONE 'UTC')::date > (now() AT TIME ZONE 'UTC')::date
             ELSE (s.scheduled_at AT TIME ZONE 'UTC')::date < (now() AT TIME ZONE 'UTC')::date END
  ), paged AS (
    SELECT b.*, count(*) OVER ()::int AS total
      FROM base b
     ORDER BY CASE WHEN p_scope = 'today' AND b.est = 'open' THEN 0 ELSE 1 END,
              CASE WHEN p_scope <> 'past' THEN b.sat END ASC,
              CASE WHEN p_scope = 'past' THEN b.sat END DESC,
              b.sid
     LIMIT p_limit OFFSET p_offset
  )
  SELECT pg.sid, pg.sat, pg.smode, pg.est, pg.iname,
         lc.candidates, lc.entries, lc.unstarted_codes, lc.running, lc.finished, pg.total
    FROM paged pg
    CROSS JOIN LATERAL private.sitting_live_counts(pg.sid) lc
   ORDER BY CASE WHEN p_scope = 'today' AND pg.est = 'open' THEN 0 ELSE 1 END,
            CASE WHEN p_scope <> 'past' THEN pg.sat END ASC,
            CASE WHEN p_scope = 'past' THEN pg.sat END DESC,
            pg.sid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_my_invigilation_sittings(text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_invigilation_sittings(text, int, int) TO authenticated;

-- Tokens: not_authenticated, not_staff, sitting_not_found.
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
  -- target first, then the others with SKIP LOCKED: the only blocking lock is the target's.
  PERFORM private.close_expired_sittings(v_g.org_id);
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

-- Tokens: not_authenticated, not_staff, sitting_not_found, invalid_input.
CREATE OR REPLACE FUNCTION public.list_invigilation_roster(p_sitting_id uuid, p_limit int, p_offset int)
RETURNS TABLE(entry_id uuid, user_id uuid, full_name text, subject_short text, subject_name text, status text,
              session_id uuid, started_at timestamptz, total_questions int, answered_count int,
              time_limit_seconds int, last_activity timestamptz, score numeric, passed boolean, total_count int)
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
  -- target first, then the others with SKIP LOCKED: the only blocking lock is the target's.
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
         (count(*) OVER ())::int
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
