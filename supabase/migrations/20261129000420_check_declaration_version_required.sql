-- private.check_declaration_version: sitting codes require a declaration version. #1778
CREATE OR REPLACE FUNCTION private.check_declaration_version(p_mode text, p_version text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_version IS NULL THEN RAISE EXCEPTION 'declaration_required'; END IF;
  IF p_version IS DISTINCT FROM (CASE p_mode WHEN 'remote' THEN 'remote-v1' WHEN 'in_person' THEN 'in-person-v1' END) THEN
    RAISE EXCEPTION 'invalid_declaration_version';
  END IF;
END;
$$;
