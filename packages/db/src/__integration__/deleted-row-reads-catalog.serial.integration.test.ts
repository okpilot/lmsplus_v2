import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadModule } from '@libpg-query/parser'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { linesOfEach, listMismatches, OUR_FUNCTIONS } from './catalog-lines'
import { CALLER_RIGHTS_GUARDS, NOT_A_GUARD, NOT_A_GUARD_IN_SQL } from './definer-guards.known'
import { type Body, readFunction, readSql } from './deleted-row-reads'
import { BUILDS_SQL, READS_OF_DELETED, type ReadGroup } from './deleted-row-reads.known'
import { UNFILTERED_READS } from './row-rules-live-rows.known'

beforeAll(loadModule)

/**
 * The reads of soft-deletable tables that do not hide deleted rows (R-FN-05), in each function and
 * each view of `public` and `private`. `deleted-row-reads.ts` says what a read is and when it hides
 * deleted rows. `plpgsql_check` gives the tables of each body a second time:
 * https://github.com/okbob/plpgsql_check. It does not read a trigger function that no table uses.
 * The file is serial, because a parallel file that creates the same extension makes it wait for a lock.
 */
const FoundSchema = z.object({
  name: z.string(),
  kind: z.enum(['function', 'view']),
  definer: z.boolean(),
  trigger: z.boolean(),
  definition: z.string(),
})
type Found = z.infer<typeof FoundSchema>

const OWN_SCHEMAS = `('public'::regnamespace, 'private'::regnamespace)`

const OBJECTS = `
SELECT json_build_object('name', p.pronamespace::regnamespace || '.' || p.proname,
  'kind', 'function', 'definer', p.prosecdef, 'trigger', p.prorettype = 'trigger'::regtype,
  'definition', pg_get_functiondef(p.oid))::text
FROM pg_proc p WHERE p.pronamespace IN ${OWN_SCHEMAS} AND ${OUR_FUNCTIONS}
UNION ALL
SELECT json_build_object('name', c.relnamespace::regnamespace || '.' || c.relname,
  'kind', 'view', 'definer', false, 'trigger', false, 'definition', pg_get_viewdef(c.oid))::text
FROM pg_class c WHERE c.relnamespace IN ${OWN_SCHEMAS} AND c.relkind IN ('v', 'm');`

/** `question_comments` has the column, but its rows are really deleted (`docs/database.md` §3). */
const SOFT_DELETABLE = `
SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
WHERE c.relnamespace IN ${OWN_SCHEMAS} AND c.relkind IN ('r', 'p')
  AND a.attname = 'deleted_at' AND NOT a.attisdropped AND c.relname <> 'question_comments';`

function catalog(setup = '') {
  const [objects = [], tables = []] = linesOfEach(`${setup}${OBJECTS}`, SOFT_DELETABLE)
  return { objects: objects.map((line) => FoundSchema.parse(JSON.parse(line))), tables }
}

const bodyOf = ({ kind, definition }: Found, tables: string[]): Body =>
  (kind === 'view' ? readSql : readFunction)(definition, new Set(tables))

/**
 * One line for each function or view and table with a read that shows deleted rows. The numbers of two
 * functions with one name are added. A body that cannot be read gets a line too.
 */
function readLines({ objects, tables } = catalog()): string[] {
  const numbers = new Map<string, number>()
  const unread: string[] = []
  for (const object of objects) {
    try {
      for (const { table, use } of bodyOf(object, tables).uses) {
        const key = `${object.name}: ${table}`
        if (use === 'shows deleted') numbers.set(key, (numbers.get(key) ?? 0) + 1)
      }
    } catch (error) {
      unread.push(`${object.name}: cannot be read: ${error}`)
    }
  }
  return [...[...numbers].map(([key, number]) => `${key} ${number}`), ...unread]
}

const buildsSql = ({ objects, tables } = catalog()) =>
  objects.filter((object) => bodyOf(object, tables).buildsSql).map(({ name }) => name)

const linesOfGroup = ({ table, reads }: ReadGroup) =>
  Object.entries(reads).map(([name, number]) => `${name}: ${table} ${number}`)
const KNOWN_LINES = READS_OF_DELETED.flatMap(linesOfGroup)

const planted = (name: string, body: string, rights = 'SECURITY DEFINER') => `
CREATE FUNCTION private.zz_reads_${name}() RETURNS void LANGUAGE plpgsql ${rights}
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END $zz$;`

const SHOWS = 'PERFORM 1 FROM users u;'
const HIDES = 'PERFORM 1 FROM users u WHERE u.deleted_at IS NULL;'

describe('functions and views in public and private', () => {
  it('are found in the database', () => {
    const { objects, tables } = catalog()
    expect(objects.filter(({ kind }) => kind === 'function').length).toBeGreaterThan(150)
    expect(objects.filter(({ kind }) => kind === 'view').length).toBeGreaterThan(1)
    expect(tables.length).toBeGreaterThan(15)
  })

  it('read deleted rows only where the list says so', () => {
    expect(listMismatches(readLines(), KNOWN_LINES)).toEqual([])
  })

  it('are reported when they read deleted rows and the list does not say so', () => {
    const found = readLines(
      catalog(
        [
          planted('definer', SHOWS),
          planted('caller_rights', SHOWS, 'SECURITY INVOKER'),
          `CREATE FUNCTION private.zz_reads_atomic() RETURNS bigint LANGUAGE sql
           BEGIN ATOMIC SELECT count(*) FROM public.users; END;`,
          `CREATE FUNCTION private.zz_reads_sql() RETURNS bigint LANGUAGE sql
           AS 'SELECT count(*) FROM public.users';`,
          'CREATE VIEW private.zz_reads_view AS SELECT u.id FROM public.users u;',
          `CREATE TABLE private.zz_reads_table (deleted_at timestamptz);`,
          planted('new_table', 'PERFORM 1 FROM private.zz_reads_table;'),
          'CREATE MATERIALIZED VIEW private.zz_reads_matview AS SELECT u.id FROM public.users u;',
          `CREATE TABLE private.zz_reads_parted (id int, deleted_at timestamptz)
           PARTITION BY LIST (id);`,
          planted('partitioned', 'PERFORM 1 FROM private.zz_reads_parted;'),
          `CREATE FUNCTION private.zz_reads_record() RETURNS void LANGUAGE plpgsql AS $zz$
           DECLARE v record := (SELECT u FROM public.users u LIMIT 1); BEGIN END $zz$;`,
          `DO $do$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_daily_subjects'::regproc),
             'BEGIN', 'BEGIN PERFORM 1 FROM public.questions;'); END $do$;`,
        ].join('\n'),
      ),
    )
    expect(
      listMismatches(found, [...KNOWN_LINES, 'private.zz_reads_gone: users 1']).sort(),
    ).toEqual([
      'not on the list: private.zz_reads_atomic: users 1',
      'not on the list: private.zz_reads_caller_rights: users 1',
      'not on the list: private.zz_reads_definer: users 1',
      'not on the list: private.zz_reads_matview: users 1',
      'not on the list: private.zz_reads_new_table: zz_reads_table 1',
      'not on the list: private.zz_reads_partitioned: zz_reads_parted 1',
      'not on the list: private.zz_reads_record: cannot be read: Error: a record declaration has a default',
      'not on the list: private.zz_reads_sql: users 1',
      'not on the list: private.zz_reads_view: users 1',
      'not on the list: public.get_daily_subjects: questions 2',
      'on the list, but gone: private.zz_reads_gone: users 1',
      'on the list, but gone: public.get_daily_subjects: questions 1',
    ])
  })

  it('are not reported when they hide deleted rows, or when the table has none', () => {
    const found = readLines(
      catalog(
        [
          planted('definer', HIDES),
          planted('other_table', 'PERFORM 1 FROM courses;'),
          planted('really_deleted', 'PERFORM 1 FROM question_comments;'),
          'CREATE VIEW private.zz_reads_view AS SELECT u.id FROM public.users u WHERE u.deleted_at IS NULL;',
        ].join('\n'),
      ),
    )
    expect(listMismatches(found, KNOWN_LINES)).toEqual([])
  })
})

const SECURITY = readFileSync(resolve(__dirname, '../../../../docs/security.md'), 'utf8')
const ENTRIES = (SECURITY.split(/^## /m).find((part) => part.startsWith('15.')) ?? '').split('\n')
const WRITE_ONCE = ENTRIES.find((entry) => entry.includes('**Narrow exception:**')) ?? ''

/** `(d)(i), (e)` needs the entry (d) with its sub-case (i), and the entry (e). */
const hasEntries = (reason: string) =>
  reason.split(', ').every((part) => {
    const [letter = '', subCase = ''] = part.split(/(?<=\))(?=\()/)
    return ENTRIES.some(
      (entry) => entry.includes(`**Exception ${letter}`) && entry.includes(subCase),
    )
  })

/**
 * Functions with caller rights that a definer function or a trigger function reaches. There they can
 * run with the rights of the owner. `definer-guards-catalog.integration.test.ts` compares the lists
 * with the database.
 */
const REACHED = [...Object.keys(CALLER_RIGHTS_GUARDS), ...NOT_A_GUARD, ...NOT_A_GUARD_IN_SQL]

/**
 * The names in the group whose reason does not fit. Compared for each reason:
 * - `write-once`: the name of the function stands in the write-once entry of §15.
 * - a letter: only that §15 has the entry, and that the text of the entry has the sub-case.
 * - `caller rights`: the kind, the rights, the table, and that no definer function or trigger function
 *   reaches it.
 * - `status`: the table.
 * - `trigger` and `view`: the kind.
 * - `open`: nothing.
 * The reviewer decides the rest.
 */
function misfits({ reason, table, reads }: ReadGroup, objects: Found[]): string[] {
  const names = Object.keys(reads)
  const not = (fits: (object: Found) => boolean) =>
    objects.filter((object) => names.includes(object.name) && !fits(object)).map(({ name }) => name)
  if (reason === 'write-once')
    return names.filter((name) => !WRITE_ONCE.includes(`\`${name.split('.')[1]}\``))
  if (reason === 'caller rights') {
    if (UNFILTERED_READS.some((rule) => rule.startsWith(`${table}.`))) return names
    return not(
      ({ name, kind, trigger, definer }) =>
        kind === 'function' && !trigger && !definer && !REACHED.includes(name),
    )
  }
  if (reason === 'trigger') return not(({ trigger }) => trigger)
  if (reason === 'view') return not(({ kind }) => kind === 'view')
  if (reason === 'status') return table === 'exam_sittings' ? [] : names
  if (reason === 'open') return []
  return hasEntries(reason) ? [] : names
}

const allMisfits = (groups: ReadGroup[], setup = '') => {
  const { objects } = catalog(setup)
  return groups.flatMap((group) =>
    misfits(group, objects).map((name) => `${name}: not ${group.reason}`),
  )
}

describe('reasons on the list', () => {
  it('fit the functions and views of their group', () => {
    expect(allMisfits(READS_OF_DELETED)).toEqual([])
  })

  it('are reported when they do not fit', () => {
    const table = 'questions'
    const groups: ReadGroup[] = [
      { reason: 'write-once', table, reads: { 'public.set_user_enrolments': 1 } },
      { reason: '(i)', table, reads: { 'public.no_entry': 1 } },
      { reason: '(d)(v)', table, reads: { 'public.no_sub_case': 1 } },
      { reason: '(l), (z)', table, reads: { 'public.no_second_entry': 1 } },
      { reason: 'caller rights', table, reads: { 'public.answer_matches': 1 } },
      {
        reason: 'caller rights',
        table: 'quiz_sessions',
        reads: { 'public.get_student_last_practiced': 1 },
      },
      { reason: 'caller rights', table, reads: { 'private.is_active_user': 1 } },
      { reason: 'caller rights', table, reads: { 'private.session_deadline': 1 } },
      { reason: 'caller rights', table, reads: { 'public.quiz_sessions_enforce_enrolment': 1 } },
      { reason: 'caller rights', table, reads: { 'public.active_flagged_questions': 1 } },
      { reason: 'status', table: 'users', reads: { 'private.close_expired_sittings': 1 } },
      { reason: 'trigger', table, reads: { 'public.get_daily_subjects': 1 } },
      { reason: 'view', table, reads: { 'public.get_daily_subjects': 1 } },
    ]
    const setup = 'ALTER FUNCTION public.get_daily_subjects SECURITY DEFINER;'
    expect(allMisfits([...READS_OF_DELETED, ...groups], setup)).toEqual([
      'public.get_daily_subjects: not caller rights',
      'public.set_user_enrolments: not write-once',
      'public.no_entry: not (i)',
      'public.no_sub_case: not (d)(v)',
      'public.no_second_entry: not (l), (z)',
      'public.answer_matches: not caller rights',
      'public.get_student_last_practiced: not caller rights',
      'private.is_active_user: not caller rights',
      'private.session_deadline: not caller rights',
      'public.quiz_sessions_enforce_enrolment: not caller rights',
      'public.active_flagged_questions: not caller rights',
      'private.close_expired_sittings: not status',
      'public.get_daily_subjects: not trigger',
      'public.get_daily_subjects: not view',
    ])
  })

  it('stand there one time for each function and table', () => {
    const keys = READS_OF_DELETED.flatMap(({ table, reads }) =>
      Object.keys(reads).map((name) => `${name}: ${table}`),
    )
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([])
  })

  it('are missing for exactly 12 functions and tables', () => {
    const open = READS_OF_DELETED.filter(({ reason }) => reason === 'open')
    expect(open.flatMap(linesOfGroup)).toHaveLength(12)
  })
})

describe('functions that build SQL at run time', () => {
  it('are the known ones', () => {
    expect(listMismatches(buildsSql(), BUILDS_SQL)).toEqual([])
  })

  it('are reported when they are new', () => {
    const found = buildsSql(catalog(planted('builds_sql', `EXECUTE 'SELECT 1';`)))
    expect(listMismatches(found, BUILDS_SQL)).toEqual([
      'not on the list: private.zz_reads_builds_sql',
    ])
  })
})

const DEPENDENCIES = `
CREATE EXTENSION IF NOT EXISTS plpgsql_check WITH SCHEMA extensions;
SELECT DISTINCT p.pronamespace::regnamespace || '.' || p.proname || ': ' || d.name
FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang AND l.lanname = 'plpgsql'
CROSS JOIN LATERAL (SELECT 0::oid AS relid WHERE p.prorettype <> 'trigger'::regtype
  UNION SELECT t.tgrelid FROM pg_trigger t WHERE t.tgfoid = p.oid) r
CROSS JOIN LATERAL extensions.plpgsql_show_dependency_tb(p.oid::regprocedure, r.relid::regclass) d
WHERE p.pronamespace IN ${OWN_SCHEMAS} AND ${OUR_FUNCTIONS} AND d.type = 'RELATION'
  AND d.schema IN ('public', 'private');`

/** `plpgsql_check` gives the tables behind a view, not the view. */
function unseenTables(setup = ''): string[] {
  const { objects, tables } = catalog(setup)
  const views = new Map(
    objects
      .filter(({ kind }) => kind === 'view')
      .map((view) => [view.name.split('.')[1] ?? '', view]),
  )
  const names = [...tables, ...views.keys()]
  /** Two views can read each other, so each name is read one time. */
  function tablesIn(object: Found, visited: Set<string>): string[] {
    return bodyOf(object, names).uses.flatMap(({ table }) => {
      if (visited.has(table)) return []
      visited.add(table)
      const view = views.get(table)
      return view ? tablesIn(view, visited) : [table]
    })
  }
  const seen = objects.flatMap((object) =>
    tablesIn(object, new Set()).map((table) => `${object.name}: ${table}`),
  )
  const [found = []] = linesOfEach(`${setup}${DEPENDENCIES}`)
  return found.filter((line) => tables.includes(line.split(': ')[1] ?? '') && !seen.includes(line))
}

describe('soft-deletable tables that plpgsql_check finds in a body', () => {
  it('are all seen by the reader', () => {
    expect(unseenTables()).toEqual([])
  })

  it('are not reported when they are in another schema or behind a view of a view', () => {
    const setup = [
      planted('other_schema', 'PERFORM 1 FROM auth.users;'),
      'CREATE VIEW private.zz_reads_inner AS SELECT u.id FROM public.users u;',
      'CREATE VIEW private.zz_reads_outer AS SELECT i.id FROM private.zz_reads_inner i;',
      planted('outer_view', 'PERFORM 1 FROM private.zz_reads_outer;'),
    ].join('\n')
    expect(unseenTables(setup)).toEqual([])
  })

  it('are read to the end when two views read each other', () => {
    const setup = `
CREATE VIEW private.zz_reads_a AS SELECT 1 AS id;
CREATE VIEW private.zz_reads_b AS SELECT a.id FROM private.zz_reads_a a;
CREATE OR REPLACE VIEW private.zz_reads_a AS SELECT b.id FROM private.zz_reads_b b;`
    expect(unseenTables(setup)).toEqual([])
  })

  it('are reported when a trigger function has one that the reader does not see', () => {
    const setup = `
CREATE FUNCTION private.zz_reads_on_insert() RETURNS trigger LANGUAGE plpgsql AS $zz$
BEGIN EXECUTE 'SELECT 1 FROM public.users'; RETURN NEW; END $zz$;
CREATE TABLE private.zz_reads_target (id int);
CREATE TRIGGER zz_reads_on_insert BEFORE INSERT ON private.zz_reads_target
  FOR EACH ROW EXECUTE FUNCTION private.zz_reads_on_insert();`
    expect(unseenTables(setup)).toEqual(['private.zz_reads_on_insert: users'])
  })

  it('are reported when the reader does not see them', () => {
    const setup = [
      planted('lost', `EXECUTE 'SELECT 1 FROM public.users';`),
      planted('seen', `${SHOWS} UPDATE questions SET status = status;`),
    ].join('\n')
    expect(unseenTables(setup)).toEqual(['private.zz_reads_lost: users'])
  })
})
