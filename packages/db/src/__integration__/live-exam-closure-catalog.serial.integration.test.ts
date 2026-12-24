import { describe, expect, it } from 'vitest'
import {
  CODE,
  KEY_NAMES,
  linesOf,
  listMismatches,
  OUR_FUNCTIONS,
  quoted,
  stored,
} from './catalog-lines'
import {
  ANSWER_NAMES,
  CALLER_RIGHTS_FUNCTIONS,
  CLOSED_RELATIONS,
  CLOSING_FUNCTIONS,
  NO_ANSWER_FUNCTIONS,
  OPEN_PRACTICE_FUNCTIONS,
  OPEN_RELATIONS,
  STAFF_FUNCTIONS,
} from './live-exam-closure.known'

const HINT = 'R-ASSESS-05: compare the line with the rule, then change live-exam-closure.known.ts'

const CLOSURE = `(( SELECT private.live_exam_mode() AS live_exam_mode) IS DISTINCT FROM 'internal_exam'::text)`
const OWN_ROWS_CLOSURE = `((student_id <> ( SELECT auth.uid() AS uid)) OR ${CLOSURE})`

/**
 * One line for each relation that a client role can read, in whole or in one column. `closed` is
 * about `authenticated`. `client-rights-catalog.serial.integration.test.ts` and CHK-DB-11 hold the
 * rights of `anon`.
 */
const RELATIONS_SQL = `
WITH readable AS (
  SELECT c.oid, c.relrowsecurity,
    string_agg(a.attname, ', ' ORDER BY a.attname COLLATE "C") AS columns
  FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND (has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
      OR has_column_privilege('anon', c.oid, a.attnum, 'SELECT'))
  GROUP BY c.oid, c.relrowsecurity
)
SELECT format('%s: %s', r.oid::regclass, CASE
  WHEN r.relrowsecurity AND EXISTS (
    SELECT 1 FROM pg_policy p
    WHERE p.polrelid = r.oid AND NOT p.polpermissive AND p.polcmd = 'r'
      AND p.polroles && ARRAY[0::oid, 'authenticated'::regrole::oid]
      AND (${stored('pg_get_expr(p.polqual, p.polrelid)')} = ${quoted(CLOSURE)}
        OR (r.oid = 'public.student_responses'::regclass
          AND ${stored('pg_get_expr(p.polqual, p.polrelid)')} = ${quoted(OWN_ROWS_CLOSURE)}))
  ) THEN 'closed'
  ELSE format('open (%s)', r.columns) END)
FROM readable r;`

const CLOSES = 'calls the closure'
const CALLER = "runs with the caller's rights"
const DEFINER = "runs with the owner's rights and does not call the closure"

const CALLS_CLOSURE = String.raw`${CODE} ~ '\mprivate\.live_exam_mode\s*\('`

/** For a row `p` of `pg_proc`: a function that a client role can run. */
const CLIENT_FUNCTION = `p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND ${OUR_FUNCTIONS} AND p.prorettype <> 'trigger'::regtype
  AND (has_function_privilege('authenticated', p.oid, 'EXECUTE')
    OR has_function_privilege('anon', p.oid, 'EXECUTE'))`

/** One line for each function that a client role can run. */
const FUNCTIONS_SQL = `
SELECT format('%s: %s', p.oid::regprocedure, CASE
  WHEN ${CALLS_CLOSURE} THEN ${quoted(CLOSES)}
  WHEN p.prosecdef THEN ${quoted(DEFINER)}
  ELSE ${quoted(CALLER)} END)
FROM pg_proc p
WHERE ${CLIENT_FUNCTION};`

/** The tables that hold answers, the columns of answers, marks and explanations, and the word "answer". */
const ANSWER_TABLES_AND_COLUMNS = String.raw`quiz_session_progress|quiz_session_answers|student_responses|quiz_drafts|fsrs_cards|question_comments|explanation_|selected_option|is_correct|was_correct|consecutive_correct|response_text|\manswers?\M`

/**
 * One line for each function with the owner's rights that names answer data and does not call the
 * closure.
 */
const ANSWER_NAMES_SQL = `
SELECT format('%s: names %s', p.oid::regprocedure, found.names)
FROM pg_proc p CROSS JOIN LATERAL (
  SELECT string_agg(DISTINCT lower(m[1]) COLLATE "C", ', ' ORDER BY lower(m[1]) COLLATE "C") AS names
  FROM regexp_matches(${CODE}, '(${KEY_NAMES}|${ANSWER_TABLES_AND_COLUMNS})', 'gi') m
) found
WHERE ${CLIENT_FUNCTION} AND p.prosecdef AND NOT ${CALLS_CLOSURE}
  AND found.names IS NOT NULL;`

const RELATION_LINES = [
  ...CLOSED_RELATIONS.map((name) => `${name}: closed`),
  ...Object.entries(OPEN_RELATIONS).map(([name, { columns }]) => `${name}: open (${columns})`),
]

const linesWith = (state: string, ...lists: Record<string, string[]>[]) =>
  lists.flatMap((list) => Object.values(list).flat()).map((signature) => `${signature}: ${state}`)

const FUNCTION_LINES = [
  ...linesWith(CLOSES, CLOSING_FUNCTIONS),
  ...linesWith(CALLER, CALLER_RIGHTS_FUNCTIONS),
  ...linesWith(DEFINER, STAFF_FUNCTIONS, NO_ANSWER_FUNCTIONS, OPEN_PRACTICE_FUNCTIONS),
]

const ANSWER_NAME_LINES = Object.entries(ANSWER_NAMES).map(
  ([signature, { names }]) => `${signature}: names ${names}`,
)

/** A name stands before the first colon. */
const listedTwice = (lines: string[]) => {
  const names = lines.map((line) => line.split(':')[0])
  return names.filter((name, index) => names.indexOf(name) !== index)
}

const mismatches = (found: string[] | undefined, listed: string[]) => [
  ...listMismatches(found, listed),
  ...listedTwice(listed).map((name) => `listed two times: ${name}`),
]

describe('relations that a client role can read during a supervised exam', () => {
  it('are closed, or are listed as open with their columns', () => {
    expect(mismatches(linesOf(RELATIONS_SQL), RELATION_LINES), HINT).toEqual([])
  })

  it('are reported when they are new, or when a rule does not close them', () => {
    const table = (name: string, rule = '') => `
CREATE TABLE public.zz_${name} (id int, student_id uuid);
REVOKE ALL ON public.zz_${name} FROM PUBLIC, anon, authenticated;
GRANT SELECT (id) ON public.zz_${name} TO authenticated;
ALTER TABLE public.zz_${name} ENABLE ROW LEVEL SECURITY;
${rule && `CREATE POLICY zz_rule ON public.zz_${name} ${rule};`}`
    const closes = "(SELECT private.live_exam_mode()) IS DISTINCT FROM 'internal_exam'"
    const found = linesOf(`
${table('closed', `AS RESTRICTIVE FOR SELECT TO authenticated USING (${closes})`)}
${table('closed_public', `AS RESTRICTIVE FOR SELECT USING (${closes})`)}
${table('new')}
${table('permissive', `FOR SELECT TO authenticated USING (${closes})`)}
${table('update', `AS RESTRICTIVE FOR UPDATE TO authenticated USING (${closes})`)}
${table('or_true', `AS RESTRICTIVE FOR SELECT TO authenticated USING (${closes} OR true)`)}
${table('own_rows', `AS RESTRICTIVE FOR SELECT TO authenticated USING (student_id <> (SELECT auth.uid()) OR ${closes})`)}
${table('other_role', `AS RESTRICTIVE FOR SELECT TO anon USING (${closes})`)}
${table('rules_off', `AS RESTRICTIVE FOR SELECT TO authenticated USING (${closes})`)}
ALTER TABLE public.zz_rules_off DISABLE ROW LEVEL SECURITY;
${table('one_more')}
GRANT SELECT (student_id) ON public.zz_one_more TO authenticated;
${table('visitor')}
REVOKE ALL ON public.zz_visitor FROM authenticated;
GRANT SELECT (id) ON public.zz_visitor TO anon;
${table('no_right')}
REVOKE ALL (id) ON public.zz_no_right FROM authenticated;
CREATE TABLE private.zz_hidden (id int);
GRANT SELECT ON private.zz_hidden TO authenticated;
CREATE TABLE public.zz_parted (id int) PARTITION BY LIST (id);
GRANT SELECT ON public.zz_parted TO authenticated;
CREATE VIEW public.zz_view WITH (security_invoker = true) AS SELECT 1 AS id;
GRANT SELECT ON public.zz_view TO authenticated;
CREATE MATERIALIZED VIEW public.zz_stored AS SELECT 1 AS id;
GRANT SELECT ON public.zz_stored TO authenticated;
CREATE FOREIGN DATA WRAPPER zz_wrapper;
CREATE SERVER zz_server FOREIGN DATA WRAPPER zz_wrapper;
CREATE FOREIGN TABLE public.zz_foreign (id int) SERVER zz_server;
GRANT SELECT ON public.zz_foreign TO authenticated;
${RELATIONS_SQL}`)
    const listed = [
      'zz_closed: closed',
      'zz_closed_public: closed',
      'zz_gone: closed',
      'zz_one_more: open (id)',
      'zz_permissive: closed',
      'zz_view: closed',
      'zz_view: open (id)',
    ]

    expect(mismatches(found, [...RELATION_LINES, ...listed])).toEqual([
      'not on the list: private.zz_hidden: open (id)',
      'not on the list: zz_foreign: open (id)',
      'not on the list: zz_new: open (id)',
      'not on the list: zz_one_more: open (id, student_id)',
      'not on the list: zz_or_true: open (id)',
      'not on the list: zz_other_role: open (id)',
      'not on the list: zz_own_rows: open (id)',
      'not on the list: zz_parted: open (id)',
      'not on the list: zz_permissive: open (id)',
      'not on the list: zz_rules_off: open (id)',
      'not on the list: zz_stored: open (id)',
      'not on the list: zz_update: open (id)',
      'not on the list: zz_visitor: open (id)',
      'on the list, but gone: zz_gone: closed',
      'on the list, but gone: zz_one_more: open (id)',
      'on the list, but gone: zz_permissive: closed',
      'on the list, but gone: zz_view: closed',
      'listed two times: zz_view',
    ])
  })
})

const DEFINER_OPTIONS = 'SECURITY DEFINER SET search_path = public, pg_temp'

/** Default rights do not decide: each function loses all client rights before its one grant. */
const plantedFunction = (signature: string, options: string, body: string) => `
CREATE FUNCTION ${signature} RETURNS text LANGUAGE sql ${options} ${body};
REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`

describe('functions that a client role can run during a supervised exam', () => {
  it('are on exactly one list, with the state that the list says', () => {
    expect(mismatches(linesOf(FUNCTIONS_SQL), FUNCTION_LINES), HINT).toEqual([])
  })

  it('are reported when they are new, or when their state is another one', () => {
    const definer = DEFINER_OPTIONS
    const fn = plantedFunction
    const found = linesOf(`
${fn('public.zz_definer()', definer, "AS $$ SELECT 'a' $$")}
${fn('public.zz_invoker()', '', "AS $$ SELECT 'a' $$")}
${fn('private.zz_private()', definer, "AS $$ SELECT 'a' $$")}
${fn('public.zz_atomic()', definer, "BEGIN ATOMIC SELECT 'a'; END")}
${fn('public.zz_atomic_closes()', definer, 'BEGIN ATOMIC SELECT private.live_exam_mode(); END')}
${fn('public.zz_closes()', definer, 'AS $$ SELECT private.live_exam_mode () $$')}
${fn('public.zz_now_definer()', definer, "AS $$ SELECT 'a' $$")}
${fn('public.zz_lost_call()', definer, "AS $$ SELECT 'a' $$")}
${fn(
  'public.zz_comment_only()',
  definer,
  `AS $$
  -- private.live_exam_mode()
  /* private.live_exam_mode()
     private.live_exam_mode() */
  SELECT 'a' $$`,
)}
${fn('public.zz_names_only()', definer, "AS $$ SELECT 'private.live_exam_mode' $$")}
${fn('public.zz_listed(int)', definer, "AS $$ SELECT 'a' $$")}
${fn('public.zz_listed(text)', definer, "AS $$ SELECT 'a' $$")}
${fn('public.zz_visitor()', '', "AS $$ SELECT 'a' $$")}
REVOKE ALL ON FUNCTION public.zz_visitor() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.zz_visitor() TO anon;
${fn('public.zz_no_right()', definer, "AS $$ SELECT 'a' $$")}
REVOKE ALL ON FUNCTION public.zz_no_right() FROM authenticated;
CREATE FUNCTION public.zz_trigger() RETURNS trigger LANGUAGE plpgsql ${definer}
  AS $$ BEGIN RETURN NEW; END $$;
GRANT EXECUTE ON FUNCTION public.zz_trigger() TO authenticated;
${FUNCTIONS_SQL}`)
    const listed = [
      ...linesWith(CLOSES, {
        closes: ['zz_atomic_closes()', 'zz_closes()', 'zz_comment_only()', 'zz_lost_call()'],
      }),
      ...linesWith(CALLER, { caller: ['zz_now_definer()'] }),
      ...linesWith(DEFINER, { staff: ['zz_gone()', 'zz_listed(integer)'] }),
      ...linesWith(DEFINER, { other: ['zz_listed(integer)'] }),
    ]

    expect(mismatches(found, [...FUNCTION_LINES, ...listed])).toEqual([
      `not on the list: private.zz_private(): ${DEFINER}`,
      `not on the list: zz_atomic(): ${DEFINER}`,
      `not on the list: zz_comment_only(): ${DEFINER}`,
      `not on the list: zz_definer(): ${DEFINER}`,
      `not on the list: zz_invoker(): ${CALLER}`,
      `not on the list: zz_listed(text): ${DEFINER}`,
      `not on the list: zz_lost_call(): ${DEFINER}`,
      `not on the list: zz_names_only(): ${DEFINER}`,
      `not on the list: zz_now_definer(): ${DEFINER}`,
      `not on the list: zz_visitor(): ${CALLER}`,
      `on the list, but gone: zz_comment_only(): ${CLOSES}`,
      `on the list, but gone: zz_lost_call(): ${CLOSES}`,
      `on the list, but gone: zz_now_definer(): ${CALLER}`,
      `on the list, but gone: zz_gone(): ${DEFINER}`,
      'listed two times: zz_listed(integer)',
    ])
  })
})

describe('open functions with the rights of the owner that name answer data', () => {
  it('name exactly the answer data on the list', () => {
    expect(mismatches(linesOf(ANSWER_NAMES_SQL), ANSWER_NAME_LINES), HINT).toEqual([])
  })

  it('are reported when they are new, or when they name other answer data', () => {
    const fn = (signature: string, body: string, options = DEFINER_OPTIONS) =>
      plantedFunction(signature, options, body)
    const reads = (column: string) =>
      `AS $$ SELECT max(${column}::text) FROM public.quiz_session_answers $$`
    const found = linesOf(`
${fn('public.zz_new()', reads('id'))}
${fn('private.zz_private()', reads('id'))}
${fn('public.zz_atomic()', 'BEGIN ATOMIC SELECT max(id::text) FROM public.quiz_session_answers; END')}
${fn('public.zz_capitals()', 'AS $$ SELECT max(CORRECT_OPTION_ID) FROM public.questions $$')}
${fn(
  'public.zz_each_word()',
  `AS $$ SELECT 'quiz_session_progress quiz_session_answers student_responses quiz_drafts
    fsrs_cards question_comments explanation_text selected_option_id is_correct last_was_correct
    consecutive_correct_count response_text answer answers' $$`,
)}
${fn('public.zz_visitor()', reads('id'))}
REVOKE ALL ON FUNCTION public.zz_visitor() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.zz_visitor() TO anon;
${fn('public.zz_same()', reads('id'))}
${fn('public.zz_one_more()', reads('selected_option_id'))}
${fn('public.zz_adds_mark()', reads('is_correct'))}
${fn('public.zz_one_less()', reads('id'))}
${fn('public.zz_first()', reads('id'))}
${fn('public.zz_none_left()', "AS $$ SELECT 'a' $$")}
${fn(
  'public.zz_comment()',
  `AS $$
  -- quiz_session_answers
  /* quiz_session_answers
     correct_option_id */
  SELECT 'a' $$`,
)}
${fn(
  'public.zz_comment_apostrophe()',
  `AS $$
  -- the student's quiz_session_answers
  SELECT 'a' $$`,
)}
${fn(
  'public.zz_marks_in_string()',
  "AS $$ SELECT '--' || max(id::text) FROM public.quiz_session_answers $$",
)}
${fn(
  'public.zz_marks_in_comment()',
  `AS $$
  -- /*
  SELECT max(id::text) FROM public.quiz_session_answers
  -- */
  $$`,
)}
${fn(
  'public.zz_between_comments()',
  'AS $$ /* a */ SELECT max(id::text) FROM public.quiz_session_answers /* b */ $$',
)}
${fn(
  'public.zz_closes()',
  'AS $$ SELECT max(id::text) FROM public.quiz_session_answers WHERE private.live_exam_mode() IS NULL $$',
)}
${fn('public.zz_no_right()', reads('id'))}
REVOKE ALL ON FUNCTION public.zz_no_right() FROM authenticated;
${fn('public.zz_caller()', reads('id'), '')}
DROP FUNCTION public.delete_student_group(uuid);
${fn('public.delete_student_group(uuid)', reads('id'))}
${ANSWER_NAMES_SQL}`)
    const listed = [
      'zz_adds_mark(): names quiz_session_answers',
      'zz_none_left(): names quiz_session_answers',
      'zz_one_less(): names quiz_session_answers, selected_option',
      'zz_one_more(): names quiz_session_answers',
      'zz_same(): names quiz_session_answers',
    ]

    expect(mismatches(found, [...ANSWER_NAME_LINES, ...listed])).toEqual([
      'not on the list: delete_student_group(uuid): names quiz_session_answers',
      'not on the list: private.zz_private(): names quiz_session_answers',
      'not on the list: zz_adds_mark(): names is_correct, quiz_session_answers',
      'not on the list: zz_atomic(): names quiz_session_answers',
      'not on the list: zz_between_comments(): names quiz_session_answers',
      'not on the list: zz_capitals(): names correct_option_id',
      'not on the list: zz_each_word(): names answer, answers, consecutive_correct, explanation_, fsrs_cards, is_correct, question_comments, quiz_drafts, quiz_session_answers, quiz_session_progress, response_text, selected_option, student_responses, was_correct',
      'not on the list: zz_first(): names quiz_session_answers',
      'not on the list: zz_marks_in_comment(): names quiz_session_answers',
      'not on the list: zz_marks_in_string(): names quiz_session_answers',
      'not on the list: zz_new(): names quiz_session_answers',
      'not on the list: zz_one_less(): names quiz_session_answers',
      'not on the list: zz_one_more(): names quiz_session_answers, selected_option',
      'not on the list: zz_visitor(): names quiz_session_answers',
      'on the list, but gone: zz_adds_mark(): names quiz_session_answers',
      'on the list, but gone: zz_none_left(): names quiz_session_answers',
      'on the list, but gone: zz_one_less(): names quiz_session_answers, selected_option',
      'on the list, but gone: zz_one_more(): names quiz_session_answers',
    ])
  })
})
