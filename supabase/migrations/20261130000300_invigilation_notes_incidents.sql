-- Trim set: space, tab, CR, LF, FF, VT (other Unicode whitespace is allowed).
-- Attempt notes + sitting incidents: tables, helpers, add writers, note edit/delete. #1778
-- Tokens: not_authenticated, not_staff, invalid_input, sitting_not_found, sitting_not_open, note_not_found, not_author.
CREATE TABLE public.exam_attempt_notes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  session_id      uuid NOT NULL REFERENCES public.quiz_sessions(id),
  student_id      uuid NOT NULL REFERENCES public.users(id),
  author_id       uuid NOT NULL REFERENCES public.users(id),
  note            text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 1000 AND note = btrim(note, E' \t\r\n\f\v')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  edited_by       uuid REFERENCES public.users(id),
  edited_at       timestamptz,
  deleted_by      uuid REFERENCES public.users(id),
  deleted_at      timestamptz,
  CONSTRAINT exam_attempt_notes_edited_pair CHECK ((edited_at IS NULL) = (edited_by IS NULL)),
  CONSTRAINT exam_attempt_notes_deleted_pair CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX idx_exam_attempt_notes_session ON public.exam_attempt_notes (session_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_attempt_notes_student ON public.exam_attempt_notes (student_id);

CREATE TABLE public.exam_sitting_incidents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  sitting_id      uuid NOT NULL,
  category        text NOT NULL CHECK (category IN ('disturbance','technical','suspected_misconduct','other')),
  incident_text   text NOT NULL CHECK (char_length(incident_text) BETWEEN 1 AND 1000 AND incident_text = btrim(incident_text, E' \t\r\n\f\v')),
  author_id       uuid NOT NULL REFERENCES public.users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  edited_by       uuid REFERENCES public.users(id),
  edited_at       timestamptz,
  deleted_by      uuid REFERENCES public.users(id),
  deleted_at      timestamptz,
  FOREIGN KEY (sitting_id, organization_id) REFERENCES public.exam_sittings (id, organization_id),
  CONSTRAINT exam_sitting_incidents_edited_pair CHECK ((edited_at IS NULL) = (edited_by IS NULL)),
  CONSTRAINT exam_sitting_incidents_deleted_pair CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX idx_exam_sitting_incidents_sitting ON public.exam_sitting_incidents (sitting_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_exam_sitting_incidents_author ON public.exam_sitting_incidents (author_id);

ALTER TABLE public.exam_attempt_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_attempt_notes FORCE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sitting_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sitting_incidents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_attempt_notes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.exam_sitting_incidents FROM PUBLIC, anon, authenticated;

-- Session of an invigilated internal exam -> (sitting, student). One token for every miss.
CREATE FUNCTION private.invigilated_attempt(p_org uuid, p_uid uuid, p_role text, p_session_id uuid)
RETURNS TABLE(sitting_id uuid, student_id uuid)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sid uuid;
  v_stu uuid;
BEGIN
  SELECT e.sitting_id, qs.student_id INTO v_sid, v_stu
    FROM public.quiz_sessions qs
    JOIN public.internal_exam_codes c ON c.consumed_session_id = qs.id AND c.deleted_at IS NULL
    JOIN public.exam_sitting_entries e ON e.id = c.sitting_entry_id AND e.deleted_at IS NULL
   WHERE qs.id = p_session_id AND qs.deleted_at IS NULL AND qs.mode = 'internal_exam'
     AND qs.organization_id = p_org AND c.organization_id = p_org AND e.organization_id = p_org
   ORDER BY c.issued_at, c.id
   LIMIT 1;
  IF v_sid IS NULL THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  PERFORM private.sitting_invigilator_check(p_org, v_sid, p_uid, p_role);
  RETURN QUERY SELECT v_sid, v_stu;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.invigilated_attempt(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;

-- Lock the sitting FOR SHARE (serialises against start/close/cancel FOR UPDATE); open or closed only.
CREATE FUNCTION private.lock_open_sitting(p_org uuid, p_sitting_id uuid, p_uid uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_inv uuid;
BEGIN
  SELECT s.status, s.invigilator_id INTO v_status, v_inv
    FROM public.exam_sittings s
   WHERE s.id = p_sitting_id AND s.organization_id = p_org AND s.deleted_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF p_role <> 'admin' AND v_inv IS DISTINCT FROM p_uid THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_status NOT IN ('open', 'closed') THEN RAISE EXCEPTION 'sitting_not_open'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.lock_open_sitting(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.add_attempt_note(p_session_id uuid, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
  v_id uuid;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_session_id IS NULL OR char_length(v_text) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid_input'; END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, p_session_id);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.staff_id, v_g.staff_role);
  INSERT INTO public.exam_attempt_notes (organization_id, session_id, student_id, author_id, note)
  VALUES (v_g.org_id, p_session_id, v_a.student_id, v_g.staff_id, v_text)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_attempt.note_added', 'quiz_session', p_session_id,
    jsonb_build_object('note_id', v_id, 'sitting_id', v_a.sitting_id, 'student_id', v_a.student_id));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_attempt_note(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_attempt_note(uuid, text) TO authenticated;

CREATE FUNCTION public.add_sitting_incident(p_sitting_id uuid, p_category text, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
  v_id uuid;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_sitting_id IS NULL OR p_category IS NULL
     OR p_category NOT IN ('disturbance', 'technical', 'suspected_misconduct', 'other')
     OR char_length(v_text) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;
  PERFORM private.sitting_invigilator_check(v_g.org_id, p_sitting_id, v_g.staff_id, v_g.staff_role);
  PERFORM private.lock_open_sitting(v_g.org_id, p_sitting_id, v_g.staff_id, v_g.staff_role);
  INSERT INTO public.exam_sitting_incidents (organization_id, sitting_id, category, incident_text, author_id)
  VALUES (v_g.org_id, p_sitting_id, p_category, v_text, v_g.staff_id)
  RETURNING id INTO v_id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_sitting.incident_added', 'exam_sitting', p_sitting_id,
    jsonb_build_object('incident_id', v_id, 'category', p_category));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_sitting_incident(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_sitting_incident(uuid, text, text) TO authenticated;

CREATE FUNCTION public.edit_attempt_note(p_note_id uuid, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_n public.exam_attempt_notes;
  v_sess uuid;
  v_text text := btrim(COALESCE(p_text, ''), E' \t\r\n\f\v');
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_note_id IS NULL OR char_length(v_text) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'invalid_input'; END IF;
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> note_not_found after author check
  SELECT n.session_id INTO v_sess FROM public.exam_attempt_notes n
   WHERE n.id = p_note_id AND n.organization_id = v_g.org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, v_sess);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.staff_id, v_g.staff_role);
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> note_not_found after author check
  SELECT * INTO v_n FROM public.exam_attempt_notes n
   WHERE n.id = p_note_id AND n.organization_id = v_g.org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_g.staff_role <> 'admin' AND v_n.author_id <> v_g.staff_id THEN RAISE EXCEPTION 'not_author'; END IF;
  IF v_n.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'note_not_found'; END IF;
  IF v_text = v_n.note THEN RETURN; END IF;
  UPDATE public.exam_attempt_notes n
     SET note = v_text, edited_at = now(), edited_by = v_g.staff_id
   WHERE n.id = v_n.id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_attempt.note_edited', 'quiz_session', v_n.session_id,
    jsonb_build_object('note_id', v_n.id, 'sitting_id', v_a.sitting_id, 'student_id', v_n.student_id));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.edit_attempt_note(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_attempt_note(uuid, text) TO authenticated;

CREATE FUNCTION public.delete_attempt_note(p_note_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g record;
  v_a record;
  v_n public.exam_attempt_notes;
  v_sess uuid;
BEGIN
  SELECT * INTO v_g FROM private.sitting_staff_guard();
  IF p_note_id IS NULL THEN RAISE EXCEPTION 'invalid_input'; END IF;
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> note_not_found after author check
  SELECT n.session_id INTO v_sess FROM public.exam_attempt_notes n
   WHERE n.id = p_note_id AND n.organization_id = v_g.org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  SELECT * INTO v_a FROM private.invigilated_attempt(v_g.org_id, v_g.staff_id, v_g.staff_role, v_sess);
  PERFORM private.lock_open_sitting(v_g.org_id, v_a.sitting_id, v_g.staff_id, v_g.staff_role);
  -- security.md §15 exception (h): writer reads its own target row; soft-deleted -> note_not_found after author check
  SELECT * INTO v_n FROM public.exam_attempt_notes n
   WHERE n.id = p_note_id AND n.organization_id = v_g.org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'sitting_not_found'; END IF;
  IF v_g.staff_role <> 'admin' AND v_n.author_id <> v_g.staff_id THEN RAISE EXCEPTION 'not_author'; END IF;
  IF v_n.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'note_not_found'; END IF;
  UPDATE public.exam_attempt_notes n
     SET deleted_at = now(), deleted_by = v_g.staff_id
   WHERE n.id = v_n.id;
  INSERT INTO public.audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (v_g.org_id, v_g.staff_id, v_g.staff_role, 'exam_attempt.note_deleted', 'quiz_session', v_n.session_id,
    jsonb_build_object('note_id', v_n.id, 'sitting_id', v_a.sitting_id, 'student_id', v_n.student_id));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_attempt_note(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_attempt_note(uuid) TO authenticated;
