import { describe, expect, it } from 'vitest'
import { psql } from './psql'

// Links from before the rule (#2227). A new line needs a link that R-REC-04 permits.
const KNOWN_LINKS = [
  'course_enrolments.course_enrolments_deleted_by_fkey -> users SET NULL',
  'course_enrolments.course_enrolments_enrolled_by_fkey -> users SET NULL',
  'course_enrolments.course_enrolments_organization_id_fkey -> organizations CASCADE',
  'course_enrolments.course_enrolments_user_id_fkey -> users CASCADE',
  'exam_config_distributions.exam_config_distributions_exam_config_id_fkey -> exam_configs CASCADE',
  'quiz_session_progress.quiz_session_progress_session_id_fkey -> quiz_sessions CASCADE',
  'student_group_members.student_group_members_added_by_fkey -> users SET NULL',
  'student_group_members.student_group_members_deleted_by_fkey -> users SET NULL',
  'student_group_members.student_group_members_group_id_organization_id_fkey -> student_groups CASCADE',
  'student_group_members.student_group_members_organization_id_fkey -> organizations CASCADE',
  'student_group_members.student_group_members_user_id_fkey -> users CASCADE',
  'student_groups.student_groups_created_by_fkey -> users SET NULL',
  'student_groups.student_groups_deleted_by_fkey -> users SET NULL',
  'student_groups.student_groups_organization_id_fkey -> organizations CASCADE',
  'users.users_id_fkey -> auth.users CASCADE',
]

const DELETE_LINKS_SQL = `
SELECT format('%s.%s -> %s %s', c.conrelid::regclass, c.conname, c.confrelid::regclass,
              CASE c.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' ELSE 'SET DEFAULT' END)
FROM pg_constraint c
WHERE c.contype = 'f'
  AND c.connamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND c.confdeltype IN ('c', 'n', 'd')
ORDER BY 1;`

/** The training records of R-REC-04. */
const TRAINING_TABLES = [
  'quiz_sessions',
  'quiz_session_answers',
  'student_responses',
  'exam_sittings',
  'exam_sitting_candidates',
  'exam_sitting_entries',
  'exam_attempt_notes',
  'exam_sitting_incidents',
  'internal_exam_codes',
]

/** The text in prosrc includes comments, so these words in a comment match too. */
const REMOVES_RECORD = String.raw`\m(delete\s+from|truncate(\s+table)?)\s+(only\s+)?("?public"?\.)?"?(${TRAINING_TABLES.join('|')})\M`

// A BEGIN ATOMIC function has an empty prosrc.
const REMOVING_FUNCTIONS_SQL = `
SELECT p.oid::regprocedure
FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* '${REMOVES_RECORD}'
ORDER BY p.proname;`

const CONTROLS_SQL = `
CREATE TABLE private.zz_parent (id int PRIMARY KEY);
CREATE TABLE private.zz_child (
  a int CONSTRAINT zz_cascade REFERENCES private.zz_parent ON DELETE CASCADE,
  b int CONSTRAINT zz_set_null REFERENCES private.zz_parent ON DELETE SET NULL,
  c int CONSTRAINT zz_set_default REFERENCES private.zz_parent ON DELETE SET DEFAULT,
  d int CONSTRAINT zz_no_action REFERENCES private.zz_parent
);
CREATE FUNCTION private.zz_delete() RETURNS void LANGUAGE sql AS 'DELETE FROM public.quiz_sessions';
CREATE FUNCTION private.zz_truncate() RETURNS void LANGUAGE sql AS 'TRUNCATE TABLE public.quiz_sessions';
CREATE FUNCTION private.zz_quoted() RETURNS void LANGUAGE sql AS 'DELETE FROM "public"."quiz_sessions"';
CREATE FUNCTION private.zz_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC DELETE FROM public.quiz_sessions; END;
CREATE FUNCTION private.zz_other() RETURNS void LANGUAGE sql AS
  'DELETE FROM private.zz_child WHERE EXISTS (SELECT FROM public.quiz_sessions)';`

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('links that delete or empty a row', () => {
  it('are only the links that were there before the rule', () => {
    expect(linesFrom(DELETE_LINKS_SQL)).toEqual(KNOWN_LINKS)
  })
})

describe('functions of the database', () => {
  it('no function removes a training record', () => {
    expect(linesFrom(REMOVING_FUNCTIONS_SQL)).toEqual([])
  })
})

describe('a new link that deletes and a new function that removes a training record', () => {
  it('are reported, and a harmless link and function are not', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${DELETE_LINKS_SQL}
${REMOVING_FUNCTIONS_SQL}
ROLLBACK;`)
    expect(lines.filter((line) => line.includes('zz_'))).toEqual([
      'private.zz_child.zz_cascade -> private.zz_parent CASCADE',
      'private.zz_child.zz_set_default -> private.zz_parent SET DEFAULT',
      'private.zz_child.zz_set_null -> private.zz_parent SET NULL',
      'private.zz_atomic()',
      'private.zz_delete()',
      'private.zz_quoted()',
      'private.zz_truncate()',
    ])
  })
})
