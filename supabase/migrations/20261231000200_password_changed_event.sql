-- #2397: the database writes `user.password_changed` in the transaction that stores the password
-- (R-LOG-01). The change fails when its event cannot be stored.

-- Definer rights: the sign-in service has no rights on the event log.
CREATE FUNCTION private.record_password_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- A deactivated person gets the event too (`docs/security.md` §15 (o)). A person with no `users` row gets none.
  INSERT INTO audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  SELECT u.organization_id, u.id, u.role, 'user.password_changed', 'user', u.id, '{}'::jsonb
  FROM users u
  WHERE u.id = NEW.id;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.record_password_changed() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_auth_users_password_changed
  AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW
  WHEN (NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password AND NEW.encrypted_password <> '')
  EXECUTE FUNCTION private.record_password_changed();

-- `user.password_changed` keeps its checks and writes nothing: the app still calls it, and the trigger
-- writes the event.
CREATE OR REPLACE FUNCTION public.record_auth_event(p_event_type text, p_resource_id uuid, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_org_id   UUID;
  v_role     TEXT;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT organization_id, role INTO v_org_id, v_role
  FROM users
  WHERE id = v_actor_id AND deleted_at IS NULL;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'user not found or inactive';
  END IF;

  -- An event never holds text of the caller (R-LOG-01).
  IF COALESCE(p_metadata, '{}'::jsonb) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid_input';
  END IF;

  IF p_event_type = 'user.password_changed' THEN
    -- A user records only their own password change.
    IF p_resource_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'self event resource must be the actor';
    END IF;
    -- The trigger on `auth.users` writes this event.
    RETURN;
  ELSIF p_event_type IN ('user.password_reset', 'user.deactivated', 'user.created') THEN
    -- The resource is not read again: a read that hides deleted users would refuse the event of a
    -- deactivated user. The event goes to the organisation of the actor.
    IF v_role <> 'admin' THEN
      RAISE EXCEPTION 'not authorized';
    END IF;
  ELSE
    RAISE EXCEPTION 'unsupported event_type: %', p_event_type;
  END IF;

  INSERT INTO audit_events
    (organization_id, actor_id, actor_role, event_type, resource_type, resource_id, metadata)
  VALUES (
    v_org_id, v_actor_id, v_role, p_event_type, 'user', p_resource_id,
    '{}'::jsonb
  );
END;
$function$;
