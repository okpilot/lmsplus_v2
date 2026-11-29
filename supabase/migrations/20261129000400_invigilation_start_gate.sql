-- Admit gate: declaration columns and helpers. #1778
ALTER TABLE public.quiz_sessions
  ADD COLUMN declaration_version text,
  ADD COLUMN declaration_accepted_at timestamptz;

ALTER TABLE public.quiz_sessions
  ADD CONSTRAINT quiz_sessions_declaration_version_len
  CHECK (declaration_version IS NULL OR char_length(declaration_version) BETWEEN 1 AND 40) NOT VALID;

ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_declaration_version_len;

CREATE OR REPLACE FUNCTION private.check_declaration_version(p_mode text, p_version text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_version IS NULL THEN RETURN; END IF;
  IF p_version IS DISTINCT FROM (CASE p_mode WHEN 'remote' THEN 'remote-v1' WHEN 'in_person' THEN 'in-person-v1' END) THEN
    RAISE EXCEPTION 'invalid_declaration_version';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.check_declaration_version(text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.overdue_internal_session(p_student uuid, p_org uuid, p_subject uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT qs.id FROM public.quiz_sessions qs
      WHERE qs.student_id = p_student AND qs.organization_id = p_org AND qs.subject_id = p_subject
        AND qs.mode = 'internal_exam' AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
        AND qs.time_limit_seconds IS NOT NULL AND qs.started_at IS NOT NULL
        AND now() > qs.started_at + ((qs.time_limit_seconds + 30) || ' seconds')::interval
      LIMIT 1 $$;
REVOKE EXECUTE ON FUNCTION private.overdue_internal_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
