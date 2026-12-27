-- Each list that a client sends has a maximum here too, because a client can call these functions
-- without the app.
CREATE OR REPLACE FUNCTION public.set_user_enrolments(p_user_id uuid, p_course_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller_id   uuid := auth.uid();
  v_caller_org  uuid;
  v_caller_role text;
  v_user_id     uuid;
  v_wanted      uuid[];
  v_added       uuid[];
  v_removed     uuid[];
  v_target_role text;
  v_subjects    uuid[];
  v_match       uuid[];
  v_ended       uuid[] := '{}';
  v_saved       uuid[] := '{}';
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  -- The maximum counts all ids, also equal ones.
  IF cardinality(p_course_ids) > 20 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  SELECT u.organization_id, u.role INTO v_caller_org, v_caller_role
  FROM public.users u
  WHERE u.id = v_caller_id AND u.deleted_at IS NULL;
  IF v_caller_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  -- Row lock serializes concurrent calls for one user.
  SELECT u.id, u.role INTO v_user_id, v_target_role
  FROM public.users u
  WHERE u.id = p_user_id
    AND u.organization_id = v_caller_org
    AND u.deleted_at IS NULL
  FOR NO KEY UPDATE;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;

  IF p_course_ids IS NULL THEN
    SELECT COALESCE(array_agg(e.course_id), '{}') INTO v_wanted
    FROM public.course_enrolments e
    WHERE e.user_id = p_user_id AND e.deleted_at IS NULL;
  ELSE
    SELECT COALESCE(array_agg(DISTINCT x), '{}') INTO v_wanted FROM unnest(p_course_ids) AS x;
  END IF;

  IF EXISTS (
    SELECT 1 FROM unnest(v_wanted) AS w(id)
    WHERE w.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.courses c WHERE c.id = w.id)
  ) THEN
    RAISE EXCEPTION 'course_not_found';
  END IF;

  WITH removed AS (
    UPDATE public.course_enrolments e
    SET deleted_at = now(), deleted_by = v_caller_id
    WHERE e.user_id = p_user_id
      AND e.deleted_at IS NULL
      AND NOT (e.course_id = ANY (v_wanted))
    RETURNING e.course_id
  )
  SELECT COALESCE(array_agg(course_id), '{}') INTO v_removed FROM removed;

  -- Staff see every subject, so the sweep applies to students only.
  IF v_target_role NOT IN ('admin', 'instructor') THEN
    SELECT COALESCE(array_agg(s.id), '{}') INTO v_subjects
    FROM public.easa_subjects s
    WHERE s.course_id <> ALL (v_wanted);

    -- Deleted subjects and questions count too: subject_id and config of a session are write-once
    -- (trg_quiz_sessions_immutable_columns), docs/security.md §15.
    SELECT COALESCE(array_agg(qs.id), '{}') INTO v_match
    FROM public.quiz_sessions qs
    WHERE qs.student_id = p_user_id
      AND qs.organization_id = v_caller_org
      AND ((qs.ended_at IS NULL AND qs.deleted_at IS NULL) OR qs.saved_at IS NOT NULL)
      AND (
        qs.subject_id = ANY (v_subjects)
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(qs.config->'question_ids') = 'array'
                 THEN qs.config->'question_ids' ELSE '[]'::jsonb END
          ) AS qid(id)
          JOIN public.questions q ON q.id = qid.id::uuid
          WHERE q.organization_id = v_caller_org AND q.subject_id = ANY (v_subjects)
        )
      );

    WITH ended AS (
      UPDATE public.quiz_sessions qs
      SET deleted_at = now(), active_device_id = NULL
      WHERE qs.id = ANY (v_match)
        AND qs.ended_at IS NULL
        AND qs.deleted_at IS NULL
      RETURNING qs.id
    )
    SELECT COALESCE(array_agg(id), '{}') INTO v_ended FROM ended;

    WITH cleared AS (
      UPDATE public.quiz_sessions qs
      SET saved_at = NULL
      WHERE qs.id = ANY (v_match)
        AND qs.deleted_at IS NOT NULL
        AND qs.saved_at IS NOT NULL
        AND qs.id <> ALL (v_ended)
      RETURNING qs.id
    )
    SELECT COALESCE(array_agg(id), '{}') INTO v_saved FROM cleared;
  END IF;

  WITH added AS (
    INSERT INTO public.course_enrolments (organization_id, user_id, course_id, enrolled_by)
    SELECT v_caller_org, p_user_id, w.id, v_caller_id
    FROM unnest(v_wanted) AS w(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.course_enrolments e
      WHERE e.user_id = p_user_id AND e.course_id = w.id AND e.deleted_at IS NULL
    )
    RETURNING course_id
  )
  SELECT COALESCE(array_agg(course_id), '{}') INTO v_added FROM added;

  IF cardinality(v_added) > 0 OR cardinality(v_removed) > 0
     OR cardinality(v_ended) > 0 OR cardinality(v_saved) > 0 THEN
    INSERT INTO public.audit_events
      (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
    VALUES (
      v_caller_org, v_caller_id, v_caller_role, 'user.enrolments_changed', 'user', p_user_id,
      jsonb_build_object(
        'added', to_jsonb(v_added), 'removed', to_jsonb(v_removed),
        'sessions_ended', to_jsonb(v_ended), 'saved_cleared', to_jsonb(v_saved)
      )
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_exam_config(p_subject_id uuid, p_enabled boolean, p_total_questions integer, p_time_limit_seconds integer, p_pass_mark integer, p_distributions jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id   uuid := auth.uid();
  v_org_id    uuid;
  v_role      text;
  v_config_id uuid;
  v_dist      jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM users
  WHERE id = v_user_id AND deleted_at IS NULL;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  IF v_role != 'admin' THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  -- The maximum counts all rows of the list, also equal ones.
  IF (CASE WHEN jsonb_typeof(p_distributions) = 'array'
        THEN jsonb_array_length(p_distributions) > 200 ELSE false END) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  SELECT id INTO v_config_id
  FROM exam_configs
  WHERE organization_id = v_org_id
    AND subject_id = p_subject_id
    AND deleted_at IS NULL;

  IF v_config_id IS NOT NULL THEN
    UPDATE exam_configs SET
      enabled            = p_enabled,
      total_questions    = p_total_questions,
      time_limit_seconds = p_time_limit_seconds,
      pass_mark          = p_pass_mark,
      updated_at         = now()
    WHERE id = v_config_id;
  ELSE
    INSERT INTO exam_configs (
      organization_id, subject_id, enabled,
      total_questions, time_limit_seconds, pass_mark
    ) VALUES (
      v_org_id, p_subject_id, p_enabled,
      p_total_questions, p_time_limit_seconds, p_pass_mark
    ) RETURNING id INTO v_config_id;
  END IF;

  DELETE FROM exam_config_distributions
  WHERE exam_config_id = v_config_id;

  FOR v_dist IN SELECT * FROM jsonb_array_elements(p_distributions)
  LOOP
    INSERT INTO exam_config_distributions (
      exam_config_id, topic_id, subtopic_id, question_count
    ) VALUES (
      v_config_id,
      (v_dist->>'topic_id')::uuid,
      NULLIF(v_dist->>'subtopic_id', '')::uuid,
      (v_dist->>'question_count')::int
    );
  END LOOP;

  RETURN v_config_id;
END;
$function$;
