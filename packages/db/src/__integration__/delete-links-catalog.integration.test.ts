import { describe, expect, it } from 'vitest'
import { linesOf, listMismatches, stored } from './catalog-lines'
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

/**
 * Each source line with one of the four words. The number counts equal lines of one function.
 * A new line that deletes needs a case of `docs/database.md` § 3 (R-REC-01).
 */
const DELETE_WORD_LINES = [
  // Really deletes. Permitted: § 3, `exam_config_distributions`.
  'upsert_exam_config(uuid,boolean,integer,integer,integer,jsonb) #1: DELETE FROM exam_config_distributions',
  // Really deletes. Permitted: § 3, `auth.sessions`.
  'private.end_sign_ins_on_status_change() #1: DELETE FROM auth.sessions s WHERE s.user_id = NEW.id;',
  // The text of an error.
  "protect_users_sensitive_columns() #1: RAISE EXCEPTION 'Cannot modify deleted_at column — use soft-delete via service role';",
  // A comment about soft delete.
  'get_admin_dashboard_students(text,text,text,integer,integer) #1: -- Soft-delete in RPCs rule, intentional exception: the roster does NOT filter `deleted_at IS NULL` on',
  'get_subject_scores(uuid,integer) #1: -- Soft-delete filter (docs/security.md rule 9): SECURITY DEFINER bypasses RLS, so a',
  'record_internal_exam_code_emailed(uuid) #1: -- audit INSERT below so a mid-call soft-delete of the admin row cannot',
  'record_login_instructions_sent(uuid) #1: -- the audit INSERT below so a mid-call soft-delete of the admin row',
  'stamp_last_active_on_session_complete() #1: -- soft-delete filter is manual, per docs/security.md §9 and the prior stamp',
  'start_exam_session(uuid) #1: -- a mid-call soft-delete of the student row would cause the inline subquery',
  'start_internal_exam_session(text,text) #1: -- soft-delete of the student row cannot NULL-abort an already-authorised',
  'start_quiz_session(text,uuid,uuid,uuid[]) #1: -- smart_review; corresponding match is skipped, org + active + soft-delete',
  'start_vfr_rt_exam_session(uuid) #1: -- INSERT below so a mid-call soft-delete of the student row cannot',
  // A comment with the word "drop" in another sense.
  'get_student_mastery_stats() #1: -- -> 0, the #540/#664 retention case). LEFT JOIN would drop pure-orphan subjects.',
  'is_valid_diagram_config(jsonb) #1: -- w/h must be strictly positive — a zero-size zone is an unusable drop target',
]

/** Comments stay in the text, so a comment can hide nothing. */
const DELETE_WORD_LINES_SQL = String.raw`
SELECT format('%s #%s: %s', signature,
              row_number() OVER (PARTITION BY signature, source ORDER BY position), source)
FROM (
  SELECT p.oid::regprocedure::text AS signature, ${stored('l.line')} AS source, l.position
  FROM pg_proc p
  CROSS JOIN regexp_split_to_table(COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc), '\n')
    WITH ORDINALITY l(line, position)
  WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
    AND l.line ~* '\m(delete|truncate|merge|drop)\M'
) found;`

const zzFunction = (name: string, body: string) => `
CREATE FUNCTION private.${name}() RETURNS void LANGUAGE plpgsql AS $zz$ BEGIN
${body}
END $zz$;`

const CONTROLS_SQL = `
CREATE TABLE private.zz_word_parent (id int PRIMARY KEY);
CREATE TABLE private.zz_word_child (
  a int CONSTRAINT zz_cascade REFERENCES private.zz_word_parent ON DELETE CASCADE,
  b int CONSTRAINT zz_set_null REFERENCES private.zz_word_parent ON DELETE SET NULL,
  c int CONSTRAINT zz_set_default REFERENCES private.zz_word_parent ON DELETE SET DEFAULT,
  d int CONSTRAINT zz_no_action REFERENCES private.zz_word_parent
);
CREATE FUNCTION private.zz_word_delete() RETURNS void LANGUAGE sql AS 'DELETE FROM public.quiz_sessions';
CREATE FUNCTION private.zz_word_truncate() RETURNS void LANGUAGE sql AS 'TRUNCATE TABLE public.quiz_sessions';
CREATE FUNCTION private.zz_word_quoted() RETURNS void LANGUAGE sql AS 'DELETE FROM "public"."quiz_sessions"';
CREATE FUNCTION private.zz_word_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC DELETE FROM public.quiz_sessions; END;
CREATE FUNCTION private.zz_word_other() RETURNS void LANGUAGE sql AS
  'DELETE FROM private.zz_word_child WHERE EXISTS (SELECT FROM public.quiz_sessions)';`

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

  it('have a word for a real delete only in the listed lines (R-REC-01, R-PRIV-07)', () => {
    expect(listMismatches(linesOf(DELETE_WORD_LINES_SQL), DELETE_WORD_LINES)).toEqual([])
  })

  it('are reported for each new line with such a word', () => {
    const lines = linesOf(`
CREATE TABLE private.zz_word_rows (id int, deleted_at timestamptz, deleted_by uuid);
CREATE FUNCTION private.zz_word_atomic() RETURNS void LANGUAGE sql
  BEGIN ATOMIC DELETE FROM private.zz_word_rows; END;
${zzFunction('zz_word_comments', '/* a */ DELETE FROM private.zz_word_rows; /* b */')}
${zzFunction('zz_word_drop', 'DROP TABLE private.zz_word_rows;')}
${zzFunction('zz_word_dynamic', "EXECUTE 'DELETE FROM private.zz_word_rows';")}
${zzFunction('zz_word_merge', 'MERGE INTO private.zz_word_rows r USING private.zz_word_rows s ON r.id = s.id\nWHEN MATCHED THEN DELETE;')}
${zzFunction('zz_word_quoted', 'delete\nfrom "private"."zz_word_rows";')}
${zzFunction('zz_word_truncate', 'TRUNCATE private.zz_word_rows;')}
${zzFunction('zz_word_listed', 'DELETE FROM private.zz_word_rows;\n  DELETE  FROM private.zz_word_rows;\nDELETE FROM private.zz_word_rows WHERE id = 1;')}
${zzFunction('zz_word_soft', 'UPDATE private.zz_word_rows SET deleted_at = now(), deleted_by = NULL;')}
${DELETE_WORD_LINES_SQL}`)

    expect(
      listMismatches(lines, [
        ...DELETE_WORD_LINES,
        'private.zz_word_listed() #1: DELETE FROM private.zz_word_rows;',
      ]),
    ).toEqual([
      'not on the list: private.zz_word_atomic() #1: DELETE FROM private.zz_word_rows;',
      'not on the list: private.zz_word_comments() #1: /* a */ DELETE FROM private.zz_word_rows; /* b */',
      'not on the list: private.zz_word_drop() #1: DROP TABLE private.zz_word_rows;',
      "not on the list: private.zz_word_dynamic() #1: EXECUTE 'DELETE FROM private.zz_word_rows';",
      'not on the list: private.zz_word_listed() #1: DELETE FROM private.zz_word_rows WHERE id = 1;',
      'not on the list: private.zz_word_listed() #2: DELETE FROM private.zz_word_rows;',
      'not on the list: private.zz_word_merge() #1: MERGE INTO private.zz_word_rows r USING private.zz_word_rows s ON r.id = s.id',
      'not on the list: private.zz_word_merge() #1: WHEN MATCHED THEN DELETE;',
      'not on the list: private.zz_word_quoted() #1: delete',
      'not on the list: private.zz_word_truncate() #1: TRUNCATE private.zz_word_rows;',
    ])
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
      'private.zz_word_child.zz_cascade -> private.zz_word_parent CASCADE',
      'private.zz_word_child.zz_set_default -> private.zz_word_parent SET DEFAULT',
      'private.zz_word_child.zz_set_null -> private.zz_word_parent SET NULL',
      'private.zz_word_atomic()',
      'private.zz_word_delete()',
      'private.zz_word_quoted()',
      'private.zz_word_truncate()',
    ])
  })
})
