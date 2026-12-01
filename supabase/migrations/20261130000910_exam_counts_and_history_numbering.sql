-- list_my_internal_exam_history: attempt_number numbers only sessions whose consumed code is not voided (list_exam_sitting_roster's rule); NULL otherwise.
-- list_exam_sittings: new column entries_ended (consumed live code with a voided code or voided session = roster status voided_attempt); entries_finished excludes voided codes.
-- Known limits: history has no org filter (a student belongs to one org, so it equals the roster's organization_id filter);
-- the roster counts started_at <= (ties rank equal), the history window breaks ties by qs.id.

DROP FUNCTION public.list_my_internal_exam_history();

CREATE FUNCTION public.list_my_internal_exam_history()
RETURNS TABLE (
  id uuid,
  subject_id uuid,
  subject_name text,
  subject_short text,
  started_at timestamptz,
  ended_at timestamptz,
  score_percentage numeric,
  passed boolean,
  total_questions int,
  answered_count int,
  attempt_number int,
  voided_at timestamptz,
  end_reason text,
  end_actor text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM 1 FROM users u WHERE u.id = v_user_id AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  RETURN QUERY
  WITH numbered AS (
    SELECT
      qs.id,
      qs.subject_id,
      qs.started_at,
      qs.ended_at,
      qs.score_percentage,
      qs.passed,
      qs.total_questions,
      qs.voided_at,
      qs.end_reason,
      qs.end_actor,
      CASE WHEN c.counted THEN row_number() OVER (PARTITION BY qs.subject_id, c.counted ORDER BY qs.started_at, qs.id)::int END AS attempt_number
    FROM public.quiz_sessions qs
    CROSS JOIN LATERAL (
      SELECT NOT EXISTS (SELECT 1 FROM public.internal_exam_codes c3
                          WHERE c3.consumed_session_id = qs.id AND c3.voided_at IS NOT NULL
                            AND c3.deleted_at IS NULL) AS counted
    ) c
    WHERE qs.student_id = v_user_id
      AND qs.mode = 'internal_exam'
      AND qs.deleted_at IS NULL
  ),
  answers AS (
    SELECT
      qsa.session_id,
      count(DISTINCT qsa.question_id)::int AS answered_count
    FROM public.quiz_session_answers qsa
    WHERE qsa.session_id IN (SELECT n.id FROM numbered n)
    GROUP BY qsa.session_id
  )
  SELECT
    n.id,
    n.subject_id,
    s.name,
    s.short,
    n.started_at,
    n.ended_at,
    n.score_percentage,
    n.passed,
    n.total_questions,
    COALESCE(a.answered_count, 0),
    n.attempt_number,
    n.voided_at,
    n.end_reason,
    n.end_actor
  FROM numbered n
  LEFT JOIN public.easa_subjects s
    ON s.id = n.subject_id
  LEFT JOIN answers a
    ON a.session_id = n.id
  ORDER BY n.started_at DESC
  LIMIT 200;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_my_internal_exam_history() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_internal_exam_history() TO authenticated;

DROP FUNCTION public.list_exam_sittings(text, int, int);

CREATE FUNCTION public.list_exam_sittings(p_scope text, p_limit int DEFAULT 50, p_offset int DEFAULT 0)
RETURNS TABLE(id uuid, scheduled_at timestamptz, mode text, status text, invigilator_id uuid,
              invigilator_name text, invigilator_active boolean, permitted_materials text,
              started_at timestamptz, closed_at timestamptz, candidates int, entries int,
              entries_without_code int, entries_finished int, entries_absent int,
              entries_ended int, ended_automatically boolean, total_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_admin_guard();
  IF p_scope IS NULL OR p_limit IS NULL OR p_offset IS NULL OR p_scope NOT IN ('upcoming', 'open', 'past', 'cancelled') OR p_limit < 1 OR p_limit > 200 OR p_offset < 0 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  PERFORM private.close_expired_sittings(v_g.org_id);
  RETURN QUERY
  SELECT s.id, s.scheduled_at, s.mode, x.eff_status, s.invigilator_id,
         COALESCE(iu.full_name, iu.email, 'Unknown'),
         (iu.id IS NOT NULL AND iu.deleted_at IS NULL AND iu.role IN ('admin', 'instructor')),
         s.permitted_materials, s.started_at, x.eff_closed_at,
         (SELECT count(*)::int FROM public.exam_sitting_candidates c WHERE c.sitting_id = s.id AND c.deleted_at IS NULL),
         (SELECT count(*)::int FROM public.exam_sitting_entries e WHERE e.sitting_id = s.id AND e.deleted_at IS NULL),
         (SELECT count(*)::int FROM public.exam_sitting_entries e WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.internal_exam_codes c WHERE c.sitting_entry_id = e.id
                             AND c.deleted_at IS NULL AND (c.voided_at IS NULL OR c.consumed_at IS NOT NULL))),
         (SELECT count(*)::int FROM public.exam_sitting_entries e WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM public.internal_exam_codes c
                          JOIN public.quiz_sessions q ON q.id = c.consumed_session_id
                         WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL AND q.ended_at IS NOT NULL
                           AND q.voided_at IS NULL AND c.voided_at IS NULL
                           AND q.deleted_at IS NULL AND c.deleted_at IS NULL)),
         (SELECT count(*)::int FROM public.exam_sitting_entries e WHERE x.eff_status = 'closed'
            AND e.sitting_id = s.id AND e.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.internal_exam_codes c
                             WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL
                              AND c.deleted_at IS NULL)),
         (SELECT count(*)::int FROM public.exam_sitting_entries e WHERE e.sitting_id = s.id AND e.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM public.internal_exam_codes c
                          LEFT JOIN public.quiz_sessions q ON q.id = c.consumed_session_id AND q.deleted_at IS NULL
                         WHERE c.sitting_entry_id = e.id AND c.consumed_at IS NOT NULL AND c.deleted_at IS NULL
                           AND (c.voided_at IS NOT NULL OR q.voided_at IS NOT NULL))),
         x.eff_auto,
         count(*) OVER ()
    -- security.md §15 exception (g): cancelled sittings are soft-deleted and stay readable
    FROM public.exam_sittings s
    CROSS JOIN LATERAL (
      SELECT CASE WHEN s.status = 'scheduled' AND private.sitting_day_ended(s.scheduled_at) THEN 'cancelled'
                  WHEN s.status = 'open' AND private.sitting_day_ended(s.scheduled_at) THEN 'closed'
                  ELSE s.status END AS eff_status,
             CASE WHEN s.status = 'open' AND private.sitting_day_ended(s.scheduled_at)
                  THEN private.sitting_day_end(s.scheduled_at) - interval '1 microsecond'
                  ELSE s.closed_at END AS eff_closed_at,
             (s.ended_automatically OR (s.status IN ('scheduled', 'open')
                                        AND private.sitting_day_ended(s.scheduled_at))) AS eff_auto
    ) x
    -- security.md §15 exception (f)
    LEFT JOIN public.users iu ON iu.id = s.invigilator_id
   WHERE s.organization_id = v_g.org_id
     AND x.eff_status = CASE p_scope WHEN 'upcoming' THEN 'scheduled' WHEN 'past' THEN 'closed' ELSE p_scope END
   ORDER BY CASE WHEN p_scope IN ('upcoming', 'open') THEN s.scheduled_at END ASC, s.scheduled_at DESC, s.id
   LIMIT p_limit OFFSET p_offset;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_exam_sittings(text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_exam_sittings(text, int, int) TO authenticated;
