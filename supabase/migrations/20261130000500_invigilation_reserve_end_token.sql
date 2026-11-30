CREATE OR REPLACE FUNCTION public.void_internal_exam_code(
  p_code_id uuid,
  p_reason  text
)
RETURNS TABLE(code_id uuid, session_id uuid, session_ended boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id        uuid := auth.uid();
  v_admin_org       uuid;
  v_admin_role      text;
  v_code_org        uuid;
  v_code_consumed   timestamptz;
  v_code_voided     timestamptz;
  v_code_session_id uuid;
  v_code_entry      uuid;
  v_session_ended   timestamptz;
  v_session_done    boolean := false;
  v_session_updated int;
BEGIN
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;

  IF p_reason IS NULL OR p_reason ~ '^[[:space:]]*$' THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF length(p_reason) > 500 THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;
  IF btrim(p_reason) IN ('sitting_closed','sitting_cancelled','entry_removed','reissued_after_expiry','passed_elsewhere','attempt_ended_technical') THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  SELECT u.organization_id, u.role INTO v_admin_org, v_admin_role
  FROM public.users u
  WHERE u.id = v_admin_id AND u.deleted_at IS NULL;
  IF v_admin_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  SELECT iec.organization_id, iec.consumed_at, iec.voided_at, iec.consumed_session_id, iec.sitting_entry_id
  INTO v_code_org, v_code_consumed, v_code_voided, v_code_session_id, v_code_entry
  FROM public.internal_exam_codes iec
  WHERE iec.id = p_code_id
    AND iec.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  IF v_code_org <> v_admin_org THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  IF v_code_voided IS NOT NULL THEN
    RAISE EXCEPTION 'code_voided';
  END IF;

  IF v_code_entry IS NOT NULL AND (v_code_consumed IS NULL OR v_code_session_id IS NULL) THEN
    RAISE EXCEPTION 'sitting_code';
  END IF;

  IF v_code_consumed IS NOT NULL AND v_code_session_id IS NOT NULL THEN
    SELECT qs.ended_at
    INTO v_session_ended
    FROM public.quiz_sessions qs
    WHERE qs.id = v_code_session_id
      AND qs.organization_id = v_admin_org
      AND qs.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'session_state_changed';
    END IF;

    IF v_session_ended IS NOT NULL THEN
      RAISE EXCEPTION 'cannot_void_finished_attempt';
    END IF;

    IF v_session_ended IS NULL THEN
      UPDATE public.quiz_sessions
      SET ended_at      = now(),
          voided_at     = now(),
          correct_count = 0
      WHERE id = v_code_session_id
        AND organization_id = v_admin_org
        AND deleted_at IS NULL;
      GET DIAGNOSTICS v_session_updated = ROW_COUNT;
      IF v_session_updated = 0 THEN
        RAISE EXCEPTION 'session_state_changed';
      END IF;

      v_session_done := true;

      INSERT INTO public.audit_events
        (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
      VALUES (
        v_admin_org,
        v_admin_id,
        v_admin_role,
        'internal_exam.expired',
        'quiz_session',
        v_code_session_id,
        jsonb_build_object('reason', 'admin_voided')
      );
    END IF;
  END IF;

  UPDATE public.internal_exam_codes
  SET voided_at   = now(),
      voided_by   = v_admin_id,
      void_reason = p_reason
  WHERE id = p_code_id;

  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (
    v_admin_org,
    v_admin_id,
    v_admin_role,
    'internal_exam.code_voided',
    'internal_exam_code',
    p_code_id,
    jsonb_build_object(
      'reason',       p_reason,
      'was_consumed', (v_code_consumed IS NOT NULL),
      'session_ended', v_session_done
    )
  );

  RETURN QUERY SELECT p_code_id, v_code_session_id, v_session_done;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.void_internal_exam_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_internal_exam_code(uuid, text) TO authenticated;

-- void_sitting_code: voids ONE unused code of an editable sitting. Refuses consumed (code_in_use), voided and foreign codes.
-- It validates p_code_id but voids through private.void_unused_sitting_codes, which works by ENTRY.
-- That is the same row only because of uq_internal_exam_codes_live_entry (mig 20261116000200):
--   UNIQUE (sitting_entry_id) WHERE sitting_entry_id IS NOT NULL AND deleted_at IS NULL
--     AND (voided_at IS NULL OR consumed_at IS NOT NULL)
-- so an unvoided UNUSED code is unique per entry (the OR arm is what makes it so). The `<> 1`
-- check below is therefore a cardinality assertion on that index, not an ordinary error path.
CREATE OR REPLACE FUNCTION public.void_sitting_code(p_sitting_id uuid, p_code_id uuid, p_reason text)
RETURNS TABLE(code_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_entry uuid;
  v_consumed timestamptz;
  v_voided timestamptz;
BEGIN
  SELECT * INTO v_g FROM private.sitting_admin_guard();
  IF char_length(v_reason) < 1 OR char_length(v_reason) > 500 THEN RAISE EXCEPTION 'invalid_input'; END IF;
  -- The column also carries the system tokens; three readers key on 'sitting_cancelled'
  -- (mig 20261117001000, 20261117001100, 20261117001200), so free text through THIS path must not
  -- equal one. Mirrored by RESERVED_VOID_REASONS in packages/db/src/schema.ts. The legacy
  -- void_internal_exam_code still accepts any reason for a sitting code: #1820.
  IF v_reason IN ('sitting_closed','sitting_cancelled','entry_removed','reissued_after_expiry','passed_elsewhere','attempt_ended_technical')
    THEN RAISE EXCEPTION 'invalid_input'; END IF;
  PERFORM private.sitting_lock(v_g.org_id, p_sitting_id, true);

  SELECT c.consumed_at, c.voided_at, e.id INTO v_consumed, v_voided, v_entry
    FROM public.internal_exam_codes c
    JOIN public.exam_sitting_entries e ON e.id = c.sitting_entry_id
   WHERE c.id = p_code_id AND e.sitting_id = p_sitting_id
     AND c.organization_id = v_g.org_id AND e.organization_id = v_g.org_id
     AND c.deleted_at IS NULL AND e.deleted_at IS NULL
     FOR UPDATE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'code_not_found'; END IF;
  IF v_voided IS NOT NULL THEN RAISE EXCEPTION 'code_voided'; END IF;
  IF v_consumed IS NOT NULL THEN RAISE EXCEPTION 'code_in_use'; END IF;

  IF private.void_unused_sitting_codes(p_sitting_id, ARRAY[v_entry], v_reason, v_g.admin_id, v_g.admin_role, v_g.org_id) <> 1 THEN
    RAISE EXCEPTION 'code_in_use';
  END IF;
  RETURN QUERY SELECT p_code_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.void_sitting_code(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_sitting_code(uuid, uuid, text) TO authenticated;
