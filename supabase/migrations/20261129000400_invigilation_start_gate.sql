-- start_internal_exam_session: admit gate + declaration columns + admit backfill. #1778
ALTER TABLE public.quiz_sessions
  ADD COLUMN declaration_version text
    CONSTRAINT quiz_sessions_declaration_version_len
    CHECK (declaration_version IS NULL OR char_length(declaration_version) BETWEEN 1 AND 40),
  ADD COLUMN declaration_accepted_at timestamptz;

CREATE OR REPLACE FUNCTION private.check_declaration_version(p_mode text, p_version text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_version IS NULL THEN RETURN; END IF;
  IF char_length(p_version) NOT BETWEEN 1 AND 40
     OR p_version IS DISTINCT FROM (CASE p_mode WHEN 'remote' THEN 'remote-v1' WHEN 'in_person' THEN 'in-person-v1' END) THEN
    RAISE EXCEPTION 'invalid_declaration_version';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.check_declaration_version(text, text) FROM PUBLIC, anon, authenticated;

-- Columns aliased as qs.*: the caller's RETURNS TABLE exposes time_limit_seconds and started_at as bare names (PG 42702).
CREATE OR REPLACE FUNCTION private.overdue_internal_session(p_student uuid, p_org uuid, p_subject uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$ SELECT qs.id FROM public.quiz_sessions qs
      WHERE qs.student_id = p_student AND qs.organization_id = p_org AND qs.subject_id = p_subject
        AND qs.mode = 'internal_exam' AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
        AND qs.time_limit_seconds IS NOT NULL AND qs.started_at IS NOT NULL
        AND now() > qs.started_at + ((qs.time_limit_seconds + 30) || ' seconds')::interval
      LIMIT 1 $$;
REVOKE EXECUTE ON FUNCTION private.overdue_internal_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.start_internal_exam_session(text);
CREATE FUNCTION public.start_internal_exam_session(p_code text, p_declaration_version text DEFAULT NULL)
 RETURNS TABLE(session_id uuid, question_ids uuid[], time_limit_seconds integer, total_questions integer, pass_mark integer, started_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_student_id      uuid := auth.uid();
  v_org_id          uuid;
  v_student_role    text;
  v_code_id         uuid;
  v_code_subject    uuid;
  v_code_student    uuid;
  v_code_org        uuid;
  v_code_expires    timestamptz;
  v_code_consumed   timestamptz;
  v_code_voided     timestamptz;
  v_code_entry      uuid;
  v_sitting_id      uuid;
  v_sitting_status  text;
  v_sitting_at      timestamptz;
  v_sitting_mode    text;
  v_admitted        timestamptz;
  v_decl            text;
  v_old_session_id  uuid;
  v_config_id       uuid;
  v_total_questions int;
  v_time_limit      int;
  v_pass_mark       int;
  v_dist            record;
  v_selected_ids    uuid[] := '{}';
  v_topic_ids       uuid[];
  v_session_id      uuid;
  v_started_at      timestamptz;
  v_consumed_rows   int;
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  -- Capture org AND role in one deleted_at-filtered read at authz time.
  -- The cached role is reused in the audit INSERT below so a mid-call
  -- soft-delete of the student row cannot NULL-abort an already-authorised
  -- session start (audit_events.actor_role is NOT NULL).
  SELECT u.organization_id, u.role INTO v_org_id, v_student_role
  FROM public.users u
  WHERE u.id = v_student_id AND u.deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  -- Owner's live unused sitting code: lock its sitting before the code row.
  SELECT s.id, s.status, s.scheduled_at, s.mode
  INTO v_sitting_id, v_sitting_status, v_sitting_at, v_sitting_mode
  FROM public.internal_exam_codes iec
  JOIN public.exam_sitting_entries e ON e.id = iec.sitting_entry_id AND e.deleted_at IS NULL
  JOIN public.exam_sittings s ON s.id = e.sitting_id AND s.organization_id = v_org_id
    AND s.deleted_at IS NULL
  WHERE iec.code = p_code
    AND iec.student_id = v_student_id
    AND iec.organization_id = v_org_id
    AND iec.deleted_at IS NULL
    AND iec.voided_at IS NULL
    AND iec.consumed_at IS NULL
  FOR SHARE OF s;

  IF v_sitting_id IS NOT NULL THEN
    SELECT e.admitted_at INTO v_admitted
    FROM public.internal_exam_codes iec
    JOIN public.exam_sitting_entries e ON e.id = iec.sitting_entry_id AND e.deleted_at IS NULL
    WHERE iec.code = p_code
      AND iec.student_id = v_student_id
      AND iec.deleted_at IS NULL
    FOR SHARE OF e;
  END IF;

  SELECT iec.id, iec.subject_id, iec.student_id, iec.organization_id,
         iec.expires_at, iec.consumed_at, iec.voided_at, iec.sitting_entry_id
  INTO v_code_id, v_code_subject, v_code_student, v_code_org,
       v_code_expires, v_code_consumed, v_code_voided, v_code_entry
  FROM public.internal_exam_codes iec
  WHERE iec.code = p_code
    AND iec.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  IF v_code_student <> v_student_id THEN
    RAISE EXCEPTION 'code_not_yours';
  END IF;
  IF v_code_voided IS NOT NULL THEN
    RAISE EXCEPTION 'code_voided';
  END IF;
  IF v_code_consumed IS NOT NULL THEN
    RAISE EXCEPTION 'code_already_used';
  END IF;
  IF v_code_expires <= now() THEN
    RAISE EXCEPTION 'code_expired';
  END IF;

  IF v_code_org IS NULL OR v_code_org <> v_org_id THEN
    RAISE EXCEPTION 'code_not_yours';
  END IF;

  -- Entry present but no sitting locked: entry removed, or code issued after the pre-read.
  IF v_code_entry IS NOT NULL AND v_sitting_id IS NULL THEN
    RAISE EXCEPTION 'code_not_found';
  END IF;

  -- Enrolment pre-gate: raise before any subject-scoped read or side effect, so a non-enrolled
  -- caller learns nothing about the hidden subject. trg_quiz_sessions_enforce_enrolment stays the
  -- INSERT backstop. NULL v_code_subject falls through unless the
  -- caller has no accessible subject (NULL NOT IN <empty set> is TRUE).
  IF v_code_subject NOT IN (SELECT private.accessible_subject_ids()) THEN
    RAISE EXCEPTION 'not_enrolled';
  END IF;

  -- Auto-complete any same-subject internal_exam past +30s grace.
  v_old_session_id := private.overdue_internal_session(v_student_id, v_org_id, v_code_subject);
  IF v_old_session_id IS NOT NULL THEN
    PERFORM public.complete_overdue_exam_session(v_old_session_id);
  END IF;

  -- A raise here rolls back the overdue auto-complete above.
  PERFORM private.sitting_redeem_gate(v_code_entry, v_sitting_status, v_sitting_at);

  IF v_code_entry IS NOT NULL THEN
    IF v_admitted IS NULL THEN
      RAISE EXCEPTION 'not_admitted';
    END IF;
    PERFORM private.check_declaration_version(v_sitting_mode, p_declaration_version);
    v_decl := p_declaration_version;
  END IF;

  -- Single-active-session invariant (#1011, mig 136): at most one active session
  -- per student across all modes.
  -- (1) An abandoned ephemeral Discovery row never blocks — auto-clear it.
  UPDATE public.quiz_sessions SET deleted_at = now()
   WHERE student_id = v_student_id AND mode = 'discovery'
     AND ended_at IS NULL AND deleted_at IS NULL;
  -- (2) Block on any OTHER active session this call will not itself resume.
  -- Same-subject internal_exam is self-excluded so the precise
  -- 'active_session_exists' guard below still yields its specific message.
  IF EXISTS (
    SELECT 1 FROM public.quiz_sessions qs
     WHERE qs.student_id = v_student_id
       AND qs.ended_at IS NULL AND qs.deleted_at IS NULL
       AND NOT (qs.mode = 'internal_exam' AND qs.subject_id = v_code_subject)
  ) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;

  -- Pre-INSERT guard. Concurrency-safe source of truth is the partial unique
  -- index on (student_id, organization_id, subject_id) WHERE mode='internal_exam'
  -- AND ended_at IS NULL AND deleted_at IS NULL (mig 069) caught by the
  -- EXCEPTION handler around the INSERT below.
  IF EXISTS (
    SELECT 1 FROM public.quiz_sessions qs
    WHERE qs.student_id = v_student_id
      AND qs.organization_id = v_org_id
      AND qs.subject_id = v_code_subject
      AND qs.mode = 'internal_exam'
      AND qs.ended_at IS NULL
      AND qs.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'active_session_exists';
  END IF;

  -- After the active-session guard: a running same-subject session that finishes with a pass is refused by one or the other.
  IF v_code_entry IS NOT NULL THEN
    PERFORM private.sitting_pass_gate(v_org_id, v_student_id, v_code_subject);
  END IF;

  SELECT ec.id, ec.total_questions, ec.time_limit_seconds, ec.pass_mark
  INTO v_config_id, v_total_questions, v_time_limit, v_pass_mark
  FROM public.exam_configs ec
  WHERE ec.organization_id = v_org_id
    AND ec.subject_id = v_code_subject
    AND ec.enabled = true
    AND ec.deleted_at IS NULL;
  IF v_config_id IS NULL THEN
    RAISE EXCEPTION 'exam_config_required';
  END IF;

  FOR v_dist IN
    SELECT ecd.topic_id, ecd.subtopic_id, ecd.question_count
    FROM public.exam_config_distributions ecd
    WHERE ecd.exam_config_id = v_config_id
    ORDER BY ecd.topic_id, ecd.subtopic_id NULLS LAST
  LOOP
    v_topic_ids := ARRAY(
      SELECT q.id
      FROM public.questions q
      WHERE q.subject_id = v_code_subject
        AND q.topic_id = v_dist.topic_id
        AND (v_dist.subtopic_id IS NULL OR q.subtopic_id = v_dist.subtopic_id)
        AND q.status = 'active'
        AND q.deleted_at IS NULL
        AND q.organization_id = v_org_id
        AND q.id != ALL(v_selected_ids)
      ORDER BY random()
      LIMIT v_dist.question_count
    );
    IF array_length(v_topic_ids, 1) IS NULL OR array_length(v_topic_ids, 1) < v_dist.question_count THEN
      RAISE EXCEPTION 'insufficient_questions_for_exam';
    END IF;
    v_selected_ids := v_selected_ids || v_topic_ids;
  END LOOP;

  IF array_length(v_selected_ids, 1) IS NULL
     OR array_length(v_selected_ids, 1) <> v_total_questions THEN
    RAISE EXCEPTION 'insufficient_questions_for_exam';
  END IF;

  BEGIN
    INSERT INTO public.quiz_sessions
      (organization_id, student_id, mode, subject_id,
       config, total_questions, time_limit_seconds,
       declaration_version, declaration_accepted_at)
    VALUES (
      v_org_id, v_student_id, 'internal_exam', v_code_subject,
      jsonb_build_object(
        'question_ids',   to_jsonb(v_selected_ids),
        'exam_config_id', v_config_id,
        'pass_mark',      v_pass_mark
      ),
      v_total_questions, v_time_limit,
      v_decl, CASE WHEN v_decl IS NOT NULL THEN now() END
    )
    RETURNING id, quiz_sessions.started_at
    INTO v_session_id, v_started_at;
  EXCEPTION WHEN unique_violation THEN
    -- The conflict can come from EITHER the same-subject internal_exam partial
    -- index (uq_internal_exam_session_active) OR the global single-active index
    -- (uq_one_active_session_per_student, mig 136) — a DIFFERENT active session
    -- could win the global race after the pre-check guard. Only raise the
    -- same-subject message when a same-subject internal_exam active row actually
    -- exists; otherwise it was a different active session.
    IF EXISTS (
      SELECT 1 FROM public.quiz_sessions qs
       WHERE qs.student_id = v_student_id
         AND qs.organization_id = v_org_id
         AND qs.subject_id = v_code_subject
         AND qs.mode = 'internal_exam'
         AND qs.ended_at IS NULL
         AND qs.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'active_session_exists';
    END IF;
    RAISE EXCEPTION 'another_session_active';
  END;

  UPDATE public.internal_exam_codes
  SET consumed_at = now(),
      consumed_session_id = v_session_id
  WHERE id = v_code_id
    AND consumed_at IS NULL;
  GET DIAGNOSTICS v_consumed_rows = ROW_COUNT;
  IF v_consumed_rows = 0 THEN
    RAISE EXCEPTION 'code_already_used';
  END IF;

  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (
    v_org_id,
    v_student_id,
    v_student_role,
    'internal_exam.started',
    'quiz_session',
    v_session_id,
    jsonb_build_object(
      'code_id',         v_code_id,
      'subject_id',      v_code_subject,
      'total_questions', v_total_questions,
      'pass_mark',       v_pass_mark,
      'sitting_id',      v_sitting_id,
      'sitting_entry_id', v_code_entry,
      'declaration_version', v_decl
    )
  );

  RETURN QUERY SELECT
    v_session_id,
    v_selected_ids,
    v_time_limit,
    v_total_questions,
    v_pass_mark,
    v_started_at;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.start_internal_exam_session(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_internal_exam_session(text, text) TO authenticated;

-- BACKFILL BEGIN
UPDATE public.exam_sitting_entries e
SET id_checked_at = COALESCE(e.id_checked_at, s.started_at),
    id_checked_by = COALESCE(e.id_checked_by, s.started_by),
    admitted_at   = s.started_at,
    admitted_by   = s.started_by
FROM public.exam_sittings s
WHERE s.id = e.sitting_id
  AND s.status = 'open'
  AND s.deleted_at IS NULL
  AND e.admitted_at IS NULL
  AND e.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.internal_exam_codes iec
    WHERE iec.sitting_entry_id = e.id
      AND iec.deleted_at IS NULL AND iec.voided_at IS NULL AND iec.consumed_at IS NULL);
-- BACKFILL END
