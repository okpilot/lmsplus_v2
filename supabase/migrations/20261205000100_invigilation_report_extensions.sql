-- Staff report: time extensions of one finished attempt, oldest first. #1951
-- Tokens: those of private.invigilation_report_guard.
-- At most 6 rows per session (300 s minimum preset, 1800 s cap): no LIMIT.
CREATE FUNCTION public.list_invigilation_report_extensions(p_session_id uuid)
RETURNS TABLE(id uuid, added_seconds int, reason text, granted_by_name text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.invigilation_report_guard(p_session_id);
  RETURN QUERY
  SELECT ae.id, (ae.metadata->>'added_seconds')::int, COALESCE(ae.metadata->>'reason', ''),
         COALESCE(a.full_name, 'Unknown'), ae.created_at
    FROM public.audit_events ae
    -- security.md §15 exception (f): a deactivated granter stays named
    JOIN public.users a ON a.id = ae.actor_id
   WHERE ae.organization_id = v_g.org_id
     AND ae.event_type = 'internal_exam.time_extended'
     AND ae.resource_type = 'quiz_session'
     AND ae.resource_id = p_session_id
   ORDER BY ae.created_at, ae.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_invigilation_report_extensions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_invigilation_report_extensions(uuid) TO authenticated;

CREATE INDEX idx_audit_events_time_extended ON public.audit_events (resource_id)
  WHERE event_type = 'internal_exam.time_extended';
