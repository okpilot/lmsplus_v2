-- #1778 (3.16f-1): voided attempts count toward no student progress.
-- counted_student_responses = student_responses minus rows whose session is voided.
-- Progress readers read the view; GDPR exports and per-session readers read the table.
-- Readers 1-5 are copies of their latest definitions (20261017000300, 20260824000300)
-- with only student_responses -> counted_student_responses; get_daily_activity also gains pg_temp in search_path.

CREATE VIEW public.counted_student_responses WITH (security_invoker = true) AS
  SELECT sr.* FROM public.student_responses sr
  WHERE NOT EXISTS (SELECT 1 FROM public.quiz_sessions v
                    WHERE v.id = sr.session_id AND v.voided_at IS NOT NULL);

COMMENT ON VIEW public.counted_student_responses IS
  'student_responses minus rows of voided sessions (quiz_sessions.voided_at IS NOT NULL). security_invoker: RLS of student_responses and quiz_sessions applies to the caller; the explicit student_id = (select auth.uid()) scope in readers stays load-bearing. Progress readers read this view; GDPR exports and per-session readers read the table. Limit: an RLS-bound staff caller would not see a voided session that is also soft-deleted (instructors_read_sessions requires deleted_at IS NULL); no such reader exists. Columns frozen at creation: redefine after any ADD COLUMN on student_responses. SELECT-only: never grant DML.';

REVOKE ALL ON public.counted_student_responses FROM PUBLIC, anon;
GRANT SELECT ON public.counted_student_responses TO authenticated;

CREATE INDEX idx_quiz_sessions_voided ON public.quiz_sessions (id) WHERE voided_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_student_mastery_stats()
RETURNS TABLE (
  subject_id uuid,
  topic_id   uuid,
  total      bigint,
  correct    bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  WITH
  -- DENOMINATOR: active questions visible to the caller (RLS = org + non-deleted).
  active_q AS (
    SELECT q.id, q.subject_id, q.topic_id
    FROM questions q
    WHERE q.status = 'active'
  ),
  -- NUMERATOR: distinct questions the caller answered correctly, attributed to the
  -- question's own subject/topic; any status (the questions JOIN is org + non-deleted via RLS).
  -- The explicit `sr.student_id = (select auth.uid())` is REQUIRED, not redundant: student_responses
  -- has a second SELECT policy (instructors_read_students) that lets an instructor/admin read
  -- ALL responses in their org, so RLS alone would aggregate org-wide for those roles. This
  -- self-scope keeps the numerator per-caller for every role (matches the legacy client read's
  -- .eq('student_id', userId)). Unauthenticated → auth.uid() NULL → zero rows.
  correct_q AS (
    SELECT DISTINCT q.id, q.subject_id, q.topic_id
    FROM counted_student_responses sr
    JOIN questions q ON q.id = sr.question_id
    WHERE sr.student_id = (select auth.uid())
      AND sr.is_correct = true
  ),
  subj_total AS (
    SELECT aq.subject_id, COUNT(*)::bigint AS total
    FROM active_q aq
    GROUP BY aq.subject_id
  ),
  subj_correct AS (
    SELECT cq.subject_id, COUNT(*)::bigint AS correct
    FROM correct_q cq
    GROUP BY cq.subject_id
  ),
  topic_total AS (
    SELECT aq.subject_id, aq.topic_id, COUNT(*)::bigint AS total
    FROM active_q aq
    GROUP BY aq.subject_id, aq.topic_id
  ),
  topic_correct AS (
    SELECT cq.subject_id, cq.topic_id, COUNT(*)::bigint AS correct
    FROM correct_q cq
    GROUP BY cq.subject_id, cq.topic_id
  )
  -- Subject-level rows (topic_id = NULL sentinel). FULL JOIN keeps a subject present on
  -- either side: active-only (correct absent -> 0) AND orphan correct-only (total absent
  -- -> 0, the #540/#664 retention case). LEFT JOIN would drop pure-orphan subjects.
  SELECT
    COALESCE(st.subject_id, sc.subject_id) AS subject_id,
    NULL::uuid                             AS topic_id,
    COALESCE(st.total, 0)                  AS total,
    COALESCE(sc.correct, 0)                AS correct
  FROM subj_total st
  FULL JOIN subj_correct sc ON sc.subject_id = st.subject_id

  UNION ALL

  -- Topic-level rows.
  SELECT
    COALESCE(tt.subject_id, tc.subject_id) AS subject_id,
    COALESCE(tt.topic_id, tc.topic_id)     AS topic_id,
    COALESCE(tt.total, 0)                  AS total,
    COALESCE(tc.correct, 0)                AS correct
  FROM topic_total tt
  FULL JOIN topic_correct tc
    ON tc.subject_id = tt.subject_id
   AND tc.topic_id = tt.topic_id;
$$;

CREATE OR REPLACE FUNCTION public.get_student_streak()
RETURNS TABLE (current_streak int, best_streak int)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  WITH days AS (
    -- DISTINCT calendar dates the caller answered on, in UTC. UTC matches the legacy TS
    -- computeStreaks, which derived dates from created_at.toISOString().slice(0,10) — using
    -- the session timezone here would shift dates near midnight and change streak lengths.
    SELECT DISTINCT (sr.created_at AT TIME ZONE 'UTC')::date AS d
    FROM counted_student_responses sr
    WHERE sr.student_id = (select auth.uid())
  ),
  islands AS (
    -- Gaps-and-islands: consecutive dates share (d - row_number) because both increment by 1.
    SELECT d, d - (ROW_NUMBER() OVER (ORDER BY d))::int AS grp
    FROM days
  ),
  runs AS (
    SELECT COUNT(*)::int AS len, MAX(d) AS run_end
    FROM islands
    GROUP BY grp
  )
  -- Scalar subqueries with no FROM always yield exactly one row, so the function returns a
  -- single {0,0} row even when the caller has no responses (the TS wrapper reads data[0]).
  SELECT
    -- currentStreak: length of the run ending today or yesterday (UTC), else 0 — mirrors the
    -- legacy `anchoredToNow` guard. Runs are disjoint, so at most one run qualifies.
    COALESCE((
      SELECT r.len FROM runs r
      WHERE r.run_end >= (now() AT TIME ZONE 'UTC')::date - 1
      ORDER BY r.run_end DESC
      LIMIT 1
    ), 0) AS current_streak,
    COALESCE((SELECT MAX(r.len) FROM runs r), 0) AS best_streak;
$$;

CREATE OR REPLACE FUNCTION public.get_student_last_practiced()
RETURNS TABLE (subject_id uuid, last_practiced_at timestamptz)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  -- All responses (no is_correct filter) matches the legacy applyLastPracticed. The questions
  -- JOIN is org + deleted_at IS NULL via the tenant_isolation RLS policy, reproducing the
  -- legacy questionSubjectMap (built from non-deleted questions) — a response to a deleted
  -- question is excluded from attribution exactly as before. Explicit sr.student_id = (select auth.uid())
  -- keeps it per-caller despite the second permissive SELECT policy (docs/security.md §3 Multiple Permissive SELECT Policies).
  SELECT q.subject_id, MAX(sr.created_at) AS last_practiced_at
  FROM counted_student_responses sr
  JOIN questions q ON q.id = sr.question_id
  WHERE sr.student_id = (select auth.uid())
  GROUP BY q.subject_id;
$$;

CREATE OR REPLACE FUNCTION public.get_daily_subjects(p_days int)
RETURNS TABLE (day date, subject_id uuid)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  PERFORM 1 FROM users u WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found or inactive'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'p_days must be between 1 and 365';
  END IF;
  RETURN QUERY
    SELECT DISTINCT sr.created_at::date, q.subject_id
    FROM counted_student_responses sr
    JOIN questions q ON q.id = sr.question_id
    WHERE sr.student_id = (select auth.uid())
      AND sr.created_at::date >= CURRENT_DATE - (p_days - 1)
      AND sr.created_at::date <= CURRENT_DATE
    ORDER BY 1, 2;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_daily_activity(
  p_student_id UUID,
  p_days INT DEFAULT 30
)
RETURNS TABLE (day DATE, total BIGINT, correct BIGINT, incorrect BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF auth.uid() IS DISTINCT FROM p_student_id THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  -- Active-user gate (#883): a soft-deleted account with a live JWT must not keep reading its
  -- own activity history. Mirrors get_session_reports (mig 122). Alias `users u` is defensive
  -- here — this RETURNS TABLE declares no `id` OUT param, so `id` is not ambiguous today.
  PERFORM 1 FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'p_days must be between 1 and 365';
  END IF;

  RETURN QUERY
  SELECT
    d.day::DATE,
    COALESCE(COUNT(sr.id), 0)                                        AS total,
    COALESCE(COUNT(sr.id) FILTER (WHERE sr.is_correct = TRUE),  0)  AS correct,
    COALESCE(COUNT(sr.id) FILTER (WHERE sr.is_correct = FALSE), 0)  AS incorrect
  FROM generate_series(
    (CURRENT_DATE - (p_days - 1)),
    CURRENT_DATE,
    '1 day'::INTERVAL
  ) AS d(day)
  LEFT JOIN counted_student_responses sr
    ON  sr.student_id   = p_student_id
    AND sr.created_at::DATE = d.day::DATE
  WHERE auth.uid() = p_student_id
  GROUP BY d.day
  ORDER BY d.day;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_daily_activity(UUID, INT) TO authenticated;

COMMENT ON FUNCTION public.get_student_mastery_stats() IS
  'Per-(subject) and per-(subject,topic) mastery counts for the calling student. total=active questions; correct=distinct correct responses to non-deleted questions of any status (can exceed total). topic_id NULL = subject-level row. Reads counted_student_responses (student_responses minus rows of voided sessions, security_invoker view). SECURITY INVOKER; RLS scopes to caller org; explicit sr.student_id = (select auth.uid()) keeps it per-caller (student_responses has 2 permissive SELECT policies, docs/security.md §3). Replaces client-side aggregation that truncated at the 1000-row cap (#540, umbrella #668).';

COMMENT ON FUNCTION public.get_daily_subjects(p_days integer) IS
  'Distinct (day, subject_id) pairs the calling student answered in the last p_days days (1-365). Reads counted_student_responses (student_responses minus rows of voided sessions, security_invoker view). SECURITY INVOKER; explicit sr.student_id = (select auth.uid()) per docs/security.md §3 (student_responses has 2 permissive SELECT policies). Active-user gate raises ''user not found or inactive''. The questions JOIN is org + non-deleted via RLS, so a soft-deleted question drops out.';

COMMENT ON FUNCTION public.get_student_last_practiced() IS
  'Most recent response timestamp per subject for the calling student, over counted responses (voided attempts excluded; any correctness). Reads counted_student_responses (student_responses minus rows of voided sessions, security_invoker view). The questions JOIN is org + non-deleted via RLS (tenant_isolation), reproducing the legacy questionSubjectMap. SECURITY INVOKER; explicit sr.student_id = (select auth.uid()) per docs/security.md §3 (student_responses has 2 permissive SELECT policies). Replaces client-side applyLastPracticed over a .limit(5000) read that truncated at the PostgREST 1000-row cap (#668).';

COMMENT ON FUNCTION public.get_student_streak() IS
  'Current and best daily-practice streak (in days) for the calling student, all-time, computed in Postgres via gaps-and-islands over DISTINCT UTC response dates. current_streak = length of the run ending today or yesterday (UTC), else 0; best_streak = longest consecutive run. Reads counted_student_responses (student_responses minus rows of voided sessions, security_invoker view). SECURITY INVOKER; explicit sr.student_id = (select auth.uid()) per docs/security.md §3 (student_responses has 2 permissive SELECT policies). Replaces client-side computeStreaks over a .limit(10000) read that truncated at the PostgREST 1000-row cap (#668).';
