-- #2319: full name and date of birth identify a student in training and exam records.
-- Expand only (R-MIG-02): new columns, one new table, new triggers and functions.

-- NULL is permitted: existing students have no date until they type it, and staff need none.
-- A student who becomes staff keeps the date.
ALTER TABLE public.users
  ADD COLUMN date_of_birth              date        NULL,
  ADD COLUMN date_of_birth_confirmed_at timestamptz NULL;
ALTER TABLE public.users
  ADD CONSTRAINT users_date_of_birth_min CHECK (date_of_birth >= DATE '1900-01-01') NOT VALID;
ALTER TABLE public.users VALIDATE CONSTRAINT users_date_of_birth_min;

COMMENT ON COLUMN public.users.date_of_birth IS
  'Identifies a student in training and exam records. NULL: not known yet, or never a student. A student who becomes staff keeps it.';
COMMENT ON COLUMN public.users.date_of_birth_confirmed_at IS
  'When the person last typed the own date of birth. Written only by trg_users_confirm_date_of_birth.';

GRANT UPDATE (date_of_birth) ON public.users TO authenticated;

-- Change history. The trigger trg_users_record_identity_change is the only writer and takes
-- organization_id from the users row, so both columns name the same organisation (R-ORG-07).
CREATE TABLE public.user_identity_changes (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  organization_id uuid        NOT NULL REFERENCES public.organizations(id),
  user_id         uuid        NOT NULL REFERENCES public.users(id),
  changed_by      uuid        NOT NULL REFERENCES public.users(id),
  field           text        NOT NULL CHECK (field IN ('full_name', 'date_of_birth')),
  old_value       text        NULL,
  new_value       text        NOT NULL,
  deleted_at      timestamptz NULL,
  deleted_by      uuid        NULL REFERENCES public.users(id)
);

CREATE INDEX idx_user_identity_changes_user_created
  ON public.user_identity_changes (user_id, created_at DESC, id DESC);
CREATE INDEX idx_user_identity_changes_organization_id
  ON public.user_identity_changes (organization_id);
CREATE INDEX idx_user_identity_changes_changed_by ON public.user_identity_changes (changed_by);
CREATE INDEX idx_user_identity_changes_deleted_by ON public.user_identity_changes (deleted_by);

ALTER TABLE public.user_identity_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_identity_changes FORCE ROW LEVEL SECURITY;

CREATE POLICY user_read_own_identity_changes ON public.user_identity_changes
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND deleted_at IS NULL);

CREATE POLICY admin_read_org_identity_changes ON public.user_identity_changes
  FOR SELECT TO authenticated
  USING (
    (SELECT is_admin())
    AND organization_id IN (
      SELECT u.organization_id FROM public.users u
      WHERE u.id = (SELECT auth.uid()) AND u.deleted_at IS NULL
    )
    AND deleted_at IS NULL
  );

CREATE POLICY user_identity_changes_select_active_caller ON public.user_identity_changes
  AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));

REVOKE ALL ON public.user_identity_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_identity_changes TO authenticated;

-- Checks a change by a signed-in person. Each check looks only at a value that changes.
-- The lower limit of the date is the CHECK users_date_of_birth_min.
CREATE FUNCTION private.guard_user_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid    := auth.uid();
  v_name_changes boolean := NEW.full_name IS DISTINCT FROM OLD.full_name;
  v_date_changes boolean := NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth;
BEGIN
  -- Without a signed-in person the writer is the service role or a migration.
  IF v_uid IS NULL OR NOT (v_name_changes OR v_date_changes) THEN
    RETURN NEW;
  END IF;

  IF NEW.id = v_uid AND private.live_exam_mode() = 'internal_exam' THEN
    RAISE EXCEPTION 'live_exam_in_progress';
  END IF;

  IF v_name_changes AND (
    NEW.full_name IS NULL OR NEW.full_name !~ '\S' OR char_length(NEW.full_name) > 200
  ) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  IF v_date_changes AND (
    NEW.date_of_birth IS NULL
    OR NEW.date_of_birth > (now() AT TIME ZONE 'UTC')::date
    OR NEW.role <> 'student'
  ) THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.guard_user_identity() FROM PUBLIC, anon, authenticated;

-- Stamps the confirmation. UPDATE OF fires also for an equal value, so typing the stored date
-- confirms it. A NULL date confirms nothing.
CREATE FUNCTION private.confirm_own_date_of_birth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.id = v_uid THEN
    IF NEW.date_of_birth IS NOT NULL THEN
      NEW.date_of_birth_confirmed_at := now();
    END IF;
  ELSIF NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth THEN
    -- Another person changed the date, so the owner confirms again.
    NEW.date_of_birth_confirmed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.confirm_own_date_of_birth() FROM PUBLIC, anon, authenticated;

-- Definer rights: clients have no write grant on user_identity_changes.
CREATE FUNCTION private.record_identity_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN
    INSERT INTO public.user_identity_changes
      (organization_id, user_id, changed_by, field, old_value, new_value)
    VALUES (NEW.organization_id, NEW.id, v_uid, 'full_name', OLD.full_name, NEW.full_name);
  END IF;
  IF NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth THEN
    INSERT INTO public.user_identity_changes
      (organization_id, user_id, changed_by, field, old_value, new_value)
    VALUES (
      NEW.organization_id, NEW.id, v_uid, 'date_of_birth',
      to_char(OLD.date_of_birth, 'YYYY-MM-DD'), to_char(NEW.date_of_birth, 'YYYY-MM-DD')
    );
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.record_identity_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_users_guard_identity
  BEFORE UPDATE OF full_name, date_of_birth ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.guard_user_identity();
CREATE TRIGGER trg_users_confirm_date_of_birth
  BEFORE UPDATE OF date_of_birth ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.confirm_own_date_of_birth();
CREATE TRIGGER trg_users_record_identity_change
  AFTER UPDATE OF full_name, date_of_birth ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.record_identity_change();

-- Staff write of name and date of birth. A NULL date is not written.
CREATE FUNCTION private.set_user_identity(
  p_user_id       uuid,
  p_full_name     text,
  p_date_of_birth date DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'not_admin';
  END IF;
  SELECT u.organization_id INTO v_org
  FROM public.users u
  WHERE u.id = auth.uid() AND u.deleted_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'admin_not_found';
  END IF;

  -- Two statements: naming date_of_birth in SET fires the confirmation trigger.
  IF p_date_of_birth IS NULL THEN
    UPDATE public.users u SET full_name = p_full_name
    WHERE u.id = p_user_id AND u.organization_id = v_org AND u.deleted_at IS NULL;
  ELSE
    UPDATE public.users u SET full_name = p_full_name, date_of_birth = p_date_of_birth
    WHERE u.id = p_user_id AND u.organization_id = v_org AND u.deleted_at IS NULL;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.set_user_identity(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_user_identity(uuid, text, date) TO authenticated;

CREATE FUNCTION public.set_user_identity(
  p_user_id       uuid,
  p_full_name     text,
  p_date_of_birth date DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT private.set_user_identity(p_user_id, p_full_name, p_date_of_birth) $$;
REVOKE EXECUTE ON FUNCTION public.set_user_identity(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_identity(uuid, text, date) TO authenticated;

-- 'step': the caller has to give the own name and date of birth. 'exam': not now, an exam runs.
-- 'done': nothing to do. NULL: no live profile.
CREATE FUNCTION public.get_identity_step()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT private.live_exam_mode()) IS NOT NULL THEN 'exam'
    WHEN u.role = 'student'
      AND (u.date_of_birth_confirmed_at IS NULL OR coalesce(u.full_name, '') !~ '\S') THEN 'step'
    ELSE 'done'
  END
  FROM public.users u
  WHERE u.id = (SELECT auth.uid()) AND u.deleted_at IS NULL
$$;
REVOKE EXECUTE ON FUNCTION public.get_identity_step() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_identity_step() TO authenticated;
