import { describe, expect, it } from 'vitest'
import { psql } from './psql'

/** Rule R-FN-10, `.claude/skills/supabase-rls/SKILL.md`. Both queries use the predicates of its Derive query. */

const OUR_FUNCTIONS = `p.prokind IN ('f', 'p') AND NOT EXISTS (
  SELECT 1 FROM pg_depend d
  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`

/** One row for each function: label, signature, and who of PUBLIC and anon can run it. */
const OPEN_TO_SQL = `
SELECT 'open_to', p.oid::regprocedure, concat_ws(' and ',
  CASE WHEN EXISTS (
    SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN 'PUBLIC' END,
  CASE WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'anon' END)
FROM pg_proc p
WHERE p.pronamespace = 'private'::regnamespace AND ${OUR_FUNCTIONS};`

/** One row for each definer function: label, signature, and STRICT when it is strict. */
const STRICT_SQL = `
SELECT 'strict', p.oid::regprocedure, CASE WHEN p.proisstrict THEN 'STRICT' ELSE '' END
FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND p.prosecdef AND ${OUR_FUNCTIONS};`

/** Each function breaks the rule in one way. */
const BAD_FUNCTIONS_SQL = `
CREATE FUNCTION private.zz_open_fn() RETURNS int LANGUAGE sql AS 'SELECT 1';
GRANT EXECUTE ON FUNCTION private.zz_open_fn() TO PUBLIC;
CREATE FUNCTION private.zz_anon_fn() RETURNS int LANGUAGE sql AS 'SELECT 1';
REVOKE EXECUTE ON FUNCTION private.zz_anon_fn() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.zz_anon_fn() TO anon;
CREATE FUNCTION private.zz_strict_fn(int) RETURNS int LANGUAGE sql SECURITY DEFINER STRICT
SET search_path = public, pg_temp AS 'SELECT 1';
REVOKE EXECUTE ON FUNCTION private.zz_strict_fn(int) FROM PUBLIC;`

type Row = { query: string; sig: string; fault: string }

/** The empty search path makes `regprocedure` print the schema of each function. */
function readCatalogue(setup = '') {
  const { out, err } = psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = '';
${setup}
${OPEN_TO_SQL}
${STRICT_SQL}
ROLLBACK;`)
  if (err) throw new Error(`catalogue query failed: ${err}`)
  const rows = out.split('\n').map((line): Row => {
    const [query = '', sig = '', fault = ''] = line.split('|')
    return { query, sig, fault }
  })
  const of = (query: string) => rows.filter((row) => row.query === query)
  return { openTo: of('open_to'), strict: of('strict') }
}

const names = (rows: Row[]) => rows.map(({ sig }) => sig.replace(/\(.*$/, ''))
const faults = (rows: Row[]) =>
  rows
    .filter(({ fault }) => fault !== '')
    .map(({ sig, fault }) => `${sig}: ${fault}`)
    .sort()

describe('rights of database functions', () => {
  const live = readCatalogue()

  it('no function in private can be run by PUBLIC or anon', () => {
    expect(names(live.openTo)).toContain('private.close_expired_sittings')
    expect(faults(live.openTo)).toEqual([])
  })

  it('no SECURITY DEFINER function in public or private is STRICT', () => {
    expect(names(live.strict)).toContain('public.get_quiz_questions')
    expect(faults(live.strict)).toEqual([])
  })

  it('a function that breaks the rule is named with its fault', () => {
    const planted = readCatalogue(BAD_FUNCTIONS_SQL)
    expect(faults(planted.openTo)).toEqual([
      'private.zz_anon_fn(): anon',
      'private.zz_open_fn(): PUBLIC and anon',
    ])
    expect(faults(planted.strict)).toEqual(['private.zz_strict_fn(integer): STRICT'])
  })
})
