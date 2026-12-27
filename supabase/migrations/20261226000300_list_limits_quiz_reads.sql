-- Each list that a client sends has a maximum here too, because a client can call these functions
-- without the app.
CREATE OR REPLACE FUNCTION public.get_quiz_questions(p_question_ids uuid[])
 RETURNS TABLE(id uuid, question_text text, question_image_url text, options jsonb, subject_code text, topic_name text, subtopic_name text, lo_reference text, difficulty text, explanation_text text, explanation_image_url text, question_number text, question_type text, dialog_template text, blanks_safe jsonb, ordering_items_shuffled jsonb, diagram_config_public jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org_id uuid;
  v_live_mode text;
  v_live_exam boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- The function has owner rights, so row rules do not apply: this read refuses a deactivated caller
  -- and gives the organisation that limits the read of questions.
  SELECT u.organization_id INTO v_org_id
  FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  -- The maximum counts all ids, also equal ones.
  IF cardinality(p_question_ids) > 500 THEN
    RAISE EXCEPTION 'too_many_questions';
  END IF;

  -- During a live exam the explanations are withheld.
  v_live_mode := private.live_exam_mode();
  v_live_exam := v_live_mode IS NOT NULL;

  RETURN QUERY
  SELECT
    q.id,
    q.question_text,
    q.question_image_url,
    -- Only id and text reach the student, in a random order.
    CASE WHEN q.question_type = 'multiple_choice' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', opt->>'id', 'text', opt->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.options) AS opt)
    ELSE NULL END AS options,
    s.code    AS subject_code,
    t.name    AS topic_name,
    st.name   AS subtopic_name,
    q.lo_reference,
    q.difficulty,
    CASE WHEN v_live_exam THEN NULL ELSE q.explanation_text END AS explanation_text,
    CASE WHEN v_live_exam THEN NULL ELSE q.explanation_image_url END AS explanation_image_url,
    q.question_number,
    q.question_type,
    -- {{n|canonical; synonyms}} becomes {{n}}, because the rest is the answer key. The value ends at
    -- '}}', so a single '}' in a value does not end the match.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      regexp_replace(q.dialog_template, '\{\{(\d+)\|(?:[^}]|\}(?!\}))*\}\}', '{{\1}}', 'g')
    ELSE NULL END AS dialog_template,
    -- Only the positions: the canonical answers and the synonyms are the answer key.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('index', (b->>'index')::int)
         ORDER BY (b->>'index')::int
       )
       FROM jsonb_array_elements(q.blanks_config) AS b)
    ELSE NULL END AS blanks_safe,
    -- The stored order is the answer key, so the items are shuffled.
    CASE WHEN q.question_type = 'ordering' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', e->>'id', 'text', e->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.ordering_items) AS e)
    ELSE NULL END AS ordering_items_shuffled,
    -- `answer` is the answer key and is left out. The labels are shuffled, so that their position does
    -- not point to a zone.
    CASE WHEN q.question_type = 'diagram_label' THEN
      jsonb_build_object(
        'image_ref', q.diagram_config->'image_ref',
        -- Only the named keys: another key of a stored zone must not reach the student.
        'zones',     (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', z.elem->>'id',
              'x',  z.elem->'x',
              'y',  z.elem->'y',
              'w',  z.elem->'w',
              'h',  z.elem->'h'
            )
            ORDER BY z.ord
          )
          FROM jsonb_array_elements(q.diagram_config->'zones') WITH ORDINALITY AS z(elem, ord)
        ),
        'labels',    (
          SELECT jsonb_agg(
            jsonb_build_object('id', lbl->>'id', 'text', lbl->>'text')
            ORDER BY random()
          )
          FROM jsonb_array_elements(q.diagram_config->'labels') AS lbl
        )
      )
    ELSE NULL END AS diagram_config_public
  FROM questions q
  JOIN easa_subjects  s  ON s.id = q.subject_id
  JOIN easa_topics    t  ON t.id = q.topic_id
  LEFT JOIN easa_subtopics st ON st.id = q.subtopic_id
  WHERE q.id = ANY(p_question_ids)
    AND q.organization_id = v_org_id
    AND q.deleted_at IS NULL
    AND q.status = 'active'
    AND q.subject_id IN (SELECT private.accessible_subject_ids())
    -- During a running supervised exam: only the questions of that attempt (R-ASSESS-05).
    AND (
      v_live_mode IS DISTINCT FROM 'internal_exam'
      OR EXISTS (
        SELECT 1
        FROM quiz_sessions qs
        WHERE qs.student_id = auth.uid()
          AND qs.mode = 'internal_exam'
          AND qs.ended_at IS NULL
          AND qs.deleted_at IS NULL
          AND qs.config->'question_ids' ? q.id::text
      )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_quiz_position(p_session_id uuid, p_current_index integer, p_pinned_question_ids uuid[], p_device_id uuid, p_question_id uuid DEFAULT NULL::uuid, p_time_spent_ms integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_session quiz_sessions;
  v_ids     jsonb;
  v_pins    uuid[];
BEGIN
  v_session := _lock_session_for_progress(p_session_id, p_device_id);

  -- The maximum counts all ids, also equal ones.
  IF cardinality(p_pinned_question_ids) > 500 THEN
    RAISE EXCEPTION 'too_many_questions';
  END IF;

  v_ids := v_session.config->'question_ids';
  IF v_ids IS NULL OR jsonb_typeof(v_ids) <> 'array' THEN
    RAISE EXCEPTION 'session_config_malformed';
  END IF;

  IF p_current_index IS NULL OR p_current_index < 0 OR p_current_index >= v_session.total_questions THEN
    RAISE EXCEPTION 'invalid_position';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(COALESCE(p_pinned_question_ids, '{}'::uuid[])) AS pin WHERE pin IS NULL) THEN
    RAISE EXCEPTION 'question_not_in_session';
  END IF;

  v_pins := ARRAY(SELECT DISTINCT pin FROM unnest(COALESCE(p_pinned_question_ids, '{}'::uuid[])) AS pin);
  IF EXISTS (
    SELECT 1 FROM unnest(v_pins) AS pin WHERE NOT (v_ids @> to_jsonb(pin::text))
  ) THEN
    RAISE EXCEPTION 'question_not_in_session';
  END IF;

  IF (p_question_id IS NULL) <> (p_time_spent_ms IS NULL) THEN
    RAISE EXCEPTION 'invalid_time_spent';
  END IF;
  IF p_question_id IS NOT NULL THEN
    IF NOT (v_ids @> to_jsonb(p_question_id::text)) THEN
      RAISE EXCEPTION 'question_not_in_session';
    END IF;
    IF p_time_spent_ms < 0 OR p_time_spent_ms > 86400000 THEN
      RAISE EXCEPTION 'invalid_time_spent';
    END IF;
  END IF;

  UPDATE quiz_sessions qs
  SET current_index = p_current_index, pinned_question_ids = v_pins
  WHERE qs.id = p_session_id;

  IF p_question_id IS NOT NULL THEN
    INSERT INTO quiz_session_progress AS p
      (session_id, question_id, student_id, answer, time_spent_ms, answered_at, updated_at)
    VALUES
      (p_session_id, p_question_id, v_session.student_id, NULL, p_time_spent_ms, NULL, now())
    ON CONFLICT (session_id, question_id) DO UPDATE
    SET time_spent_ms = GREATEST(p.time_spent_ms, EXCLUDED.time_spent_ms),
        updated_at    = now();
  END IF;
END;
$function$;
