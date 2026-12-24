-- Question content during exams (R-ASSESS-01, R-ASSESS-05).
-- 1. The explanation columns of questions are closed to authenticated.
-- 2. get_vfr_rt_exam_questions raises during a running supervised exam.
-- 3. get_quiz_questions returns only the questions of the running supervised attempt.
-- CREATE OR REPLACE keeps the grants.

REVOKE SELECT (explanation_text, explanation_image_url) ON public.questions FROM authenticated;

CREATE OR REPLACE FUNCTION public.get_vfr_rt_exam_questions(p_session_id uuid)
RETURNS TABLE (
  id                    uuid,
  question_type         text,
  question_text         text,
  question_image_url    text,
  subject_code          text,
  topic_code            text,
  difficulty            text,
  question_number       text,
  options               jsonb,
  dialog_template       text,
  blanks_safe           jsonb,
  ordering_items_shuffled jsonb,
  diagram_config_public jsonb,
  subtopic_code         text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_caller_org_id uuid;
  v_config jsonb;
BEGIN
  -- Auth (security.md rule 7).
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  -- Resolve the caller's org in one deleted_at-filtered read (security.md
  -- rules 7, 9). This single read is both the active-user gate AND the
  -- tenant-scope source for the questions read below — mirrors mig 099.
  SELECT u.organization_id INTO v_caller_org_id
  FROM public.users u
  WHERE u.id = v_caller AND u.deleted_at IS NULL;
  IF v_caller_org_id IS NULL THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  -- Session fetch scopes student_id = auth.uid() EXPLICITLY — quiz_sessions
  -- has multiple permissive SELECT policies, so RLS alone over-scopes
  -- (docs/security.md "Multiple Permissive RLS SELECT Policies", §3). Unlike
  -- get_vfr_rt_exam_results (mig 103) there is NO ended_at condition: this
  -- function serves in-flight AND completed sessions.
  SELECT qs.config
  INTO v_config
  FROM quiz_sessions qs
  WHERE qs.id = p_session_id
    AND qs.student_id = v_caller
    AND qs.mode = 'vfr_rt_exam'
    AND qs.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session not found or not owned';
  END IF;
  -- Closed while the caller has a running supervised exam (R-ASSESS-05).
  IF private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;
  -- Config-shape guard before jsonb_array_elements_text (family pattern:
  -- batch_submit_quiz mig 095c, submit_vfr_rt_exam_answers mig 100).
  IF v_config IS NULL OR v_config->'question_ids' IS NULL
     OR jsonb_typeof(v_config->'question_ids') <> 'array' THEN
    RAISE EXCEPTION 'session_config_malformed';
  END IF;

  -- Question IDs are derived HERE from the session's frozen
  -- quiz_sessions.config.question_ids — an immutable, write-once column
  -- (written at session start, locked by trg_quiz_sessions_immutable_columns,
  -- mig 079). Per docs/security.md §15 (same exception as batch_submit_quiz,
  -- mig 095c) the deleted_at / status filters are omitted on the questions
  -- read so an in-flight exam keeps rendering questions soft-deleted or
  -- retired after sampling. Cross-reference: docs/database.md §3 "Scoring
  -- Soft-Deleted Questions". Every row is fully answer-key-stripped (see
  -- header), so no key material is exposed either way.
  -- The caller-org filter scopes the read to the caller's tenant (issue #831):
  -- a cross-org session's question rows return zero rows.
  -- ORDER BY cfg.ord returns rows in the session's frozen question order.
  RETURN QUERY
  WITH cfg AS (
    SELECT (e.qid)::uuid AS question_id, e.ord
    FROM jsonb_array_elements_text(v_config->'question_ids')
      WITH ORDINALITY AS e(qid, ord)
  )
  SELECT
    q.id,
    q.question_type,
    q.question_text,
    q.question_image_url,
    s.code AS subject_code,
    t.code AS topic_code,
    q.difficulty,
    q.question_number,
    -- MC only: strip to {id, text}, shuffle (get_quiz_questions pattern).
    CASE WHEN q.question_type = 'multiple_choice' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', opt->>'id', 'text', opt->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.options) AS opt)
    ELSE NULL END AS options,
    -- dialog_fill only: {{n|canonical; syn...}} tokens -> plain {{n}} markers.
    -- Hardened value class (?:[^}]|\}(?!\})) anchors on '}}' so a stray '}' in
    -- a value cannot terminate the strip early and leak a partial key (#951).
    CASE WHEN q.question_type = 'dialog_fill' THEN
      regexp_replace(q.dialog_template, '\{\{(\d+)\|(?:[^}]|\}(?!\}))*\}\}', '{{\1}}', 'g')
    ELSE NULL END AS dialog_template,
    -- dialog_fill only: blank positions, canonicals/synonyms stripped.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('index', (b->>'index')::int)
         ORDER BY (b->>'index')::int
       )
       FROM jsonb_array_elements(q.blanks_config) AS b)
    ELSE NULL END AS blanks_safe,
    -- ordering only: {id, text} items SHUFFLED (canonical order is the stored
    -- array order). No answer key projected.
    CASE WHEN q.question_type = 'ordering' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', e->>'id', 'text', e->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.ordering_items) AS e)
    ELSE NULL END AS ordering_items_shuffled,
    -- diagram_label only: {image_ref, zones, labels(shuffled)}; `answer` is
    -- omitted (answer key). Zones re-projected to exactly {id,x,y,w,h}.
    CASE WHEN q.question_type = 'diagram_label' THEN
      jsonb_build_object(
        'image_ref', q.diagram_config->'image_ref',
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
    ELSE NULL END AS diagram_config_public,
    st.code AS subtopic_code
  FROM cfg
  JOIN public.questions q ON q.id = cfg.question_id
  JOIN public.easa_subjects s ON s.id = q.subject_id
  JOIN public.easa_topics   t ON t.id = q.topic_id
  LEFT JOIN public.easa_subtopics st ON st.id = q.subtopic_id
  WHERE q.organization_id = v_caller_org_id
  ORDER BY cfg.ord;
END;
$$;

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

  -- Active-user + tenant-scope gate (security.md rules 11/12 / #883, #831):
  -- resolve the caller's org in one deleted_at-filtered read — rejects a
  -- soft-deleted caller AND scopes the questions read below. SECURITY DEFINER
  -- bypasses RLS, so the org filter prevents foreign-org reads. Alias `users u`
  -- + qualify columns: the RETURNS TABLE has an `id` OUT param, so an unqualified
  -- `id` is ambiguous (42702 at execution; caught by the Phase 2.4 test).
  SELECT u.organization_id INTO v_org_id
  FROM users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user_not_found_or_inactive';
  END IF;

  -- #1397: while any exam is live the explanations are withheld.
  v_live_mode := private.live_exam_mode();
  v_live_exam := v_live_mode IS NOT NULL;

  RETURN QUERY
  SELECT
    q.id,
    q.question_text,
    q.question_image_url,
    -- MC only: strip to {id, text}, shuffle.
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
    -- dialog_fill only: {{n|canonical; syn...}} tokens -> plain {{n}} markers.
    -- Hardened value class (?:[^}]|\}(?!\})) anchors on '}}' (#951).
    CASE WHEN q.question_type = 'dialog_fill' THEN
      regexp_replace(q.dialog_template, '\{\{(\d+)\|(?:[^}]|\}(?!\}))*\}\}', '{{\1}}', 'g')
    ELSE NULL END AS dialog_template,
    -- dialog_fill only: blank positions, canonicals/synonyms stripped.
    CASE WHEN q.question_type = 'dialog_fill' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('index', (b->>'index')::int)
         ORDER BY (b->>'index')::int
       )
       FROM jsonb_array_elements(q.blanks_config) AS b)
    ELSE NULL END AS blanks_safe,
    -- ordering only: {id, text} items SHUFFLED (canonical order is the stored
    -- array order — shuffling hides it). No answer key projected.
    CASE WHEN q.question_type = 'ordering' THEN
      (SELECT jsonb_agg(
         jsonb_build_object('id', e->>'id', 'text', e->>'text')
         ORDER BY random()
       )
       FROM jsonb_array_elements(q.ordering_items) AS e)
    ELSE NULL END AS ordering_items_shuffled,
    -- diagram_label only: {image_ref, zones, labels(shuffled)}. `answer` is
    -- OMITTED entirely — it is the answer key. Labels are shuffled so array
    -- position cannot correlate back to a zone.
    CASE WHEN q.question_type = 'diagram_label' THEN
      jsonb_build_object(
        'image_ref', q.diagram_config->'image_ref',
        -- Re-project zones to EXACTLY {id,x,y,w,h} (original order preserved) so
        -- any extra author-supplied key on a stored zone cannot ride along into
        -- the student-visible payload — mirrors the labels re-projection below.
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
