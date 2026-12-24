import { describe, expect, it } from 'vitest'
import { linesOf, listMismatches, quoted } from './catalog-lines'
import {
  CALLER_RIGHTS_GUARDS,
  DEFINER_GUARDS,
  GUARD_GROUPS,
  NOT_A_GUARD,
  NOT_A_GUARD_IN_SQL,
  READ_BY_HAND,
} from './definer-guards.known'

/**
 * The guards that each definer function of `public` and `private` calls (R-FN-04). `plpgsql_check`
 * reads the calls from the parsed body: https://github.com/okbob/plpgsql_check. Its extension is made
 * in the transaction that `linesOf` takes back.
 * Limits: it reads only `plpgsql`. A call inside SQL that is built at run time gives no line. A call
 * of a function that does not exist gives no line and no error.
 */
const GUARDS = [...DEFINER_GUARDS, ...Object.keys(CALLER_RIGHTS_GUARDS)]

const NOT_READ = 'in sql, read by hand'
const lineOf = (name: string, guards: string[]) =>
  `${name}: ${READ_BY_HAND.includes(name) ? NOT_READ : [...guards].sort().join(', ') || 'no guard'}`

const KNOWN_LINES = [
  ...GUARD_GROUPS.flatMap(({ guards, members }) => members.map((name) => lineOf(name, guards))),
  ...Object.entries(CALLER_RIGHTS_GUARDS).map(([name, guards]) => lineOf(name, guards)),
]

const KNOWN_HELPER_LINES = [
  ...NOT_A_GUARD.map((name) => `${name}: no guard`),
  ...NOT_A_GUARD_IN_SQL.map((name) => `${name}: ${NOT_READ}`),
]

/** A trigger function is read once for each table that has its trigger. */
const callsSql = (guards: string[]) => `
CREATE EXTENSION IF NOT EXISTS plpgsql_check WITH SCHEMA extensions;
CREATE TEMP TABLE own ON COMMIT DROP AS
SELECT p.oid, p.pronamespace::regnamespace || '.' || p.proname AS name, p.prosecdef, l.lanname,
       p.prorettype = 'trigger'::regtype AS is_trigger,
       p.pronamespace::regnamespace || '.' || p.proname IN (${guards.map(quoted).join(', ')}) AS is_guard
FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace);
CREATE TEMP TABLE calls ON COMMIT DROP AS
SELECT DISTINCT f.oid AS caller, called.oid AS callee, called.name, called.is_guard
FROM (SELECT o.oid, 0::oid AS relid FROM own o WHERE o.lanname = 'plpgsql' AND NOT o.is_trigger
      UNION
      SELECT o.oid, t.tgrelid FROM own o JOIN pg_trigger t ON t.tgfoid = o.oid
      WHERE o.lanname = 'plpgsql') f
CROSS JOIN LATERAL extensions.plpgsql_show_dependency_tb(f.oid::regprocedure, f.relid::regclass) d
JOIN own called ON called.oid = d.oid AND d.type IN ('FUNCTION', 'PROCEDURE');
CREATE TEMP VIEW function_line AS
SELECT o.oid, o.prosecdef, o.is_guard, o.name || ': ' || CASE o.lanname
         WHEN 'plpgsql' THEN coalesce((SELECT string_agg(c.name, ', ' ORDER BY c.name COLLATE "C")
                                       FROM calls c WHERE c.caller = o.oid AND c.is_guard), 'no guard')
         WHEN 'sql' THEN ${quoted(NOT_READ)}
         ELSE 'in ' || o.lanname END AS line
FROM own o;`

/** One line for each definer function and each guard. */
const guardLines = (guards = GUARDS, setup = '') =>
  linesOf(`${setup}${callsSql(guards)}
SELECT line FROM function_line WHERE prosecdef OR is_guard;`)

/** One line for each other function that a definer function calls, also through another function. */
const helperLines = (guards = GUARDS, setup = '') =>
  linesOf(`${setup}${callsSql(guards)}
WITH RECURSIVE reached AS (
  SELECT oid FROM own WHERE prosecdef
  UNION SELECT c.callee FROM reached r JOIN calls c ON c.caller = r.oid)
SELECT line FROM function_line WHERE NOT is_guard AND oid IN (
  SELECT c.callee FROM reached r JOIN calls c ON c.caller = r.oid);`)

const planted = (name: string, body: string, rights = 'SECURITY DEFINER') => `
CREATE FUNCTION private.zz_guards_${name} RETURNS void LANGUAGE plpgsql ${rights}
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END $zz$;`

const STAFF = 'PERFORM private.sitting_staff_guard();'
const ADMIN = 'PERFORM public.is_admin();'
const ACTIVE = 'PERFORM private.is_active_user();'

describe('definer functions and guards in public and private', () => {
  it('call exactly the guards on their line', () => {
    expect(listMismatches(guardLines(), KNOWN_LINES)).toEqual([])
  })

  it('are reported when a line is missing, has other guards, or has no function', () => {
    const found = guardLines(
      [...GUARDS, 'private.zz_guards_guard'],
      [
        planted('new()', ADMIN),
        planted('one_less()', STAFF),
        planted('one_more()', `${STAFF} ${ADMIN}`),
        planted('guard()', '', 'SECURITY INVOKER'),
        planted('two_signatures()', ADMIN),
        planted('two_signatures(p int)', ''),
        `CREATE FUNCTION private.zz_guards_sql() RETURNS boolean LANGUAGE sql SECURITY DEFINER
         SET search_path = public, pg_temp AS 'SELECT public.is_admin()';`,
        `CREATE FUNCTION private.zz_guards_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
         SET search_path = public, pg_temp AS $zz$ BEGIN ${ADMIN} RETURN NEW; END $zz$;
         CREATE TEMP TABLE zz_guards_table (id int) ON COMMIT DROP;
         CREATE TRIGGER zz_guards_trigger BEFORE INSERT ON zz_guards_table
         FOR EACH ROW EXECUTE FUNCTION private.zz_guards_trigger();`,
      ].join('\n'),
    )
    const listed = [
      'private.zz_guards_one_less: private.sitting_staff_guard, public.is_admin',
      'private.zz_guards_one_more: private.sitting_staff_guard',
      'private.zz_guards_guard: public.is_admin',
      'private.zz_guards_two_signatures: public.is_admin',
      'private.zz_guards_sql: public.is_admin',
      'private.zz_guards_gone: no guard',
    ]
    expect(listMismatches(found, [...KNOWN_LINES, ...listed]).sort()).toEqual([
      'not on the list: private.zz_guards_guard: no guard',
      'not on the list: private.zz_guards_new: public.is_admin',
      'not on the list: private.zz_guards_one_less: private.sitting_staff_guard',
      'not on the list: private.zz_guards_one_more: private.sitting_staff_guard, public.is_admin',
      'not on the list: private.zz_guards_sql: in sql, read by hand',
      'not on the list: private.zz_guards_trigger: public.is_admin',
      'not on the list: private.zz_guards_two_signatures: no guard',
      'on the list, but gone: private.zz_guards_gone: no guard',
      'on the list, but gone: private.zz_guards_guard: public.is_admin',
      'on the list, but gone: private.zz_guards_one_less: private.sitting_staff_guard, public.is_admin',
      'on the list, but gone: private.zz_guards_one_more: private.sitting_staff_guard',
      'on the list, but gone: private.zz_guards_sql: public.is_admin',
    ])
  })

  it('are not reported for caller rights, for a name in a text, or for another way to write a call', () => {
    const found = guardLines(
      GUARDS,
      [
        planted('caller_rights()', ADMIN, 'SECURITY INVOKER'),
        planted('name_in_text()', `/* PERFORM is_admin(); */ RAISE NOTICE 'is_admin()';`),
        planted('other_order()', `${ACTIVE} ${ADMIN} ${STAFF}`),
        planted('no_schema()', 'IF NOT is_admin() THEN RETURN; END IF;'),
      ].join('\n'),
    )
    expect(
      listMismatches(found, [
        ...KNOWN_LINES,
        'private.zz_guards_name_in_text: no guard',
        'private.zz_guards_other_order: private.is_active_user, private.sitting_staff_guard, public.is_admin',
        'private.zz_guards_no_schema: public.is_admin',
      ]),
    ).toEqual([])
  })
})

describe('helpers that a definer function reaches', () => {
  it('are each on the list of helpers that are not a guard, and call no guard', () => {
    expect(listMismatches(helperLines(), KNOWN_HELPER_LINES)).toEqual([])
  })

  it('are reported when they are new, call a guard, or are gone', () => {
    const found = helperLines(
      GUARDS,
      [
        planted('inner()', ADMIN, 'SECURITY INVOKER'),
        planted('helper()', 'PERFORM private.zz_guards_inner();', 'SECURITY INVOKER'),
        planted('not_reached()', ADMIN, 'SECURITY INVOKER'),
        `CREATE PROCEDURE private.zz_guards_procedure() LANGUAGE plpgsql AS 'BEGIN END';`,
        planted(
          'entry()',
          'PERFORM private.zz_guards_helper(); CALL private.zz_guards_procedure();',
        ),
      ].join('\n'),
    )
    const listed = ['private.zz_guards_inner: no guard', 'private.zz_guards_gone: no guard']
    expect(listMismatches(found, [...KNOWN_HELPER_LINES, ...listed]).sort()).toEqual([
      'not on the list: private.zz_guards_helper: no guard',
      'not on the list: private.zz_guards_inner: public.is_admin',
      'not on the list: private.zz_guards_procedure: no guard',
      'on the list, but gone: private.zz_guards_gone: no guard',
      'on the list, but gone: private.zz_guards_inner: no guard',
    ])
  })
})
