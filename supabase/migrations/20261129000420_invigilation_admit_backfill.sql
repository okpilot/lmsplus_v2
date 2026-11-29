-- Admit backfill: entries of Open sittings with a live or live-session-consumed code. #1778
-- BACKFILL BEGIN
WITH upd AS (
  UPDATE public.exam_sitting_entries e
  SET id_checked_at = COALESCE(e.id_checked_at, s.started_at),
      id_checked_by = COALESCE(e.id_checked_by, s.started_by),
      admitted_at   = s.started_at,
      admitted_by   = s.started_by
  FROM public.exam_sittings s
  WHERE s.id = e.sitting_id
    AND s.status = 'open'
    AND s.deleted_at IS NULL
    AND NOT private.sitting_day_ended(s.scheduled_at)
    -- BACKFILL SCOPE
    AND e.admitted_at IS NULL
    AND e.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.internal_exam_codes iec
      WHERE iec.sitting_entry_id = e.id
        AND iec.deleted_at IS NULL AND iec.voided_at IS NULL
        AND (iec.consumed_at IS NULL
             OR EXISTS (
               SELECT 1 FROM public.quiz_sessions qs
               WHERE qs.id = iec.consumed_session_id
                 AND qs.voided_at IS NULL AND qs.deleted_at IS NULL)))
  RETURNING e.id AS entry_id, e.organization_id, e.sitting_id, e.user_id, e.subject_id,
            e.admitted_by, (s.mode = 'remote') AS remote
)
INSERT INTO public.audit_events
  (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
SELECT upd.organization_id, upd.admitted_by, u.role, 'exam_sitting.entry_admitted', 'exam_sitting', upd.sitting_id,
       jsonb_build_object('entry_id', upd.entry_id, 'user_id', upd.user_id, 'subject_id', upd.subject_id,
                          'remote', upd.remote, 'backfill', true)
FROM upd
JOIN public.users u ON u.id = upd.admitted_by;
-- BACKFILL END
