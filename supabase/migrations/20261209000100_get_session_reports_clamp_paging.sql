-- get_session_reports clamps p_limit (1..1000, default 10) and p_offset (>= 0) (#1974).
-- Body copied from 20261017000500 plus the clamp block; SET search_path restates 20261026000100's public, pg_temp.
-- CREATE OR REPLACE keeps grants.

CREATE OR REPLACE FUNCTION public.get_session_reports(
  p_sort  TEXT DEFAULT 'started_at',
  p_dir   TEXT DEFAULT 'desc',
  p_limit INT DEFAULT 10,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (
  id               UUID,
  mode             TEXT,
  total_questions  INT,
  correct_count    INT,
  score_percentage NUMERIC,
  started_at       TIMESTAMPTZ,
  ended_at         TIMESTAMPTZ,
  subject_id       UUID,
  subject_name     TEXT,
  subject_code     TEXT,
  total_count      BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID;
  v_sort TEXT;
  v_dir  TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Active-user gate (#883): a soft-deleted account with a live JWT must not keep
  -- reading its historical session reports. Alias `users u` — the RETURNS TABLE declares
  -- an `id` OUT param, so an unqualified `id` here would be ambiguous (42702, §5(c)).
  PERFORM 1 FROM users u WHERE u.id = v_uid AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  CASE p_sort
    WHEN 'started_at'       THEN v_sort := 'qs.started_at';
    WHEN 'score_percentage'  THEN v_sort := 'qs.score_percentage';
    WHEN 'subject_name'      THEN v_sort := 'es.name';
    ELSE v_sort := 'qs.started_at';
  END CASE;

  IF lower(p_dir) = 'asc' THEN
    v_dir := 'ASC';
  ELSE
    v_dir := 'DESC';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 THEN
    p_limit := 10;
  ELSIF p_limit > 1000 THEN
    p_limit := 1000;
  END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN
    p_offset := 0;
  END IF;

  RETURN QUERY EXECUTE format(
    'SELECT
       qs.id,
       qs.mode::TEXT,
       qs.total_questions,
       qs.correct_count,
       qs.score_percentage,
       qs.started_at,
       qs.ended_at,
       qs.subject_id,
       es.name AS subject_name,
       es.code AS subject_code,
       count(*) OVER() AS total_count
     FROM quiz_sessions qs
     LEFT JOIN easa_subjects es ON es.id = qs.subject_id
     WHERE qs.student_id = $1
       AND qs.ended_at IS NOT NULL
       AND qs.deleted_at IS NULL
       AND qs.mode <> ''internal_exam''
     ORDER BY %s %s NULLS LAST, qs.id ASC
     LIMIT $2 OFFSET $3',
    v_sort, v_dir
  )
  USING v_uid, p_limit, p_offset;
END;
$$;

