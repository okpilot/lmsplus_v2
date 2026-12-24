import { describe, expect, it } from 'vitest'
import { CODE, linesOf, listMismatches, OUR_FUNCTIONS, quoted, stored } from './catalog-lines'
import {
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

/** One line for each relation that a client role can read, in whole or in one column. */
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

/** One line for each function that a client role can run. */
const FUNCTIONS_SQL = String.raw`
SELECT format('%s: %s', p.oid::regprocedure, CASE
  WHEN ${CODE} ~ '\mprivate\.live_exam_mode\s*\(' THEN ${quoted(CLOSES)}
  WHEN p.prosecdef THEN ${quoted(DEFINER)}
  ELSE ${quoted(CALLER)} END)
FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND ${OUR_FUNCTIONS}
  AND p.prorettype <> 'trigger'::regtype
  AND (has_function_privilege('authenticated', p.oid, 'EXECUTE')
    OR has_function_privilege('anon', p.oid, 'EXECUTE'));`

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

describe('functions that a client role can run during a supervised exam', () => {
  it('are on exactly one list, with the state that the list says', () => {
    expect(mismatches(linesOf(FUNCTIONS_SQL), FUNCTION_LINES), HINT).toEqual([])
  })

  it('are reported when they are new, or when their state is another one', () => {
    const definer = 'SECURITY DEFINER SET search_path = public, pg_temp'
    const fn = (signature: string, options: string, body: string) => `
CREATE FUNCTION ${signature} RETURNS text LANGUAGE sql ${options} ${body};
REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`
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
