-- #2210: save_quiz_answer takes a per-page-load sequence; a lower one from the same device is ignored.
-- Release note: drops save_quiz_answer(uuid, uuid, jsonb, int, uuid) and recreates it with p_seq.

ALTER TABLE quiz_session_progress
  ADD COLUMN answer_seq       int  NULL,
  ADD COLUMN answer_device_id uuid NULL;

ALTER TABLE quiz_session_progress
  ADD CONSTRAINT quiz_session_progress_answer_seq_positive CHECK (answer_seq > 0) NOT VALID,
  ADD CONSTRAINT quiz_session_progress_answer_seq_pair
    CHECK ((answer_seq IS NULL) = (answer_device_id IS NULL)) NOT VALID;
ALTER TABLE quiz_session_progress VALIDATE CONSTRAINT quiz_session_progress_answer_seq_positive;
ALTER TABLE quiz_session_progress VALIDATE CONSTRAINT quiz_session_progress_answer_seq_pair;

COMMENT ON TABLE quiz_session_progress IS
  'In-progress answer per (session, question) for cross-device resume. answer NULL = viewed, unanswered. Never holds correctness or an answer key. Rows are never deleted; lifecycle follows quiz_sessions. Written only by save_quiz_answer / save_quiz_position / check_quiz_answer / check_non_mc_answer. answer_seq / answer_device_id: sequence and device of the last save_quiz_answer that passed p_seq (NULL = none).';

DROP FUNCTION save_quiz_answer(uuid, uuid, jsonb, int, uuid);

CREATE FUNCTION save_quiz_answer(
  p_session_id    uuid,
  p_question_id   uuid,
  p_answer        jsonb,
  p_time_spent_ms int,
  p_device_id     uuid,
  p_seq           int DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_session quiz_sessions;
  v_ids     jsonb;
  v_qtype   text;
  v_seq     int;
  v_device  uuid;
BEGIN
  v_session := _lock_session_for_progress(p_session_id, p_device_id);

  v_ids := v_session.config->'question_ids';
  IF v_ids IS NULL OR jsonb_typeof(v_ids) <> 'array' THEN
    RAISE EXCEPTION 'session_config_malformed';
  END IF;
  IF p_question_id IS NULL OR NOT (v_ids @> to_jsonb(p_question_id::text)) THEN
    RAISE EXCEPTION 'question_not_in_session';
  END IF;

  IF p_time_spent_ms IS NULL OR p_time_spent_ms < 0 OR p_time_spent_ms > 86400000 THEN
    RAISE EXCEPTION 'invalid_time_spent';
  END IF;

  -- §15 carve-out: no deleted_at filter. The question is reached via an id proven to be in the
  -- write-once quiz_sessions.config.question_ids (frozen by trg_quiz_sessions_immutable_columns),
  -- so a question soft-deleted mid-session stays answerable. docs/database.md §3 "Scoring
  -- Soft-Deleted Questions".
  SELECT q.question_type INTO v_qtype FROM questions q WHERE q.id = p_question_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'question_not_in_session';
  END IF;

  -- 131072 covers the Zod caps: 50 diagram mapping pairs of two 200-char ids (6 B/char worst case).
  IF p_answer IS NULL OR octet_length(p_answer::text) > 131072
     OR NOT _validate_progress_answer(p_answer, v_qtype) THEN
    RAISE EXCEPTION 'invalid_answer';
  END IF;

  IF p_seq IS NULL THEN
    PERFORM _save_progress_row(p_session_id, p_question_id, v_session.student_id,
                               p_answer, p_time_spent_ms, p_device_id);
    RETURN 'applied';
  END IF;

  IF p_device_id IS NULL THEN
    RAISE EXCEPTION 'invalid_device';
  END IF;
  IF p_seq < 1 THEN
    RAISE EXCEPTION 'invalid_sequence';
  END IF;

  -- The session row lock taken above serialises every writer of this progress row.
  SELECT p.answer_seq, p.answer_device_id INTO v_seq, v_device
  FROM quiz_session_progress p
  WHERE p.session_id = p_session_id AND p.question_id = p_question_id;

  -- Another device (or none stored) passed the lock, so its save is newer. Same device: compare.
  IF v_device IS NOT DISTINCT FROM p_device_id THEN
    IF v_seq = p_seq THEN
      RETURN 'duplicate';
    ELSIF v_seq > p_seq THEN
      RETURN 'stale';
    END IF;
  END IF;

  INSERT INTO quiz_session_progress AS p
    (session_id, question_id, student_id, answer, time_spent_ms, answered_at, updated_at,
     answer_seq, answer_device_id)
  VALUES
    (p_session_id, p_question_id, v_session.student_id, p_answer, p_time_spent_ms, now(), now(),
     p_seq, p_device_id)
  ON CONFLICT (session_id, question_id) DO UPDATE
  SET answer           = EXCLUDED.answer,
      time_spent_ms    = GREATEST(p.time_spent_ms, EXCLUDED.time_spent_ms),
      answered_at      = now(),
      updated_at       = now(),
      answer_seq       = EXCLUDED.answer_seq,
      answer_device_id = EXCLUDED.answer_device_id
  WHERE p.answer_device_id IS DISTINCT FROM EXCLUDED.answer_device_id
     OR p.answer_seq < EXCLUDED.answer_seq;
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION save_quiz_answer(uuid, uuid, jsonb, int, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION save_quiz_answer(uuid, uuid, jsonb, int, uuid, int) TO authenticated;

ALTER FUNCTION save_quiz_position(uuid, int, uuid[], uuid, uuid, int) SET search_path = public, pg_temp;
ALTER FUNCTION claim_quiz_session(uuid, uuid) SET search_path = public, pg_temp;
ALTER FUNCTION save_quiz_for_later(uuid, uuid) SET search_path = public, pg_temp;
ALTER FUNCTION resume_saved_quiz(uuid, uuid) SET search_path = public, pg_temp;
ALTER FUNCTION discard_saved_quiz(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION get_quiz_progress(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION _save_progress_row(uuid, uuid, uuid, jsonb, int, uuid) SET search_path = public, pg_temp;
ALTER FUNCTION _validate_progress_answer(jsonb, text) SET search_path = public, pg_temp;
ALTER FUNCTION check_quiz_answer(uuid, text, uuid, uuid, int) SET search_path = public, pg_temp;
ALTER FUNCTION check_non_mc_answer(uuid, uuid, text, jsonb, jsonb, jsonb, uuid, int) SET search_path = public, pg_temp;
ALTER FUNCTION _lock_session_for_progress(uuid, uuid, boolean) SET search_path = public, pg_temp;
