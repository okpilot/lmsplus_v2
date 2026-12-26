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
