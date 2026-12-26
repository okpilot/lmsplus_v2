import { describe, expect, it } from 'vitest'
import { CODE, linesOfEach, listMismatches, quoted } from './catalog-lines'
import {
  CHANGES_DATA,
  HOUSEKEEPING,
  HOUSEKEEPING_CALLS,
  HOUSEKEEPING_WRITERS,
} from './writing-functions.known'

/**
 * The functions of `public` that `authenticated` can run and that write (R-ENTRY-03). A function
 * writes when its text has the words of `WRITES`, or when it calls, at any depth through `public` and
 * `private`, a function that does. `plpgsql_check` reads the calls of a `plpgsql` function from its
 * parsed body: https://github.com/okbob/plpgsql_check. The calls of an `sql` function come from its
 * text: the name of an own function before a bracket, outside a string.
 * For the housekeeping reads, two more lists are exact: the functions that write for them, and the
 * direct calls, of them and of their helpers, to functions that write.
 * The file is serial, because a parallel file that creates the same extension makes it wait for a lock.
 * Not covered:
 * - A new write in a function that writes already.
 * - A call in SQL that is built at run time, and a write there when the words stand apart.
 * - A call in the default of a parameter.
 * - A change by another statement, such as CREATE, COPY or `nextval`.
 * - A write by a trigger that the write of another function starts.
 * - A statement that `plpgsql_check` cannot analyse. The database lint of CI fails on it (CHK-DB-09).
 * - A function of another schema, and a function that `authenticated` cannot run.
 * - What the app does: a page or a route that reads and calls a function of `CHANGES_DATA`.
 */
const WRITES = String.raw`\m(insert\s+into|delete\s+from|merge\s+into|truncate|update\M[^;]*\mset)\M`

/** A name with more than one function gets the number of them. */
const nameLine = `name || CASE WHEN count(*) > 1 THEN ': ' || count(*) || ' forms' ELSE '' END`

const CATALOG = `
CREATE EXTENSION IF NOT EXISTS plpgsql_check WITH SCHEMA extensions;
CREATE TEMP TABLE own ON COMMIT DROP AS
SELECT p.oid, p.pronamespace::regnamespace || '.' || p.proname AS name, p.proname, l.lanname,
       p.pronamespace = 'public'::regnamespace AS is_public,
       p.prorettype = 'trigger'::regtype AS is_trigger, ${CODE} AS code
FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace);
CREATE TEMP TABLE calls ON COMMIT DROP AS
SELECT f.oid AS caller, d.oid AS callee
FROM own f CROSS JOIN LATERAL extensions.plpgsql_show_dependency_tb(f.oid::regprocedure) d
WHERE f.lanname = 'plpgsql' AND NOT f.is_trigger
UNION
SELECT f.oid, c.oid FROM own f JOIN own c
  ON regexp_replace(f.code, '''[^'']*''', '', 'g') ~* ('\\m' || c.proname || '"?\\s*\\(')
WHERE f.lanname = 'sql';
CREATE TEMP TABLE reached ON COMMIT DROP AS
WITH RECURSIVE reached AS (
  SELECT oid AS root, oid FROM own
  UNION SELECT r.root, c.callee FROM reached r JOIN calls c ON c.caller = r.oid)
SELECT * FROM reached;
CREATE TEMP TABLE reached_writer ON COMMIT DROP AS
SELECT r.root, w.oid, w.name FROM reached r JOIN own w USING (oid)
WHERE w.code ~* ${quoted(WRITES)};`

const CALLABLE_WRITERS = `
SELECT ${nameLine} FROM own
WHERE is_public AND NOT is_trigger AND has_function_privilege('authenticated', oid, 'EXECUTE')
  AND oid IN (SELECT root FROM reached_writer)
GROUP BY name;`

/** The housekeeping reads by the name of their line, which can end with a number of forms. */
const housekeepingReads = (lines: string[]) =>
  `SELECT oid FROM own WHERE name IN (${lines.map((line) => quoted(line.replace(/: .*/, ''))).join(', ')})`

const writersOfHousekeeping = (lines: string[]) => `
SELECT ${nameLine} FROM (
  SELECT DISTINCT oid, name FROM reached_writer WHERE root IN (${housekeepingReads(lines)})) w
GROUP BY name;`

const callsOfHousekeeping = (lines: string[]) => `
SELECT DISTINCT f.name || ' > ' || c.name
FROM calls JOIN own f ON f.oid = caller JOIN own c ON c.oid = callee
WHERE caller IN (SELECT oid FROM reached WHERE root IN (${housekeepingReads(lines)}))
  AND callee IN (SELECT root FROM reached_writer);`

const KNOWN_CALLS = Object.entries(HOUSEKEEPING_CALLS).flatMap(([caller, callees]) =>
  callees.map((callee) => `${caller} > ${callee}`),
)

/** The differences from the lists of `writing-functions.known.ts`. */
function mismatchesFor(reads: string[], setup: string[]) {
  const [callable, housekeeping, calls] = linesOfEach(
    `${setup.join('\n')}${CATALOG}${CALLABLE_WRITERS}`,
    writersOfHousekeeping(reads),
    callsOfHousekeeping(reads),
  )
  return {
    callable: listMismatches(callable, [...CHANGES_DATA, ...reads]),
    housekeeping: listMismatches(housekeeping, HOUSEKEEPING_WRITERS),
    calls: listMismatches(calls, KNOWN_CALLS),
  }
}

const mismatches = (...setup: string[]) => mismatchesFor(HOUSEKEEPING, setup)

const NONE = { callable: [], housekeeping: [], calls: [] }

const planted = (name: string, body: string, result = 'void') => `
CREATE FUNCTION ${name} RETURNS ${result} LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END $zz$;`

const plantedSql = (name: string, body: string) => `
CREATE FUNCTION ${name} RETURNS text LANGUAGE sql STABLE
SET search_path = public, pg_temp AS $zz$ ${body} $zz$;`

const WRITER = planted('private.zz_writes_helper()', 'DELETE FROM users;')
const PRUNE = 'PERFORM private.prune_passed_entries(NULL, NULL, NULL, NULL);'
const READER = planted('private.zz_writes_reader()', 'PERFORM 1 FROM users;')

/** Adds a statement to the start of a function that exists. */
const withStatement = (name: string, statement: string) => `
DO $do$ BEGIN EXECUTE regexp_replace(pg_get_functiondef(${quoted(name)}::regproc),
  '\\mBEGIN\\M', ${quoted(`BEGIN ${statement}`)}); END $do$;`

describe('functions that a signed-in user can run and that write', () => {
  it('are exactly the listed ones, and the housekeeping reads make only the listed calls', () => {
    expect(mismatches()).toEqual(NONE)
  })

  it('are reported when a read has a write in its own text', () => {
    const found = mismatches(
      planted('public.zz_writes_insert()', 'INSERT\n  INTO users DEFAULT VALUES;'),
      planted('public.zz_writes_delete()', 'delete from users;'),
      planted(
        'public.zz_writes_merge()',
        'MERGE INTO t2 USING t3 ON true WHEN MATCHED THEN DELETE;',
      ),
      planted('public.zz_writes_truncate()', 'TRUNCATE users;'),
      planted('public.zz_writes_update()', 'UPDATE t2 AS a2 SET id = NULL;'),
    )
    expect(found).toEqual({
      ...NONE,
      callable: [
        'not on the list: public.zz_writes_delete',
        'not on the list: public.zz_writes_insert',
        'not on the list: public.zz_writes_merge',
        'not on the list: public.zz_writes_truncate',
        'not on the list: public.zz_writes_update',
      ],
    })
  })

  it('are reported when a read calls a function that writes, also through other functions', () => {
    const found = mismatches(
      WRITER,
      plantedSql('private.zz_writes_sql_helper()', 'SELECT PRIVATE.ZZ_WRITES_HELPER ()::text'),
      planted('private.zz_writes_middle()', 'PERFORM private.zz_writes_helper();'),
      planted('public.zz_writes_call()', 'PERFORM private.zz_writes_helper();'),
      planted('public.zz_writes_two_deep()', 'PERFORM private.zz_writes_middle();'),
      plantedSql('public.zz_writes_from_sql()', 'SELECT private.zz_writes_helper()::text'),
      plantedSql('public.zz_writes_from_quoted()', 'SELECT private."zz_writes_helper"()::text'),
      planted('public.zz_writes_through_sql()', 'PERFORM private.zz_writes_sql_helper();'),
    )
    expect(found).toEqual({
      ...NONE,
      callable: [
        'not on the list: public.zz_writes_call',
        'not on the list: public.zz_writes_from_quoted',
        'not on the list: public.zz_writes_from_sql',
        'not on the list: public.zz_writes_through_sql',
        'not on the list: public.zz_writes_two_deep',
      ],
    })
  })

  it('are reported when a listed name has a second function that writes', () => {
    const second = planted('public.save_quiz_for_later(p_zz int)', 'DELETE FROM users;')
    expect(mismatches(second)).toEqual({
      ...NONE,
      callable: [
        'not on the list: public.save_quiz_for_later: 2 forms',
        'on the list, but gone: public.save_quiz_for_later',
      ],
    })
  })

  it('are reported when a listed one is gone', () => {
    expect(mismatches('DROP FUNCTION public.start_discovery;')).toEqual({
      ...NONE,
      callable: ['on the list, but gone: public.start_discovery'],
    })
  })

  it('are not reported when no signed-in user can run them, or when they only read', () => {
    const found = mismatches(
      WRITER,
      READER,
      planted('public.zz_writes_comment()', '/* DELETE FROM users; */ -- TRUNCATE users\n'),
      planted('public.zz_writes_reads()', 'PERFORM private.zz_writes_reader();'),
      planted('public.zz_writes_lock()', "PERFORM 1 FROM users FOR UPDATE; SET LOCAL a.b = '1';"),
      planted('public.zz_writes_lock_offset()', 'PERFORM 1 FROM users FOR UPDATE OFFSET 0;'),
      planted(
        'public.zz_writes_like_words()',
        'PERFORM updated_at AS set, 1 AS truncated, 2 AS no_truncate FROM users;',
      ),
      planted('public.zz_writes_alias()', 'PERFORM 1 FROM (SELECT 1) zz_writes_helper(x);'),
      plantedSql('public.zz_writes_no_bracket()', "SELECT '' AS zz_writes_helper"),
      plantedSql('public.zz_writes_in_string()', "SELECT 'private.zz_writes_helper()'"),
      planted('private.no_zz_writes_helper()', ''),
      plantedSql('public.zz_writes_like_name()', 'SELECT private.no_zz_writes_helper()::text'),
      planted('public.zz_writes_trigger()', 'DELETE FROM users; RETURN NEW;', 'trigger'),
      planted('public.zz_writes_no_right()', 'DELETE FROM users;'),
      'REVOKE EXECUTE ON FUNCTION public.zz_writes_no_right() FROM PUBLIC, authenticated;',
    )
    expect(found).toEqual(NONE)
  })
})

describe('writers of a housekeeping read', () => {
  it('are reported when the read writes itself', () => {
    const setup = withStatement('public.list_invigilation_roster', 'DELETE FROM users;')
    expect(mismatches(setup)).toEqual({
      ...NONE,
      housekeeping: ['not on the list: public.list_invigilation_roster'],
    })
  })

  it('are reported when the read reaches one more, or a second one with a listed name', () => {
    const found = mismatches(
      WRITER,
      planted('private.prune_passed_entries(p_zz int)', 'DELETE FROM users;'),
      withStatement('public.list_exam_sittings', 'PERFORM private.zz_writes_helper();'),
      withStatement('public.get_exam_sitting_summary', 'PERFORM private.prune_passed_entries(1);'),
    )
    expect(found).toEqual({
      ...NONE,
      housekeeping: [
        'not on the list: private.prune_passed_entries: 2 forms',
        'not on the list: private.zz_writes_helper',
        'on the list, but gone: private.prune_passed_entries',
      ],
      calls: ['not on the list: public.list_exam_sittings > private.zz_writes_helper'],
    })
  })

  it('are reported when the read, or a helper, calls one more of the listed ones', () => {
    const found = mismatches(
      withStatement('public.list_exam_sittings', PRUNE),
      withStatement(
        'private.close_expired_sittings',
        'PERFORM private.settle_overdue_internal_attempts(NULL, NULL, 1);',
      ),
    )
    expect(found).toEqual({
      ...NONE,
      calls: [
        'not on the list: private.close_expired_sittings > private.settle_overdue_internal_attempts',
        'not on the list: public.list_exam_sittings > private.prune_passed_entries',
      ],
    })
  })

  it('are reported when the read stands on the list with a number of forms', () => {
    const reads = HOUSEKEEPING.map((name) =>
      name === 'public.list_exam_sittings' ? `${name}: 2 forms` : name,
    )
    const found = mismatchesFor(reads, [
      withStatement('public.list_exam_sittings', PRUNE),
      planted('public.list_exam_sittings(p_zz int)', `DELETE FROM users; ${PRUNE}`),
    ])
    expect(found).toEqual({
      ...NONE,
      housekeeping: ['not on the list: public.list_exam_sittings'],
      calls: ['not on the list: public.list_exam_sittings > private.prune_passed_entries'],
    })
  })
})
