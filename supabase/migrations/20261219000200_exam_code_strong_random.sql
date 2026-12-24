-- Exam entry codes come from a cryptographic random source (R-ASSESS-10).
-- CREATE OR REPLACE keeps the grants of private.insert_internal_exam_code.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- WITH SCHEMA has no effect when the extension already exists.
DO $$ BEGIN
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL THEN
    RAISE EXCEPTION 'pgcrypto not resolvable at extensions.gen_random_bytes';
  END IF;
END $$;

-- Returns one code of 8 characters. 256 is a multiple of 32, so each character has the same chance.
CREATE FUNCTION private.draw_exam_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_charset text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
BEGIN
  FOR i IN 0..7 LOOP
    v_code := v_code || substr(v_charset, 1 + (get_byte(v_bytes, i) % 32), 1);
  END LOOP;
  RETURN v_code;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.draw_exam_code() FROM PUBLIC, anon, authenticated;

-- Inserts one sitting code: up to 5 draws on a code-string collision.
-- A unique violation on the per-entry index (a live code already exists) raises, not retried. Callers audit.
CREATE OR REPLACE FUNCTION private.insert_internal_exam_code(
  p_org uuid, p_entry_id uuid, p_subject_id uuid, p_student_id uuid, p_actor uuid, p_expiry timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text;
  v_id uuid;
  v_attempt int := 0;
BEGIN
  WHILE v_attempt < 5 LOOP
    v_attempt := v_attempt + 1;
    v_code := private.draw_exam_code();
    -- ON CONFLICT, not an EXCEPTION block: no subtransaction per code.
    INSERT INTO public.internal_exam_codes
      (code, subject_id, student_id, issued_by, expires_at, organization_id, sitting_entry_id)
    VALUES (v_code, p_subject_id, p_student_id, p_actor, p_expiry, p_org, p_entry_id)
    ON CONFLICT (code) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END LOOP;
  RAISE EXCEPTION 'code_generation_failed';
END;
$$;
