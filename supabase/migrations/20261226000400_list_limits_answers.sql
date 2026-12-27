-- Each list that a client sends has a maximum here too, because a client can call these functions
-- without the app.
CREATE OR REPLACE FUNCTION public._validate_progress_answer(p_answer jsonb, p_question_type text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_keys text[];
BEGIN
  IF p_answer IS NULL OR jsonb_typeof(p_answer) <> 'object' THEN
    RETURN false;
  END IF;
  SELECT array_agg(k ORDER BY k) INTO v_keys FROM jsonb_object_keys(p_answer) AS k;
  IF v_keys IS NULL THEN
    RETURN false;
  END IF;

  IF p_question_type = 'multiple_choice' THEN
    RETURN v_keys = ARRAY['selected_option_id'] AND jsonb_typeof(p_answer->'selected_option_id') = 'string'
      AND (p_answer->>'selected_option_id') ~ '^[a-d]$';
  ELSIF p_question_type = 'short_answer' THEN
    RETURN v_keys = ARRAY['response_text'] AND jsonb_typeof(p_answer->'response_text') = 'string';
  ELSIF p_question_type = 'dialog_fill' THEN
    RETURN v_keys = ARRAY['blanks'] AND jsonb_typeof(p_answer->'blanks') = 'array'
      -- The maximum counts all items of the list, also equal ones.
      AND CASE WHEN jsonb_typeof(p_answer->'blanks') = 'array'
        THEN jsonb_array_length(p_answer->'blanks') <= 50 ELSE false END
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_answer->'blanks') AS e
        WHERE NOT CASE WHEN jsonb_typeof(e) = 'object' THEN
          COALESCE((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) AS k)
                   = ARRAY['blank_index', 'response_text'], false)
          AND jsonb_typeof(e->'blank_index') = 'number'
          AND (e->>'blank_index') ~ '^\d{1,4}$'
          AND jsonb_typeof(e->'response_text') = 'string'
        ELSE false END
      );
  ELSIF p_question_type = 'ordering' THEN
    RETURN v_keys = ARRAY['order'] AND jsonb_typeof(p_answer->'order') = 'array'
      -- The maximum counts all items of the list, also equal ones.
      AND CASE WHEN jsonb_typeof(p_answer->'order') = 'array'
        THEN jsonb_array_length(p_answer->'order') <= 50 ELSE false END
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_answer->'order') AS e
        WHERE jsonb_typeof(e) <> 'string'
      );
  ELSIF p_question_type = 'diagram_label' THEN
    RETURN v_keys = ARRAY['mapping'] AND jsonb_typeof(p_answer->'mapping') = 'array'
      -- The maximum counts all items of the list, also equal ones.
      AND CASE WHEN jsonb_typeof(p_answer->'mapping') = 'array'
        THEN jsonb_array_length(p_answer->'mapping') <= 50 ELSE false END
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_answer->'mapping') AS e
        WHERE NOT CASE WHEN jsonb_typeof(e) = 'object' THEN
          COALESCE((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) AS k)
                   = ARRAY['label_id', 'zone_id'], false)
          AND jsonb_typeof(e->'zone_id') = 'string'
          AND jsonb_typeof(e->'label_id') = 'string'
        ELSE false END
      );
  END IF;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_non_mc_answer(p_question_id uuid, p_session_id uuid, p_response_text text DEFAULT NULL::text, p_blank_answers jsonb DEFAULT NULL::jsonb, p_order jsonb DEFAULT NULL::jsonb, p_mapping jsonb DEFAULT NULL::jsonb, p_device_id uuid DEFAULT NULL::uuid, p_time_spent_ms integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_student_id           uuid := auth.uid();
  v_config               jsonb;
  v_mode                 text;
  v_session_question_ids uuid[];
  v_q                    public.questions;
  v_answer               jsonb;
  v_result               jsonb;
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM 1
  FROM users
  WHERE id = v_student_id
    AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  -- The function has owner rights, so student_id limits the read to the caller's own session.
  SELECT qs.config, qs.mode
  INTO v_config, v_mode
  FROM quiz_sessions qs
  WHERE qs.id         = p_session_id
    AND qs.student_id = v_student_id
    AND qs.ended_at   IS NULL
    AND qs.deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session not found or not owned by this student';
  END IF;

  IF v_mode NOT IN ('smart_review', 'quick_quiz') THEN
    RAISE EXCEPTION 'unsupported_session_mode';
  END IF;

  IF v_config IS NULL
     OR v_config->'question_ids' IS NULL
     OR jsonb_typeof(v_config->'question_ids') <> 'array' THEN
    RAISE EXCEPTION 'session_config_malformed';
  END IF;

  -- Membership must be proven before a column with the answer key is read.
  v_session_question_ids :=
    ARRAY(SELECT jsonb_array_elements_text(v_config->'question_ids'))::uuid[];

  IF NOT (p_question_id = ANY(v_session_question_ids)) THEN
    RAISE EXCEPTION 'question % does not belong to session %',
      p_question_id, p_session_id;
  END IF;

  -- A deleted question is read too: its id comes from the write-once config of the session
  -- (docs/security.md §15).
  SELECT q.* INTO v_q FROM questions q WHERE q.id = p_question_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'question_not_found';
  END IF;

  IF v_q.question_type = 'multiple_choice' THEN
    RAISE EXCEPTION 'unsupported_question_type';
  END IF;

  IF v_q.question_type = 'short_answer' THEN
    IF p_response_text IS NULL OR p_blank_answers IS NOT NULL OR p_order IS NOT NULL
       OR p_mapping IS NOT NULL THEN
      RAISE EXCEPTION 'answer_type_mismatch';
    END IF;

  ELSIF v_q.question_type = 'dialog_fill' THEN
    IF p_blank_answers IS NULL OR p_response_text IS NOT NULL OR p_order IS NOT NULL
       OR p_mapping IS NOT NULL THEN
      RAISE EXCEPTION 'answer_type_mismatch';
    END IF;

  ELSIF v_q.question_type = 'ordering' THEN
    IF p_order IS NULL OR p_response_text IS NOT NULL OR p_blank_answers IS NOT NULL
       OR p_mapping IS NOT NULL THEN
      RAISE EXCEPTION 'answer_type_mismatch';
    END IF;

  ELSIF v_q.question_type = 'diagram_label' THEN
    IF p_mapping IS NULL OR p_response_text IS NOT NULL OR p_blank_answers IS NOT NULL
       OR p_order IS NOT NULL THEN
      RAISE EXCEPTION 'answer_type_mismatch';
    END IF;
  END IF;

  -- Before the grading. The maximum counts all items of a list, also equal ones. A value that is no
  -- list goes on to _answer_feedback, which refuses it.
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[p_blank_answers, p_order, p_mapping]) AS l(list)
    WHERE CASE WHEN jsonb_typeof(l.list) = 'array' THEN jsonb_array_length(l.list) > 50 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_answer';
  END IF;

  -- The stored answer shape (_validate_progress_answer), built from the raw params. An unknown
  -- question_type yields NULL and is rejected by the helper.
  v_answer := CASE v_q.question_type
    WHEN 'short_answer'  THEN jsonb_build_object('response_text', p_response_text)
    WHEN 'dialog_fill'   THEN jsonb_build_object('blanks', p_blank_answers)
    WHEN 'ordering'      THEN jsonb_build_object('order', p_order)
    WHEN 'diagram_label' THEN jsonb_build_object('mapping', p_mapping)
  END;

  -- The grading must not read a longer answer. _save_progress_row has the same limit.
  IF octet_length(v_answer::text) > 131072 THEN
    RAISE EXCEPTION 'invalid_answer';
  END IF;

  v_result := _answer_feedback(v_q, v_answer);

  -- A raise rolls back the whole call, so a refused save never returns a graded result.
  IF NOT COALESCE(_validate_progress_answer(v_answer, v_q.question_type), false) THEN
    RAISE EXCEPTION 'invalid_answer';
  END IF;
  PERFORM _save_progress_row(
    p_session_id, p_question_id, v_student_id, v_answer, p_time_spent_ms, p_device_id
  );

  RETURN v_result;
END;
$function$;
