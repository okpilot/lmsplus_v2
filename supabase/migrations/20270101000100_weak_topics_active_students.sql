-- #1905: get_admin_weak_topics counts active students of the caller's organisation only; equal scores order by topic id.
-- Body copied from 20261130000870. CREATE OR REPLACE keeps grants.

CREATE OR REPLACE FUNCTION public.get_admin_weak_topics(
  p_limit INT DEFAULT 10
)
RETURNS TABLE (
  topic_id UUID,
  topic_name TEXT,
  subject_name TEXT,
  subject_short TEXT,
  avg_score NUMERIC,
  student_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
BEGIN
  -- Auth + admin check
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Resolve caller's org
  SELECT organization_id INTO v_org_id
  FROM users WHERE id = v_uid AND deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found';
  END IF;

  -- Clamp limit
  IF p_limit IS NULL OR p_limit < 1 THEN
    p_limit := 10;
  ELSIF p_limit > 100 THEN
    p_limit := 100;
  END IF;

  RETURN QUERY
  SELECT
    et.id AS topic_id,
    et.name AS topic_name,
    es.name AS subject_name,
    es.short AS subject_short,
    ROUND(AVG(sr.is_correct::int) * 100) AS avg_score,
    COUNT(DISTINCT sr.student_id) AS student_count
  FROM counted_student_responses sr  -- view over student_responses: excludes voided sessions; no deleted_at column
  JOIN questions q ON q.id = sr.question_id
  -- security.md §15 exception (d)(i): topic and subject are the FK parents of a live question
  JOIN easa_topics et ON et.id = q.topic_id
  JOIN easa_subjects es ON es.id = q.subject_id
  JOIN users u ON u.id = sr.student_id AND u.organization_id = v_org_id AND u.role = 'student' AND u.deleted_at IS NULL
  WHERE q.organization_id = v_org_id
    AND q.status = 'active'
    AND q.deleted_at IS NULL
  GROUP BY et.id, et.name, es.name, es.short
  ORDER BY avg_score ASC, et.id
  LIMIT p_limit;
END;
$$;
