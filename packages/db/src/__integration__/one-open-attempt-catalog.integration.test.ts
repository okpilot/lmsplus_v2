import { describe, expect, it } from 'vitest'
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

/**
 * One line for each function that inserts an attempt, with the parts that it lacks. The check counts
 * before the first insert, the handler after it. A comment does not count.
 * A BEGIN ATOMIC function has an empty prosrc, so its text comes from pg_get_function_sqlbody.
 */
const START_FUNCTIONS_SQL = String.raw`
WITH code AS (
  SELECT p.proname,
         regexp_replace(
           regexp_replace(COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc), '/\*.*?\*/', ' ', 'g'),
           '--[^\n]*', '', 'g') AS body
  FROM pg_proc p
  WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
), split AS (
  SELECT proname,
         left(body, regexp_instr(body, '${INSERTS_ATTEMPT}', 1, 1, 0, 'i') - 1) AS before_insert,
         substr(body, regexp_instr(body, '${INSERTS_ATTEMPT}', 1, 1, 0, 'i')) AS from_insert
  FROM code
  WHERE body ~* '${INSERTS_ATTEMPT}'
)
SELECT proname || ': ' || COALESCE(NULLIF(concat_ws(', ',
         CASE WHEN before_insert !~* 'raise\s+exception\s+''another_session_active''' THEN 'lacks the check' END,
         CASE WHEN from_insert !~* 'when\s+unique_violation\M' THEN 'lacks the handler' END), ''), 'has both parts')
FROM split
ORDER BY proname COLLATE "C";`

const CONTROLS_SQL = `
CREATE FUNCTION private.zz_both() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'another_session_active';
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
CREATE FUNCTION private.zz_no_check() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "public"."quiz_sessions" DEFAULT VALUES;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'another_session_active';
END $$;
CREATE FUNCTION private.zz_no_handler() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    RAISE EXCEPTION 'another_session_active';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
  INSERT INTO quiz_sessions DEFAULT VALUES;
END $$;
CREATE FUNCTION private.zz_comment_only() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  /* first */
  -- first
  -- RAISE EXCEPTION 'another_session_active';
  INSERT INTO public.quiz_sessions DEFAULT VALUES;
  /* EXCEPTION
     WHEN unique_violation THEN */
END $$;
CREATE FUNCTION private.zz_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC INSERT INTO public.quiz_sessions DEFAULT VALUES; END;
CREATE FUNCTION private.zz_other_table() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.quiz_sessions_other DEFAULT VALUES;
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
      'start_discovery: has both parts',
      'start_exam_session: has both parts',
      'start_internal_exam_session: has both parts',
      'start_quiz_session: has both parts',
      'start_vfr_rt_exam_session: has both parts',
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
    expect(lines.filter((line) => line.startsWith('zz_'))).toEqual([
      'zz_atomic: lacks the check, lacks the handler',
      'zz_both: has both parts',
      'zz_comment_only: lacks the check, lacks the handler',
      'zz_no_check: lacks the check',
      'zz_no_handler: lacks the handler',
    ])
  })
})
