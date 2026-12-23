import { describe, expect, it } from 'vitest'
import { psql } from './psql'

const KEY_FUNCTIONS = [
  // Own ended attempt.
  'complete_overdue_exam_session',
  'finish_quiz_session',
  'get_report_answer_keys',
  'get_report_correct_options',
  'get_vfr_rt_exam_results',
  // Practice feedback.
  'check_non_mc_answer',
  'check_quiz_answer',
  'get_restored_feedback',
  // Study mode.
  'start_discovery',
  // Reads key columns and sends no key (R-ASSESS-01).
  'get_quiz_questions',
  'get_vfr_rt_exam_questions',
  // Staff (R-ASSESS-02, R-ASSESS-14).
  'get_admin_report_answer_keys',
  'get_admin_report_correct_options',
  'get_invigilation_report_answer_keys',
  'get_question_authoring_fields',
]

/** The closed columns of R-ASSESS-02, and the helpers that return their values or grade an answer. */
const KEY_NAMES =
  'correct_option_id|canonical_answer|accepted_synonyms|dialog_template|blanks_config|ordering_items|diagram_config|_answer_feedback|_grade_|_score_graded_session|_part_scores|answer_matches'

// A BEGIN ATOMIC function has an empty prosrc.
const KEY_FUNCTIONS_SQL = `
SELECT format('%s %s', r.role, p.proname) COLLATE "C"
FROM pg_proc p
CROSS JOIN (VALUES ('anon'), ('authenticated')) r(role)
WHERE p.pronamespace = 'public'::regnamespace
  AND has_function_privilege(r.role, p.oid, 'EXECUTE')
  AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* '${KEY_NAMES}'
ORDER BY 1;`

/** Default rights do not decide: each function loses all client rights before its one grant. */
function controlFunction(name: string, body: string, role?: 'anon' | 'authenticated') {
  return `
CREATE FUNCTION public.${name}() RETURNS void LANGUAGE sql ${body};
REVOKE EXECUTE ON FUNCTION public.${name}() FROM PUBLIC, anon, authenticated;
${role ? `GRANT EXECUTE ON FUNCTION public.${name}() TO ${role};` : ''}`
}

function reads(column: string) {
  return `AS 'SELECT ${column} FROM public.questions'`
}

const CONTROLS_SQL = [
  controlFunction('zz_key', reads('correct_option_id'), 'authenticated'),
  controlFunction('zz_visitor', reads('blanks_config'), 'anon'),
  controlFunction(
    'zz_helper',
    `AS 'SELECT public._answer_feedback(q, NULL) FROM public.questions q'`,
    'authenticated',
  ),
  controlFunction(
    'zz_grade',
    `AS 'SELECT public._grade_record_mc(NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::text, NULL::jsonb, NULL::integer)'`,
    'authenticated',
  ),
  controlFunction(
    'zz_score',
    `AS 'SELECT public._score_graded_session(NULL::uuid, NULL::text, NULL::jsonb, NULL::integer)'`,
    'authenticated',
  ),
  controlFunction(
    'zz_parts',
    `AS 'SELECT 1 FROM public._vfr_rt_exam_part_scores(NULL::uuid, NULL::jsonb)'`,
    'authenticated',
  ),
  controlFunction(
    'zz_match',
    `AS 'SELECT public.answer_matches(NULL::text, NULL::text)'`,
    'authenticated',
  ),
  controlFunction('zz_canonical', reads('canonical_answer'), 'authenticated'),
  controlFunction('zz_synonyms', reads('accepted_synonyms'), 'authenticated'),
  controlFunction('zz_dialog', reads('dialog_template'), 'authenticated'),
  controlFunction('zz_ordering', reads('ordering_items'), 'authenticated'),
  controlFunction('zz_diagram', reads('diagram_config'), 'authenticated'),
  controlFunction('zz_capitals', reads('CORRECT_OPTION_ID'), 'authenticated'),
  controlFunction(
    'zz_atomic',
    'BEGIN ATOMIC SELECT correct_option_id FROM public.questions; END',
    'authenticated',
  ),
  controlFunction('zz_closed', reads('correct_option_id')),
  controlFunction('zz_other', reads('question_text'), 'authenticated'),
].join('')

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

function functionsFor(role: 'anon' | 'authenticated'): string[] {
  return linesFrom(KEY_FUNCTIONS_SQL)
    .filter((line) => line.startsWith(`${role} `))
    .map((line) => line.slice(role.length + 1))
}

describe('functions that name an answer key and that a client can run', () => {
  it('are only the functions with a reason', () => {
    expect(functionsFor('authenticated')).toEqual([...KEY_FUNCTIONS].sort())
  })

  it('a visitor without sign-in can run none of them', () => {
    expect(functionsFor('anon')).toEqual([])
  })

  it('are reported when they are new, and a closed function or one without a key is not', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${KEY_FUNCTIONS_SQL}
ROLLBACK;`)
    expect(lines.filter((line) => line.includes('zz_'))).toEqual([
      'anon zz_visitor',
      'authenticated zz_atomic',
      'authenticated zz_canonical',
      'authenticated zz_capitals',
      'authenticated zz_diagram',
      'authenticated zz_dialog',
      'authenticated zz_grade',
      'authenticated zz_helper',
      'authenticated zz_key',
      'authenticated zz_match',
      'authenticated zz_ordering',
      'authenticated zz_parts',
      'authenticated zz_score',
      'authenticated zz_synonyms',
    ])
  })
})
