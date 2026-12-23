-- A student reads no result of a voided attempt in the own event log (R-ASSESS-04, R-ASSESS-08).

-- No deleted_at filter: the check only closes rows.
CREATE POLICY "audit_events_select_not_voided"
  ON public.audit_events AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (
    metadata ?| ARRAY['score', 'correct_count', 'passed']
    AND EXISTS (
      SELECT 1 FROM public.quiz_sessions v
      WHERE v.id = audit_events.resource_id
        AND v.student_id = (SELECT auth.uid())
        AND v.voided_at IS NOT NULL
    )
  ));
