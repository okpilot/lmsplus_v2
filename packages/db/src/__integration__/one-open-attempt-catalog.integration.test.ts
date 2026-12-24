import { describe, expect, it } from 'vitest'
import { CODE } from './catalog-lines'
import { psql } from './psql'

const INDEX_SQL = `
SELECT json_build_object(
  'unique', i.indisunique,
  'valid', i.indisvalid,
  'keys', (SELECT json_agg(pg_get_indexdef(i.indexrelid, k, true) ORDER BY k)
           FROM generate_series(1, i.indnatts) k),
  'predicate', pg_get_expr(i.indpred, i.indrelid))
FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = 'public.quiz_sessions'::regclass
  AND c.relname = 'uq_one_active_session_per_student';`

const INSERTS_ATTEMPT = String.raw`insert\s+into\s+("?public"?\.)?"?quiz_sessions\M`

/** One statement that reads the open attempts and raises the family error word. */
const CHECK = String.raw`from\s+("?public"?\.)?"?quiz_sessions\M[^;]*\mended_at\s+is\s+null[^;]*\mthen\s+raise\s+exception\s+''another_session_active''`

/**
 * No block starts or ends between the insert and the handler. The handler raises before its block ends
 * and before another WHEN.
 */
const HANDLER = String.raw`^((?!\mbegin\M|\mend\s*;).)*\mwhen\s+unique_violation\s+then\M((?!\mend\s*;|\mwhen\M).)*\mraise\s+exception\s+''another_session_active''`

/**
 * One line for each function that inserts an attempt, with the parts that it lacks. The check counts
 * before the first insert, the handler after it. A comment does not count.
 */
const START_FUNCTIONS_SQL = `
WITH code AS (
  SELECT p.pronamespace::regnamespace::text AS schema, p.proname,
         ${CODE} AS body
  FROM pg_proc p
  WHERE p.pronamespace::regnamespace::text !~ '^(pg_|information_schema)'
), split AS (
  SELECT schema, proname,
         left(body, regexp_instr(body, '${INSERTS_ATTEMPT}', 1, 1, 0, 'i') - 1) AS before_insert,
         substr(body, regexp_instr(body, '${INSERTS_ATTEMPT}', 1, 1, 0, 'i')) AS from_insert
  FROM code
  WHERE body ~* '${INSERTS_ATTEMPT}'
)
SELECT schema || '.' || proname || ': ' || COALESCE(NULLIF(concat_ws(', ',
         CASE WHEN before_insert !~* '${CHECK}' THEN 'lacks the check' END,
         CASE WHEN from_insert !~* '${HANDLER}' THEN 'lacks the handler' END), ''), 'has both parts')
FROM split
ORDER BY schema COLLATE "C", proname COLLATE "C";`

const CONTROLS_SQL = `
CREATE FUNCTION private.zz_both() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "public"."quiz_sessions" q WHERE q.ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
-- Looks at all attempts before the insert, and at the open ones only after it.
CREATE FUNCTION private.zz_no_check() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  INSERT INTO "public"."quiz_sessions" DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
END $$;
-- Handles the unique error before the insert, and another error after it.
CREATE FUNCTION private.zz_no_handler() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF EXISTS (SELECT 1 FROM quiz_sessions WHERE ended_at IS NULL) THEN
      RAISE EXCEPTION 'another_session_active';
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'another_session_active';
  END;
  INSERT INTO quiz_sessions DEFAULT VALUES;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
CREATE FUNCTION private.zz_comment_only() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  /* first */
  -- first
  -- IF EXISTS (SELECT 1 FROM quiz_sessions WHERE ended_at IS NULL) THEN RAISE EXCEPTION 'another_session_active';
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
  /* EXCEPTION WHEN unique_violation THEN
     RAISE EXCEPTION 'another_session_active'; */
END $$;
-- Has both parts: the comment mark before the check is in a string.
CREATE FUNCTION private.zz_mark_in_string() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF '--' <> '' AND EXISTS (SELECT 1 FROM public.quiz_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
-- The look and the error word are two statements; the handler is around another insert.
CREATE FUNCTION private.zz_other_block() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public.quiz_sessions WHERE ended_at IS NULL;
  IF true THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
  BEGIN
    INSERT INTO public.audit_events DEFAULT VALUES;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'another_session_active';
  END;
END $$;
-- Looks at another table; the handler is quiet and the error word stands after its block.
CREATE FUNCTION private.zz_quiet_handler() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions_other WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  BEGIN
    INSERT INTO public.quiz_sessions DEFAULT VALUES;
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  RAISE EXCEPTION 'another_session_active';
END $$;
-- The handler is quiet, and the next one raises the error word.
CREATE FUNCTION private.zz_next_handler() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
EXCEPTION
  WHEN unique_violation THEN
    NULL;
  WHEN others THEN
    RAISE EXCEPTION 'another_session_active';
END $$;
CREATE FUNCTION private.zz_other_word() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'other_word';
  END IF;
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'other_word';
END $$;
-- Works, but is refused: the handler must stand in the block of the insert.
CREATE FUNCTION private.zz_outer_handler() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_sessions WHERE ended_at IS NULL) THEN
    RAISE EXCEPTION 'another_session_active';
  END IF;
  BEGIN
    INSERT INTO public.quiz_sessions DEFAULT VALUES;
  END;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
CREATE FUNCTION private.zz_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC INSERT INTO public.quiz_sessions DEFAULT VALUES; END;
CREATE FUNCTION private.zz_other_table() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.quiz_sessions_other DEFAULT VALUES;
END $$;
CREATE SCHEMA zz_schema;
CREATE FUNCTION zz_schema.zz_elsewhere() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
END $$;`

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('the open attempts of a student', () => {
  it('are limited to one by a unique index', () => {
    expect(linesFrom(INDEX_SQL).map((line) => JSON.parse(line))).toEqual([
      {
        unique: true,
        valid: true,
        keys: ['student_id'],
        predicate: '((ended_at IS NULL) AND (deleted_at IS NULL))',
      },
    ])
  })
})

describe('the functions that start an attempt', () => {
  // A new name needs its own behaviour tests: this test reads only the text of a function.
  it('are the known ones, and each has the check and the handler', () => {
    expect(linesFrom(START_FUNCTIONS_SQL)).toEqual([
      'public.start_discovery: has both parts',
      'public.start_exam_session: has both parts',
      'public.start_internal_exam_session: has both parts',
      'public.start_quiz_session: has both parts',
      'public.start_vfr_rt_exam_session: has both parts',
    ])
  })

  it('are reported when they are new or lack a part', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${START_FUNCTIONS_SQL}
ROLLBACK;`)
    expect(lines.filter((line) => line.includes('zz_'))).toEqual([
      'private.zz_atomic: lacks the check, lacks the handler',
      'private.zz_both: has both parts',
      'private.zz_comment_only: lacks the check, lacks the handler',
      'private.zz_mark_in_string: has both parts',
      'private.zz_next_handler: lacks the handler',
      'private.zz_no_check: lacks the check',
      'private.zz_no_handler: lacks the handler',
      'private.zz_other_block: lacks the check, lacks the handler',
      'private.zz_other_word: lacks the check, lacks the handler',
      'private.zz_outer_handler: lacks the handler',
      'private.zz_quiet_handler: lacks the check, lacks the handler',
      'zz_schema.zz_elsewhere: lacks the check, lacks the handler',
    ])
  })
})
