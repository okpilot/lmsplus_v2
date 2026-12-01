-- Voiding a PASSED attempt restores the entry its pass auto-removed, as a FRESH entry (old entry and old code stay as history). #1778
-- Caller (end_finished_attempt_misconduct) holds the per-org restore advisory lock, sitting A SHARE, and has already voided the session.
-- At most one restore per passing session (earliest scheduled_at, then id). A skipped pair never raises (invalid_input is unreachable: one pair, non-NULL ids); every skip is logged as a WARNING.
-- Locks every candidate sitting (not A, scheduled/open, day not ended, holding any entry row of the pair) in id order BEFORE reading removal rows,
-- so a concurrent prune commits first and its removal row is visible. Candidate locks WAIT (plain FOR UPDATE via private.sitting_lock, by design so the restore stays automatic); a lock that RAISES (sitting_not_found/closed/day_ended, deadlock_detected) skips that sitting and never aborts the void.
-- Each candidate's work runs in its own sub-block: a core raise (subject, config, cap) rolls back its partial writes and skips it.
CREATE OR REPLACE FUNCTION private.restore_pruned_entries(
  p_org uuid, p_passing_session_id uuid, p_student uuid, p_subject uuid, p_sitting_a uuid, p_actor uuid, p_role text
)
RETURNS int
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_c record;
  v_r record;
  v_locked uuid[] := '{}';
  v_core record;
  v_new uuid;
  v_code uuid;
  v_expiry timestamptz;
  v_had_code boolean;
  v_issued boolean;
  v_n int := 0;
BEGIN
  FOR v_c IN
    SELECT s.id FROM public.exam_sittings s
     WHERE s.organization_id = p_org AND s.deleted_at IS NULL AND s.id <> p_sitting_a
       AND s.status IN ('scheduled', 'open') AND NOT private.sitting_day_ended(s.scheduled_at)
       AND EXISTS (SELECT 1 FROM public.exam_sitting_entries e
                    WHERE e.sitting_id = s.id AND e.user_id = p_student AND e.subject_id = p_subject)
     ORDER BY s.id
  LOOP
    BEGIN
      PERFORM private.sitting_lock(p_org, v_c.id, true);
      v_locked := v_locked || v_c.id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'restore_pruned_entries: skipped sitting % (%: %)', v_c.id, SQLSTATE, SQLERRM;
    END;
  END LOOP;

  FOR v_r IN
    SELECT e.id AS old_entry, e.sitting_id, s.scheduled_at
      FROM public.exam_sitting_entries e
      JOIN public.exam_sittings s ON s.id = e.sitting_id AND s.organization_id = p_org
      JOIN public.audit_events a ON a.organization_id = p_org AND a.resource_id = e.sitting_id
       AND a.event_type = 'exam_sitting.entry_auto_removed'
       AND a.metadata ->> 'entry_id' = e.id::text
       AND a.metadata ->> 'passing_session_id' = p_passing_session_id::text
     WHERE e.organization_id = p_org AND e.user_id = p_student AND e.subject_id = p_subject
       AND e.deleted_at IS NOT NULL AND e.sitting_id <> p_sitting_a AND e.sitting_id = ANY(v_locked)
       AND s.deleted_at IS NULL AND s.status IN ('scheduled', 'open') AND NOT private.sitting_day_ended(s.scheduled_at)
     ORDER BY s.scheduled_at, s.id
  LOOP
    BEGIN
      PERFORM 1 FROM public.easa_subjects sj WHERE sj.id = p_subject AND sj.deleted_at IS NULL FOR SHARE;
      CONTINUE WHEN NOT FOUND;
      PERFORM 1 FROM public.exam_configs ec
       WHERE ec.organization_id = p_org AND ec.subject_id = p_subject AND ec.enabled = true AND ec.deleted_at IS NULL FOR SHARE;
      CONTINUE WHEN NOT FOUND;
      CONTINUE WHEN (SELECT count(*) FROM public.exam_sitting_entries x
                      WHERE x.sitting_id = v_r.sitting_id AND x.organization_id = p_org AND x.deleted_at IS NULL) >= 2000;

      SELECT * INTO v_core FROM private.add_sitting_entries_core(
        p_org, v_r.sitting_id, ARRAY[p_student], ARRAY[p_subject], p_actor, p_role);
      CONTINUE WHEN v_core.added = 0;

      SELECT x.id INTO v_new FROM public.exam_sitting_entries x
       WHERE x.sitting_id = v_r.sitting_id AND x.user_id = p_student AND x.subject_id = p_subject
         AND x.organization_id = p_org AND x.deleted_at IS NULL;

      SELECT EXISTS (SELECT 1 FROM public.internal_exam_codes c
                      WHERE c.sitting_entry_id = v_r.old_entry AND c.organization_id = p_org
                        AND c.void_reason = 'passed_elsewhere') INTO v_had_code;
      v_issued := false;
      IF v_had_code AND EXISTS (SELECT 1 FROM private.sitting_issue_plan(p_org, v_r.sitting_id, ARRAY[p_student], ARRAY[v_new]) pl
                                 WHERE pl.action = 'issue') THEN
        v_expiry := private.sitting_code_expiry(v_r.scheduled_at);
        v_code := private.insert_internal_exam_code(p_org, v_new, p_subject, p_student, p_actor, v_expiry);
        INSERT INTO public.audit_events
          (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
        VALUES (p_org, p_actor, p_role, 'internal_exam.code_issued', 'internal_exam_code', v_code,
          jsonb_build_object('sitting_id', v_r.sitting_id, 'entry_id', v_new, 'subject_id', p_subject,
                             'student_id', p_student, 'expires_at', v_expiry));
        v_issued := true;
      END IF;

      INSERT INTO public.audit_events
        (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
      VALUES (p_org, p_actor, p_role, 'exam_sitting.entry_auto_restored', 'exam_sitting', v_r.sitting_id,
        jsonb_build_object('sitting_id', v_r.sitting_id, 'old_entry_id', v_r.old_entry, 'entry_id', v_new,
                           'student_id', p_student, 'subject_id', p_subject,
                           'restored_from_session_id', p_passing_session_id, 'code_issued', v_issued));
      v_n := 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'restore_pruned_entries: skipped sitting % (%: %)', v_r.sitting_id, SQLSTATE, SQLERRM;
      v_n := 0;
    END;
    IF v_n > 0 THEN EXIT; END IF;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.restore_pruned_entries(uuid, uuid, uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
