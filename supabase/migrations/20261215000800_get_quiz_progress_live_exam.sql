-- #1397: while the caller has a live internal exam, get_quiz_progress returns no answers for an ended,
-- saved or discarded session. Status, mode and index stay; the live exam's own answers stay.
-- Body from pg_get_functiondef; only the answers part changed. CREATE OR REPLACE keeps the grants.

CREATE OR REPLACE FUNCTION public.get_quiz_progress(p_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_session quiz_sessions;
  v_answers jsonb;
  v_closed  boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM 1 FROM users u WHERE u.id = v_uid AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  SELECT qs.* INTO v_session
  FROM quiz_sessions qs
  WHERE qs.id = p_session_id AND qs.student_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_not_found';
  END IF;

  v_closed := (v_session.ended_at IS NOT NULL OR v_session.deleted_at IS NOT NULL)
              AND COALESCE(private.live_exam_mode() = 'internal_exam', false);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'question_id',   pr.question_id,
           'answer',        pr.answer,
           'time_spent_ms', pr.time_spent_ms,
           'answered_at',   pr.answered_at
         ) ORDER BY pr.updated_at, pr.question_id), '[]'::jsonb)
  INTO v_answers
  FROM quiz_session_progress pr
  WHERE pr.session_id = p_session_id AND pr.student_id = v_uid AND NOT v_closed;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_session.saved_at IS NOT NULL THEN 'saved'
                   WHEN v_session.deleted_at IS NOT NULL THEN 'discarded'
                   WHEN v_session.ended_at IS NOT NULL THEN 'ended'
                   ELSE 'open' END,
    'mode', v_session.mode,
    'current_index', v_session.current_index,
    'pinned_question_ids', to_jsonb(v_session.pinned_question_ids),
    'active_device_id', v_session.active_device_id,
    'answers', v_answers
  );
END;
$function$;
