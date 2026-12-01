-- private.sitting_live_counts: the running / finished split honours quiz_sessions.extra_seconds via private.session_deadline (was started_at + (limit + 30) s). #1778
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
                       AND q.ended_at IS NULL AND (q.time_limit_seconds IS NULL OR now() <= private.session_deadline(q.started_at, q.time_limit_seconds, q.extra_seconds)))),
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
