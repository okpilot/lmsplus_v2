-- Invigilator attempt report: a finished attempt in an invigilated sitting, read by that sitting's
-- invigilator (admin: any org sitting). #1924
-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found.
-- Guard (every RPC below, via private.invigilation_report_guard): sitting_staff_guard (auth.uid, active
-- staff) -> invigilated_attempt (org, internal_exam, soft-deletes, invigilator check) -> the attempt's own
-- ended_at IS NOT NULL AND deleted_at IS NULL (no key before the attempt ended). Other candidates of the
-- same sitting may still be writing (decision, #1924). Instructors cannot be candidates
-- (resolve_sitting_students requires role = 'student'), so the security.md §4 item 6 self-oracle does not apply.
-- Admin pair get_admin_report_* is untouched; instructor org-wide RLS is not the mechanism (Decision 298).
-- Voided attempt: score fields and per-answer is_correct are NULL; the keys RPC returns no rows (Decision 300).
-- Answer keys: internal_exam question selection has no question_type filter, so non-MC keys are kept; the
-- MC key and the non-MC keys are one RPC. Bodies copied from 20260619000400 / 20260824000100.

CREATE FUNCTION private.invigilation_report_guard(p_session_id uuid)
RETURNS TABLE(org_id uuid, sitting_id uuid, student_id uuid)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_ia record;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_session_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT ia.sitting_id AS sid, ia.student_id AS stu INTO v_ia
    FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, p_session_id) ia;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_sessions qs
     WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id
       AND qs.ended_at IS NOT NULL AND qs.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'sitting_not_found';
  END IF;
  RETURN QUERY SELECT v_g.org_id, v_ia.sid, v_ia.stu;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.invigilation_report_guard(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_invigilation_report_session(p_session_id uuid)
RETURNS TABLE(session_id uuid, sitting_id uuid, mode text, subject_id uuid, subject_name text,
              subject_code text, started_at timestamptz, ended_at timestamptz, total_questions int,
              correct_count int, score_percentage numeric, passed boolean, voided_at timestamptz,
              time_limit_seconds int, end_reason text, end_actor text, student_id uuid, student_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.invigilation_report_guard(p_session_id);
  RETURN QUERY
  SELECT qs.id, v_g.sitting_id, qs.mode, qs.subject_id, s.name, s.code, qs.started_at, qs.ended_at,
         qs.total_questions,
         CASE WHEN qs.voided_at IS NULL THEN qs.correct_count END,
         CASE WHEN qs.voided_at IS NULL THEN qs.score_percentage END,
         CASE WHEN qs.voided_at IS NULL THEN qs.passed END,
         qs.voided_at, qs.time_limit_seconds, qs.end_reason, qs.end_actor, qs.student_id, u.full_name
    FROM public.quiz_sessions qs
    -- security.md §15 exception (d)(ii): subject name lookup for history (display-only).
    LEFT JOIN public.easa_subjects s ON s.id = qs.subject_id
    -- security.md §15 exception (f): a deactivated student stays named.
    LEFT JOIN public.users u ON u.id = qs.student_id
   WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id
     AND qs.ended_at IS NOT NULL AND qs.deleted_at IS NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_invigilation_report_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invigilation_report_session(uuid) TO authenticated;

CREATE FUNCTION public.list_invigilation_report_answers(p_session_id uuid)
RETURNS TABLE(id uuid, question_id uuid, answered_at timestamptz, selected_option_id text,
              is_correct boolean, response_time_ms int, response_text text, blank_index int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.invigilation_report_guard(p_session_id);
  RETURN QUERY
  SELECT sa.id, sa.question_id, sa.answered_at, sa.selected_option_id,
         CASE WHEN qs.voided_at IS NULL THEN sa.is_correct END,
         sa.response_time_ms, sa.response_text, sa.blank_index
    FROM public.quiz_session_answers sa
    JOIN public.quiz_sessions qs ON qs.id = sa.session_id
   WHERE sa.session_id = p_session_id AND qs.organization_id = v_g.org_id
     AND qs.ended_at IS NOT NULL AND qs.deleted_at IS NULL
   ORDER BY sa.answered_at, sa.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_invigilation_report_answers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_invigilation_report_answers(uuid) TO authenticated;

-- No correct_option_id here: keys come only from get_invigilation_report_answer_keys.
CREATE FUNCTION public.list_invigilation_report_questions(p_session_id uuid, p_question_ids uuid[])
RETURNS TABLE(id uuid, question_text text, question_number text, options jsonb, explanation_text text,
              explanation_image_url text, question_image_url text, question_type text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.invigilation_report_guard(p_session_id);
  IF p_question_ids IS NULL OR cardinality(p_question_ids) < 1 OR cardinality(p_question_ids) > 500 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  RETURN QUERY
  SELECT q.id, q.question_text, q.question_number, q.options, q.explanation_text,
         q.explanation_image_url, q.question_image_url, q.question_type
    FROM public.questions q
   WHERE q.id = ANY(p_question_ids)
     -- §15 carve-out: no q.deleted_at filter. The write-once column relied on is
     -- quiz_session_answers.question_id (append-only table): the reachable set is bounded by what
     -- this ended in-org session answered. See docs/database.md §3.
     AND EXISTS (
       SELECT 1 FROM public.quiz_session_answers sa
         JOIN public.quiz_sessions qs ON qs.id = sa.session_id
        WHERE sa.session_id = p_session_id AND sa.question_id = q.id
          AND qs.organization_id = v_g.org_id AND qs.ended_at IS NOT NULL AND qs.deleted_at IS NULL
     );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_invigilation_report_questions(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_invigilation_report_questions(uuid, uuid[]) TO authenticated;

-- MC rows: correct_option_id set, question_type/blank_index/answer_key from the MC branch.
-- Non-MC rows: answer_key set, correct_option_id NULL.
CREATE FUNCTION public.get_invigilation_report_answer_keys(p_session_id uuid)
RETURNS TABLE(question_id uuid, question_type text, blank_index int, answer_key text, correct_option_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
BEGIN
  SELECT * INTO v_g FROM private.invigilation_report_guard(p_session_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_sessions qs
     WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id
       AND qs.ended_at IS NOT NULL AND qs.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'sitting_not_found';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quiz_sessions qs
     WHERE qs.id = p_session_id AND qs.organization_id = v_g.org_id AND qs.voided_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  -- multiple_choice: ONE row per question.
  RETURN QUERY
  SELECT DISTINCT ON (q.id)
    q.id, q.question_type, NULL::int, NULL::text, q.correct_option_id
  FROM public.quiz_session_answers sa
  -- §15 carve-out: no q.deleted_at filter (write-once quiz_session_answers.question_id; see docs/database.md §3).
  JOIN public.questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id AND q.correct_option_id IS NOT NULL
  ORDER BY q.id;

  -- short_answer: ONE row per question.
  RETURN QUERY
  SELECT DISTINCT ON (q.id)
    q.id, q.question_type, NULL::int, q.canonical_answer, NULL::text
  FROM public.quiz_session_answers sa
  -- §15 carve-out: no q.deleted_at filter (write-once quiz_session_answers.question_id; see docs/database.md §3).
  JOIN public.questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id AND q.question_type = 'short_answer'
  ORDER BY q.id;

  -- dialog_fill: ONE row PER BLANK.
  RETURN QUERY
  SELECT DISTINCT ON (q.id, (b->>'index')::int)
    q.id, q.question_type, (b->>'index')::int, b->>'canonical', NULL::text
  FROM public.quiz_session_answers sa
  -- §15 carve-out: no q.deleted_at filter (write-once quiz_session_answers.question_id; see docs/database.md §3).
  JOIN public.questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.blanks_config) AS b
  WHERE sa.session_id = p_session_id AND q.question_type = 'dialog_fill'
  ORDER BY q.id, (b->>'index')::int;

  -- ordering: ONE row PER SLOT.
  RETURN QUERY
  SELECT DISTINCT ON (q.id, ord.idx)
    q.id, q.question_type, (ord.idx - 1)::int, ord.elem->>'text', NULL::text
  FROM public.quiz_session_answers sa
  -- §15 carve-out: no q.deleted_at filter (write-once quiz_session_answers.question_id; see docs/database.md §3).
  JOIN public.questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.ordering_items) WITH ORDINALITY AS ord(elem, idx)
  WHERE sa.session_id = p_session_id AND q.question_type = 'ordering'
  ORDER BY q.id, ord.idx;

  -- diagram_label: ONE row PER ZONE (2-hop resolve zone -> label_id -> label text).
  RETURN QUERY
  SELECT DISTINCT ON (q.id, ord.idx)
    q.id, q.question_type, (ord.idx - 1)::int,
    (
      SELECT lbl->>'text'
      FROM jsonb_array_elements(q.diagram_config->'labels') AS lbl
      WHERE lbl->>'id' = (
        SELECT ca->>'label_id'
        FROM jsonb_array_elements(q.diagram_config->'answer') AS ca
        WHERE ca->>'zone_id' = ord.elem->>'id'
        LIMIT 1
      )
      LIMIT 1
    ),
    NULL::text
  FROM public.quiz_session_answers sa
  -- §15 carve-out: no q.deleted_at filter (write-once quiz_session_answers.question_id; see docs/database.md §3).
  JOIN public.questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.diagram_config->'zones') WITH ORDINALITY AS ord(elem, idx)
  WHERE sa.session_id = p_session_id AND q.question_type = 'diagram_label'
  ORDER BY q.id, ord.idx;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_invigilation_report_answer_keys(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_invigilation_report_answer_keys(uuid) TO authenticated;
