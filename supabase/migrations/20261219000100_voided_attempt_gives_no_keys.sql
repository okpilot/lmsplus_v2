-- The three report functions give no rows for a voided attempt (R-ASSESS-04, R-ASSESS-08).
-- CREATE OR REPLACE keeps the grants.

CREATE OR REPLACE FUNCTION public.get_report_correct_options(p_session_id uuid)
 RETURNS TABLE(question_id uuid, correct_option_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Active-user gate: a soft-deleted caller with a still-valid JWT must not keep reading
  -- the MC answer key for their completed sessions. Mirrors check_quiz_answer (mig 117)
  -- and the admin sibling below, which gates via its org lookup (#856, CR-local).
  PERFORM 1
  FROM users
  WHERE id = auth.uid()
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM quiz_sessions
    WHERE id = p_session_id
      AND student_id = auth.uid()
      AND ended_at IS NOT NULL
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Session not found, not owned, or not completed';
  END IF;

  -- #1397: a live internal exam closes the old reports.
  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  IF EXISTS (
    SELECT 1 FROM quiz_sessions qs
    WHERE qs.id = p_session_id
      AND qs.student_id = auth.uid()
      AND qs.deleted_at IS NULL
      AND qs.voided_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  -- Ownership verified above via EXISTS on quiz_sessions.
  -- This SECURITY DEFINER function bypasses RLS — do not remove the guard.
  -- No q.deleted_at filter: §15 (c) carve-out via the write-once quiz_session_answers.question_id
  -- (docs/security.md §15; docs/database.md §3 "Scoring Soft-Deleted Questions").
  RETURN QUERY
  SELECT DISTINCT ON (sa.question_id)
    sa.question_id,
    q.correct_option_id
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id
  ORDER BY sa.question_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_report_answer_keys(p_session_id uuid)
 RETURNS TABLE(question_id uuid, question_type text, blank_index integer, answer_key text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Active-user gate (mirrors get_report_correct_options, mig 114).
  PERFORM 1
  FROM users
  WHERE id = auth.uid()
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM quiz_sessions
    WHERE id = p_session_id
      AND student_id = auth.uid()
      AND ended_at IS NOT NULL
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Session not found, not owned, or not completed';
  END IF;

  -- #1397: a live internal exam closes the old reports.
  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  IF EXISTS (
    SELECT 1 FROM quiz_sessions qs
    WHERE qs.id = p_session_id
      AND qs.student_id = auth.uid()
      AND qs.deleted_at IS NULL
      AND qs.voided_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  -- short_answer: ONE row per question.
  -- No q.deleted_at filter: §15 (c) carve-out via the write-once quiz_session_answers.question_id
  -- (docs/security.md §15; docs/database.md §3 "Scoring Soft-Deleted Questions").
  RETURN QUERY
  SELECT DISTINCT ON (q.id)
    q.id              AS question_id,
    q.question_type   AS question_type,
    NULL::int         AS blank_index,
    q.canonical_answer AS answer_key
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id
    AND q.question_type = 'short_answer'
  ORDER BY q.id;

  -- dialog_fill: ONE row PER BLANK.
  RETURN QUERY
  SELECT DISTINCT ON (q.id, (b->>'index')::int)
    q.id            AS question_id,
    q.question_type AS question_type,
    (b->>'index')::int AS blank_index,
    b->>'canonical' AS answer_key
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.blanks_config) AS b
  WHERE sa.session_id = p_session_id
    AND q.question_type = 'dialog_fill'
  ORDER BY q.id, (b->>'index')::int;

  -- ordering: ONE row PER SLOT — answer_key = canonical item text at that slot.
  RETURN QUERY
  SELECT DISTINCT ON (q.id, ord.idx)
    q.id              AS question_id,
    q.question_type   AS question_type,
    (ord.idx - 1)::int AS blank_index,
    ord.elem->>'text' AS answer_key
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.ordering_items) WITH ORDINALITY AS ord(elem, idx)
  WHERE sa.session_id = p_session_id
    AND q.question_type = 'ordering'
  ORDER BY q.id, ord.idx;

  -- diagram_label: ONE row PER ZONE — answer_key = the display TEXT of the
  -- label canonically assigned to that zone. 2-hop resolve: zone -> the
  -- diagram_config.answer entry for this zone_id -> its label_id -> that
  -- label's text in diagram_config.labels.
  RETURN QUERY
  SELECT DISTINCT ON (q.id, ord.idx)
    q.id              AS question_id,
    q.question_type   AS question_type,
    (ord.idx - 1)::int AS blank_index,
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
    ) AS answer_key
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  CROSS JOIN LATERAL jsonb_array_elements(q.diagram_config->'zones') WITH ORDINALITY AS ord(elem, idx)
  WHERE sa.session_id = p_session_id
    AND q.question_type = 'diagram_label'
  ORDER BY q.id, ord.idx;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_report_explanations(p_session_id uuid)
RETURNS TABLE (question_id uuid, explanation_text text, explanation_image_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM 1
  FROM users u
  WHERE u.id = auth.uid()
    AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM quiz_sessions qs
    WHERE qs.id = p_session_id
      AND qs.student_id = auth.uid()
      AND qs.ended_at IS NOT NULL
      AND qs.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Session not found, not owned, or not completed';
  END IF;

  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  IF EXISTS (
    SELECT 1 FROM quiz_sessions qs
    WHERE qs.id = p_session_id
      AND qs.student_id = auth.uid()
      AND qs.deleted_at IS NULL
      AND qs.voided_at IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  -- Ownership verified above via EXISTS on quiz_sessions.
  -- This SECURITY DEFINER function bypasses RLS — do not remove the guard.
  -- No q.deleted_at filter: §15 (c) carve-out via the write-once quiz_session_answers.question_id
  -- (docs/security.md §15; docs/database.md §3 "Scoring Soft-Deleted Questions").
  RETURN QUERY
  SELECT DISTINCT ON (sa.question_id)
    sa.question_id,
    q.explanation_text,
    q.explanation_image_url
  FROM quiz_session_answers sa
  JOIN questions q ON q.id = sa.question_id
  WHERE sa.session_id = p_session_id
  ORDER BY sa.question_id;
END;
$$;
