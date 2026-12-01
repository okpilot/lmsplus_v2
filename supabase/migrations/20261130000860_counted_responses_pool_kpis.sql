-- #1778 3.16f-2: question pool, discovery counts and admin KPIs read counted_student_responses
-- (voided sessions excluded) instead of student_responses.
-- Bodies copied from their latest definitions (20261017000400, 20261023000100, 20260406000001);
-- only student_responses -> counted_student_responses changes. CREATE OR REPLACE keeps grants and COMMENTs.
-- get_admin_dashboard_kpis is SECURITY DEFINER: its source file sets search_path = public; pg_temp is added here (live value since 20261026000100).

CREATE OR REPLACE FUNCTION public._filtered_question_pool(
  p_subject_id    uuid,
  p_topic_ids     uuid[],
  p_subtopic_ids  uuid[],
  p_filters       text[],
  p_calc_mode     text DEFAULT 'all',
  p_has_image     text DEFAULT 'all',
  p_question_type text DEFAULT NULL
)
RETURNS TABLE (id uuid, topic_id uuid, subtopic_id uuid)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  SELECT q.id, q.topic_id, q.subtopic_id
  FROM questions q
  WHERE q.subject_id = p_subject_id
    AND q.status = 'active'
    AND q.deleted_at IS NULL
    -- Topic/subtopic scope:
    --   both arrays NULL          → unconstrained (whole subject pool)
    --   non-NULL array            → match its members via = ANY
    --   empty non-NULL array      → matches nothing for that dimension
    --   semantics across the two  → OR (a question matching either dimension is in scope;
    --                                   keeps leaf-topic questions with NULL subtopic_id)
    AND (
      (p_topic_ids IS NULL AND p_subtopic_ids IS NULL)
      OR (p_topic_ids IS NOT NULL AND q.topic_id = ANY (p_topic_ids))
      OR (p_subtopic_ids IS NOT NULL AND q.subtopic_id = ANY (p_subtopic_ids))
    )
    -- Calc-mode (#837): subtractive AND-restriction, independent of (and applied on top
    -- of) the per-user OR filters below. 'all' / NULL / any unknown value → unrestricted
    -- (fail-open: this is a content filter, not a security boundary, and the Server Action
    -- Zod enum already constrains the app path to {all,only,exclude}). has_calculations is
    -- NOT NULL DEFAULT false, so no NULL handling is needed.
    AND CASE p_calc_mode
          WHEN 'only'    THEN q.has_calculations = true
          WHEN 'exclude' THEN q.has_calculations = false
          ELSE true
        END
    -- has-image (#864): subtractive AND-restriction on question_image_url presence,
    -- same fail-open semantics as calc-mode. question_image_url is a nullable TEXT
    -- column (NULL = no image), so 'only' = IS NOT NULL, 'exclude' = IS NULL.
    AND CASE p_has_image
          WHEN 'only'    THEN q.question_image_url IS NOT NULL
          WHEN 'exclude' THEN q.question_image_url IS NULL
          ELSE true
        END
    -- Study Mode (feat/study-mode-mc): optional single-question_type restriction.
    -- NULL = no restriction (every existing caller). Study Mode passes
    -- 'multiple_choice' so the MC-only practice set has an honest count and pool.
    AND (p_question_type IS NULL OR q.question_type = p_question_type)
    -- Per-user filters, UNION semantics. NULL or empty p_filters = whole scoped pool.
    -- student_responses has TWO permissive SELECT policies (students_read_responses +
    -- instructors_read_students), so the explicit student_id = (select auth.uid()) scope is
    -- LOAD-BEARING per security.md §3. fsrs_cards / active_flagged_questions have a
    -- single applicable policy each — the explicit scope there is defense-in-depth.
    AND (
      p_filters IS NULL
      OR cardinality(p_filters) = 0
      OR ('unseen' = ANY (p_filters) AND NOT EXISTS (
            SELECT 1 FROM counted_student_responses sr
            WHERE sr.student_id = (select auth.uid())
              AND sr.question_id = q.id))
      OR ('incorrect' = ANY (p_filters) AND EXISTS (
            SELECT 1 FROM fsrs_cards fc
            WHERE fc.student_id = (select auth.uid())
              AND fc.last_was_correct = false
              AND fc.question_id = q.id))
      OR ('flagged' = ANY (p_filters) AND EXISTS (
            SELECT 1 FROM active_flagged_questions af
            WHERE af.student_id = (select auth.uid())
              AND af.question_id = q.id))
    )
$$;

CREATE OR REPLACE FUNCTION public.get_discovery_counts()
RETURNS TABLE (
  subject_id uuid,
  topic_id uuid,
  subtopic_id uuid,
  n_all bigint,
  n_unseen bigint,
  n_incorrect bigint,
  n_flagged bigint,
  n_incorrect_or_flagged bigint
)
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
AS $$
  WITH pool AS (
    SELECT
      q.subject_id,
      q.topic_id,
      q.subtopic_id,
      NOT EXISTS (
        SELECT 1 FROM counted_student_responses sr
        WHERE sr.student_id = (select auth.uid())
          AND sr.question_id = q.id
      ) AS is_unseen,
      EXISTS (
        SELECT 1 FROM fsrs_cards fc
        WHERE fc.student_id = (select auth.uid())
          AND fc.last_was_correct = false
          AND fc.question_id = q.id
      ) AS is_incorrect,
      EXISTS (
        SELECT 1 FROM active_flagged_questions af
        WHERE af.student_id = (select auth.uid())
          AND af.question_id = q.id
      ) AS is_flagged
    FROM questions q
    WHERE q.status = 'active'
      AND q.deleted_at IS NULL
      AND q.question_type = 'multiple_choice'
  )
  SELECT
    p.subject_id,
    p.topic_id,
    p.subtopic_id,
    COUNT(*)::bigint AS n_all,
    (COUNT(*) FILTER (WHERE p.is_unseen))::bigint AS n_unseen,
    (COUNT(*) FILTER (WHERE p.is_incorrect))::bigint AS n_incorrect,
    (COUNT(*) FILTER (WHERE p.is_flagged))::bigint AS n_flagged,
    (COUNT(*) FILTER (WHERE p.is_incorrect OR p.is_flagged))::bigint AS n_incorrect_or_flagged
  FROM pool p
  GROUP BY p.subject_id, p.topic_id, p.subtopic_id
$$;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_kpis(
  p_range_days INT DEFAULT 30
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
  v_range_start TIMESTAMPTZ;
  v_total_students BIGINT;
  v_active_students BIGINT;
  v_sessions_count BIGINT;
  v_avg_mastery NUMERIC;
  v_weakest JSON;
  v_exam_ready BIGINT;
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

  -- Clamp range (0 = all-time)
  IF p_range_days IS NULL OR p_range_days < 0 THEN
    p_range_days := 30;
  ELSIF p_range_days > 1095 THEN
    p_range_days := 1095;
  END IF;

  IF p_range_days = 0 THEN
    v_range_start := '-infinity'::timestamptz;
  ELSE
    v_range_start := now() - (p_range_days || ' days')::interval;
  END IF;

  -- 1. Total + active students (active = last_active_at within range)
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE last_active_at >= v_range_start)
  INTO v_total_students, v_active_students
  FROM users
  WHERE organization_id = v_org_id AND role = 'student' AND deleted_at IS NULL;

  -- 2. Sessions this period (completed sessions in range)
  SELECT COUNT(*) INTO v_sessions_count
  FROM quiz_sessions
  WHERE organization_id = v_org_id
    AND ended_at IS NOT NULL
    AND deleted_at IS NULL
    AND ended_at >= v_range_start;

  -- 3-5. Mastery-based KPIs (always all-time)
  -- Build per-student-per-subject mastery, then derive avg mastery, weakest subject, and exam readiness
  WITH question_counts AS (
    SELECT subject_id, COUNT(DISTINCT id) AS total
    FROM questions
    WHERE organization_id = v_org_id AND status = 'active' AND deleted_at IS NULL
    GROUP BY subject_id
  ),
  correct_counts AS (
    SELECT sr.student_id, q.subject_id, COUNT(DISTINCT sr.question_id) AS correct
    FROM counted_student_responses sr
    JOIN questions q ON q.id = sr.question_id
    WHERE q.organization_id = v_org_id AND q.status = 'active' AND q.deleted_at IS NULL
      AND sr.is_correct = true
    GROUP BY sr.student_id, q.subject_id
  ),
  student_subject_mastery AS (
    SELECT
      u.id AS student_id,
      qc.subject_id,
      qc.total,
      COALESCE(cc.correct, 0) AS correct,
      CASE WHEN qc.total > 0
        THEN ROUND(COALESCE(cc.correct, 0)::numeric / qc.total * 100)
        ELSE 0
      END AS mastery
    FROM users u
    CROSS JOIN question_counts qc
    LEFT JOIN correct_counts cc ON cc.student_id = u.id AND cc.subject_id = qc.subject_id
    WHERE u.organization_id = v_org_id AND u.role = 'student' AND u.deleted_at IS NULL
  ),
  -- Overall mastery per student (across all subjects)
  student_overall AS (
    SELECT
      student_id,
      ROUND(SUM(correct)::numeric / NULLIF(SUM(total), 0) * 100) AS mastery
    FROM student_subject_mastery
    GROUP BY student_id
  ),
  -- Average mastery per subject (for weakest subject ranking)
  -- Uses AVG of per-student percentages (not weighted) — deliberate for relative ranking
  subject_avg AS (
    SELECT subject_id, ROUND(AVG(mastery)) AS avg_mastery
    FROM student_subject_mastery
    GROUP BY subject_id
  )
  SELECT
    COALESCE((SELECT ROUND(AVG(mastery)) FROM student_overall), 0),
    (SELECT json_build_object('name', es.name, 'short', es.short, 'avgMastery', sa.avg_mastery)
     FROM subject_avg sa
     JOIN easa_subjects es ON es.id = sa.subject_id
     WHERE sa.avg_mastery IS NOT NULL
     ORDER BY sa.avg_mastery ASC
     LIMIT 1),
    COALESCE((SELECT COUNT(*) FROM (
      SELECT student_id
      FROM student_subject_mastery
      GROUP BY student_id
      HAVING BOOL_AND(mastery >= 90)
    ) exam_students), 0)
  INTO v_avg_mastery, v_weakest, v_exam_ready;

  RETURN json_build_object(
    'activeStudents', v_active_students,
    'totalStudents', v_total_students,
    'avgMastery', v_avg_mastery,
    'sessionsThisPeriod', v_sessions_count,
    'weakestSubject', v_weakest,
    'examReadyStudents', v_exam_ready
  );
END;
$$;
