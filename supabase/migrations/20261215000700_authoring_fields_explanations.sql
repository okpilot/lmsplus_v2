-- #1397: get_question_authoring_fields also returns both explanation columns, so the admin list
-- no longer selects them from questions. A changed RETURNS TABLE cannot be replaced.

DROP FUNCTION public.get_question_authoring_fields(uuid);

CREATE FUNCTION public.get_question_authoring_fields(p_question_id uuid)
 RETURNS TABLE(canonical_answer text, accepted_synonyms text[], dialog_template text, blanks_config jsonb, correct_option_id text, explanation_text text, explanation_image_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid    UUID := auth.uid();
  v_org_id UUID;
BEGIN
  -- Auth + admin check (security.md §7)
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Resolve the caller's org (admin's own profile must be active).
  -- Org is derived from auth.uid(), never passed as a parameter.
  SELECT u.organization_id INTO v_org_id
  FROM users u
  WHERE u.id = v_uid AND u.deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found';
  END IF;

  -- Columns are table-qualified: all of them are also RETURNS TABLE output
  -- variables, so bare references would be ambiguous (column vs OUT param).
  RETURN QUERY
  SELECT q.canonical_answer, q.accepted_synonyms, q.dialog_template, q.blanks_config, q.correct_option_id,
         q.explanation_text, q.explanation_image_url
  FROM questions q
  WHERE q.id = p_question_id
    AND q.organization_id = v_org_id
    AND q.deleted_at IS NULL;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_question_authoring_fields(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_question_authoring_fields(uuid) TO authenticated, service_role;
