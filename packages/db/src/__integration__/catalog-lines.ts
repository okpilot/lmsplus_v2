import { psql } from './psql'

const SEPARATOR = '=== next ==='

/**
 * Runs the SQL texts in one transaction, takes it back, and gives the sorted lines of each text.
 * Notices are off, because each text on stderr is an error here.
 */
export function linesOfEach(...sqlTexts: string[]): string[][] {
  const { out, err } = psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, extensions;
SET LOCAL client_min_messages = warning;
${sqlTexts.join(`\nSELECT '${SEPARATOR}';\n`)}
ROLLBACK;`)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split(SEPARATOR).map((part) => part.split('\n').filter(Boolean).sort())
}

export const linesOf = (sql: string) => linesOfEach(sql)[0]

/** A new line is a fault. A listed line that the database no longer has is a fault too. */
export const listMismatches = (found: string[] = [], listed: string[] = []) => [
  ...found.filter((line) => !listed.includes(line)).map((line) => `not on the list: ${line}`),
  ...listed.filter((line) => !found.includes(line)).map((line) => `on the list, but gone: ${line}`),
]

export const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`

/** The stored text of a rule, with each run of white space as one space. */
export const stored = (expression: string) =>
  `btrim(regexp_replace(${expression}, '\\s+', ' ', 'g'))`

/** The expression that decides which rows a rule covers. It is empty when the rule has none. */
export const DECIDING = `coalesce(CASE cmd WHEN 'INSERT' THEN with_check ELSE qual END, '')`

/**
 * For a row of `pg_policies`: a permitting write rule that is not always false. PostgreSQL combines
 * the WITH CHECK expressions of permitting rules with OR, apart from USING.
 */
export const IS_WRITE_RULE = `permissive = 'PERMISSIVE' AND cmd IN ('INSERT', 'UPDATE', 'DELETE')
  AND NOT (${DECIDING} = 'false' AND coalesce(with_check, 'false') = 'false')`

/** The expressions of a rule. A part is NULL when the rule has no WITH CHECK. */
export const PARTS = `unnest(ARRAY[${DECIDING}, with_check])`

/** For a row `p` of `pg_proc`: a function or a procedure that no extension owns. */
export const OUR_FUNCTIONS = `p.prokind IN ('f', 'p') AND NOT EXISTS (
  SELECT 1 FROM pg_depend d
  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`

/**
 * For a row `p` of `pg_proc`: its text with a space in place of each comment. A string stays. A
 * BEGIN ATOMIC function has an empty prosrc, so its text comes from pg_get_function_sqlbody.
 * It reads these forms wrongly: a nested block comment; a backslash before an apostrophe in an E''
 * string; an apostrophe or a comment mark in a quoted name or in a dollar-quoted text in the body.
 */
export const CODE = String.raw`regexp_replace(
  COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc),
  $r$('(?:[^']|'')*')|--[^\n]*|/\*[^*]*\*+(?:[^/*][^*]*\*+)*/$r$, '\1 ', 'g')`

/** The closed columns of R-ASSESS-02, and the helpers that return their values or grade an answer. */
export const KEY_NAMES =
  'correct_option_id|canonical_answer|accepted_synonyms|dialog_template|blanks_config|ordering_items|diagram_config|_answer_feedback|_grade_|_score_graded_session|_part_scores|answer_matches'
