import { describe, expect, it } from 'vitest'
import { linesOf, listMismatches, quoted } from './catalog-lines'
import {
  CALLER_RIGHTS_GUARDS,
  DEFINER_GUARDS,
  GUARD_GROUPS,
  NOT_A_GUARD,
  NOT_A_GUARD_IN_SQL,
  READ_BY_HAND,
  TRIGGER_FUNCTIONS_WITH_GUARD,
} from './definer-guards.known'

/**
 * The guards that each definer function of `public` and `private` calls, and those of each trigger
 * function that calls one (R-FN-04). `plpgsql_check` reads the calls from the parsed body:
 * https://github.com/okbob/plpgsql_check. Its extension is made in the transaction that `linesOf`
 * takes back.
 * Limits: it reads only `plpgsql`. A call inside SQL that is built at run time gives no line. The map
 * does not say which functions fire a trigger that calls a guard. A trigger function that no table
 * uses is not read.
 * A statement that `plpgsql_check` cannot analyse, such as a call of a function that does not exist,
 * gives no line in the map. For a trigger function, a test below fails on it. For each other
 * `plpgsql` function, the database lint of CI fails on it (CHK-DB-09).
 */
const GUARDS = [...DEFINER_GUARDS, ...Object.keys(CALLER_RIGHTS_GUARDS)]

const NOT_READ = 'in sql, read by hand'
const lineOf = (name: string, guards: string[]) =>
  `${name}: ${READ_BY_HAND.includes(name) ? NOT_READ : [...guards].sort().join(', ') || 'no guard'}`

const KNOWN_LINES = [
  ...GUARD_GROUPS.flatMap(({ guards, members }) => members.map((name) => lineOf(name, guards))),
  ...Object.entries(CALLER_RIGHTS_GUARDS).map(([name, guards]) => lineOf(name, guards)),
  ...Object.entries(TRIGGER_FUNCTIONS_WITH_GUARD).map(([name, guards]) => lineOf(name, guards)),
]

const KNOWN_HELPER_LINES = [
  ...NOT_A_GUARD.map((name) => `${name}: no guard`),
  ...NOT_A_GUARD_IN_SQL.map((name) => `${name}: ${NOT_READ}`),
]

const NAMES_WITH_GUARDS = [
  ...GUARD_GROUPS.flatMap(({ members }) => members),
  ...Object.keys(CALLER_RIGHTS_GUARDS),
  ...Object.keys(TRIGGER_FUNCTIONS_WITH_GUARD),
]
const HELPER_NAMES = [...NOT_A_GUARD, ...NOT_A_GUARD_IN_SQL]

const repeated = (names: string[]) => names.filter((name, i) => names.indexOf(name) !== i)

/** A trigger function is read once for each table that has its trigger. */
const callsSql = (guards: string[]) => `
CREATE EXTENSION IF NOT EXISTS plpgsql_check WITH SCHEMA extensions;
CREATE TEMP TABLE own ON COMMIT DROP AS
SELECT p.oid, p.pronamespace::regnamespace || '.' || p.proname AS name, p.prosecdef, l.lanname,
       p.prorettype = 'trigger'::regtype AS is_trigger,
       p.pronamespace::regnamespace || '.' || p.proname IN (${guards.map(quoted).join(', ')}) AS is_guard
FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace);
CREATE TEMP TABLE trigger_body ON COMMIT DROP AS
SELECT DISTINCT o.oid, o.name, t.tgrelid AS relid FROM own o JOIN pg_trigger t ON t.tgfoid = o.oid
WHERE o.lanname = 'plpgsql';
CREATE TEMP TABLE calls ON COMMIT DROP AS
SELECT DISTINCT f.oid AS caller, called.oid AS callee, called.name, called.is_guard
FROM (SELECT o.oid, 0::oid AS relid FROM own o WHERE o.lanname = 'plpgsql' AND NOT o.is_trigger
      UNION ALL
      SELECT b.oid, b.relid FROM trigger_body b) f
CROSS JOIN LATERAL extensions.plpgsql_show_dependency_tb(f.oid::regprocedure, f.relid::regclass) d
JOIN own called ON called.oid = d.oid AND d.type IN ('FUNCTION', 'PROCEDURE');
CREATE TEMP VIEW function_line AS
SELECT o.oid, o.prosecdef, o.is_trigger, o.is_guard, o.name || ': ' || CASE o.lanname
         WHEN 'plpgsql' THEN coalesce((SELECT string_agg(c.name, ', ' ORDER BY c.name COLLATE "C")
                                       FROM calls c WHERE c.caller = o.oid AND c.is_guard), 'no guard')
         WHEN 'sql' THEN ${quoted(NOT_READ)}
         ELSE 'in ' || o.lanname END AS line
FROM own o;`

/** One line for each definer function, each guard, and each trigger function that calls a guard. */
const guardLines = (guards = GUARDS, setup = '') =>
  linesOf(`${setup}${callsSql(guards)}
SELECT line FROM function_line WHERE prosecdef OR is_guard
  OR (is_trigger AND oid IN (SELECT caller FROM calls WHERE is_guard));`)

/**
 * One line for each other function that a definer function or a trigger function calls, also through
 * another function.
 */
const helperLines = (guards = GUARDS, setup = '') =>
  linesOf(`${setup}${callsSql(guards)}
WITH RECURSIVE reached AS (
  SELECT oid FROM own WHERE prosecdef OR is_trigger
  UNION SELECT c.callee FROM reached r JOIN calls c ON c.caller = r.oid)
SELECT line FROM function_line WHERE NOT is_guard AND oid IN (
  SELECT c.callee FROM reached r JOIN calls c ON c.caller = r.oid);`)

/** One line for each trigger function and table where `plpgsql_check` cannot analyse a statement. */
const unreadTriggerLines = (setup = '') =>
  linesOf(`${setup}${callsSql(GUARDS)}
SELECT b.name || ' on ' || b.relid::regclass || ': ' || e.message FROM trigger_body b
CROSS JOIN LATERAL extensions.plpgsql_check_function_tb(b.oid::regprocedure, b.relid::regclass) e
WHERE e.level = 'error';`)

/** One line for each guard name that does not have exactly one signature. */
const signatureLines = (guards = GUARDS, setup = '') =>
  linesOf(`${setup}
SELECT g.name || ': ' || count(p.oid) FROM unnest(ARRAY[${guards.map(quoted).join(', ')}]) g(name)
LEFT JOIN pg_proc p ON p.pronamespace::regnamespace || '.' || p.proname = g.name
GROUP BY g.name HAVING count(p.oid) <> 1;`)

const planted = (name: string, body: string, rights = 'SECURITY DEFINER') => `
CREATE FUNCTION private.zz_guards_${name} RETURNS void LANGUAGE plpgsql ${rights}
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END $zz$;`

const plantedTrigger = (name: string, body: string, rights = 'SECURITY INVOKER') => `
CREATE FUNCTION private.zz_guards_${name}() RETURNS trigger LANGUAGE plpgsql ${rights}
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} RETURN NEW; END $zz$;
CREATE TEMP TABLE zz_guards_${name}_table (id int) ON COMMIT DROP;
CREATE TRIGGER zz_guards_${name} BEFORE INSERT ON zz_guards_${name}_table
FOR EACH ROW EXECUTE FUNCTION private.zz_guards_${name}();`

const STAFF = 'PERFORM private.sitting_staff_guard();'
const ADMIN = 'PERFORM public.is_admin();'
const ACTIVE = 'PERFORM private.is_active_user();'

describe('definer functions, trigger functions and guards in public and private', () => {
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
        plantedTrigger('trigger', ADMIN, 'SECURITY DEFINER'),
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

  it('are reported when a trigger function with caller rights is new or has other guards', () => {
    const found = guardLines(
      GUARDS,
      [
        plantedTrigger('new', ADMIN),
        plantedTrigger('one_less', STAFF),
        plantedTrigger('one_more', `${STAFF} ${ADMIN}`),
        plantedTrigger('none_left', ''),
      ].join('\n'),
    )
    const listed = [
      'private.zz_guards_one_less: private.sitting_staff_guard, public.is_admin',
      'private.zz_guards_one_more: private.sitting_staff_guard',
      'private.zz_guards_none_left: public.is_admin',
    ]
    expect(listMismatches(found, [...KNOWN_LINES, ...listed]).sort()).toEqual([
      'not on the list: private.zz_guards_new: public.is_admin',
      'not on the list: private.zz_guards_one_less: private.sitting_staff_guard',
      'not on the list: private.zz_guards_one_more: private.sitting_staff_guard, public.is_admin',
      'on the list, but gone: private.zz_guards_none_left: public.is_admin',
      'on the list, but gone: private.zz_guards_one_less: private.sitting_staff_guard, public.is_admin',
      'on the list, but gone: private.zz_guards_one_more: private.sitting_staff_guard',
    ])
  })

  it('are not reported for caller rights, for a name in a text, or for another way to write a call', () => {
    const found = guardLines(
      GUARDS,
      [
        planted('caller_rights()', ADMIN, 'SECURITY INVOKER'),
        plantedTrigger('trigger_no_guard', `PERFORM public.normalize_answer('a');`),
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

describe('guard names', () => {
  it('have exactly one signature each', () => {
    expect(signatureLines()).toEqual([])
  })

  it('are reported when they have a second signature or none', () => {
    const found = signatureLines(
      [...GUARDS, 'private.zz_guards_absent'],
      `CREATE FUNCTION private.sitting_lock(p_zz_guards int) RETURNS void LANGUAGE plpgsql
       SET search_path = public, pg_temp AS 'BEGIN END';`,
    )
    expect(found).toEqual(['private.sitting_lock: 2', 'private.zz_guards_absent: 0'])
  })
})

describe('statements of a trigger function', () => {
  it('can all be analysed', () => {
    expect(unreadTriggerLines()).toEqual([])
  })

  it('are reported when they read a table or call a function that the check cannot find', () => {
    const found = unreadTriggerLines(
      [
        plantedTrigger(
          'own_table',
          'CREATE TEMP TABLE zz_guards_rows (id int); PERFORM public.is_admin() FROM zz_guards_rows;',
        ),
        plantedTrigger('no_function', 'PERFORM private.zz_guards_absent();'),
        plantedTrigger('only_a_warning', 'DECLARE v_unused int; BEGIN END;'),
      ].join('\n'),
    )
    expect(found).toEqual([
      'private.zz_guards_no_function on zz_guards_no_function_table: function private.zz_guards_absent() does not exist',
      'private.zz_guards_own_table on zz_guards_own_table_table: relation "zz_guards_rows" does not exist',
    ])
  })
})

describe('helpers that a definer function or a trigger function reaches', () => {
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
        planted('trigger_helper()', ADMIN, 'SECURITY INVOKER'),
        plantedTrigger('trigger', 'PERFORM private.zz_guards_trigger_helper();'),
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
      'not on the list: private.zz_guards_trigger_helper: public.is_admin',
      'on the list, but gone: private.zz_guards_gone: no guard',
      'on the list, but gone: private.zz_guards_inner: no guard',
    ])
  })
})

describe('names on the lists', () => {
  it('stand there one time', () => {
    expect(repeated(NAMES_WITH_GUARDS)).toEqual([])
    expect(repeated(HELPER_NAMES)).toEqual([])
  })

  it('are reported when they stand there two times', () => {
    expect(repeated([...NAMES_WITH_GUARDS, 'private.guard_user_identity'])).toEqual([
      'private.guard_user_identity',
    ])
    expect(repeated([...HELPER_NAMES, 'public.answer_matches'])).toEqual(['public.answer_matches'])
  })
})
