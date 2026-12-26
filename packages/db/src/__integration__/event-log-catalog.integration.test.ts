import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODE, linesOf, listMismatches, quoted } from './catalog-lines'

/**
 * The event names that database functions write (R-LOG-01), and the functions and views that read the
 * event log (R-LOG-02). Both come from the text of the functions of `public` and `private` without
 * comments. An event name is a string of words with a dot between them, in a function that inserts
 * events. A word has letters, digits, `_` and `-`.
 * Not covered for the names:
 * - Which function writes which event, and a name in such a function that it only reads.
 * - A name that is built at run time, or that one function hands to another one.
 * - A name without a dot, or with another sign.
 * - The metadata keys.
 * Not covered for the readers:
 * - Which fields a function gives back, and to whom.
 * - A second function with a listed name.
 * - A function that gets event data from another function than `pending_notice_rows`.
 * - SQL that builds the name of the table at run time, and a function of another schema.
 * - A read by app code with the service role key.
 */
const OWN = `
CREATE TEMP TABLE own ON COMMIT DROP AS
SELECT p.pronamespace::regnamespace || '.' || p.proname AS name, ${CODE} AS code
FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace);`

const INSERTS_EVENT = String.raw`insert\s+into\s+("?public"?\.)?"?audit_events`

const writtenEvents = (setup = '') =>
  linesOf(`${setup}${OWN}
SELECT DISTINCT m[1] FROM own
CROSS JOIN LATERAL regexp_matches(code, '''([a-z0-9_-]+(?:\\.[a-z0-9_-]+)+)''', 'gi') m
WHERE code ~* ${quoted(INSERTS_EVENT)};`)

const SECURITY = readFileSync(resolve(__dirname, '../../../../docs/security.md'), 'utf8')

/** The first column of the table of required events. */
function requiredEvents(text = SECURITY) {
  const section = text.split(/^#+ /m).find((part) => part.startsWith('Required Event Types\n'))
  return [...(section ?? '').matchAll(/^\| `([^`]+)` \|/gm)].map((row) => row[1] ?? '')
}

/** Required events that no function writes yet. */
const NOT_WRITTEN_YET = [
  'on the list, but gone: question.created',
  'on the list, but gone: question.edited',
  'on the list, but gone: question.deleted',
]

const planted = (name: string, body: string) => `
CREATE FUNCTION private.zz_log_${name}() RETURNS void LANGUAGE plpgsql
SET search_path = public, pg_temp AS $zz$ BEGIN ${body} END $zz$;`

describe('event names in the functions that write events', () => {
  it('are those of the table of required events, apart from the question events', () => {
    expect(listMismatches(writtenEvents(), requiredEvents())).toEqual(NOT_WRITTEN_YET)
  })

  it('are reported when the table does not have them, or when only the table has them', () => {
    const found = writtenEvents(
      [
        planted('new', `INSERT INTO audit_events (event_type) VALUES ('zz_log.new');`),
        planted(
          'schema',
          `insert\ninto\npublic.audit_events (event_type) values ('ZZ_log2.New2');`,
        ),
        planted(
          'quoted',
          `INSERT INTO "public"."audit_events" (event_type) VALUES ('zz_log.quoted');`,
        ),
        planted('dots', `INSERT INTO audit_events (event_type) VALUES ('zz_log.two.dots');`),
        planted('hyphen', `INSERT INTO audit_events (event_type) VALUES ('zz-log.with-hyphen');`),
      ].join('\n'),
    )
    const required = requiredEvents(
      SECURITY.replace('| `student.login` |', '| `zz_log.no_writer` | x |\n$&'),
    )
    expect(listMismatches(found, required)).toEqual([
      'not on the list: ZZ_log2.New2',
      'not on the list: zz-log.with-hyphen',
      'not on the list: zz_log.new',
      'not on the list: zz_log.quoted',
      'not on the list: zz_log.two.dots',
      'on the list, but gone: zz_log.no_writer',
      ...NOT_WRITTEN_YET,
    ])
  })

  it('are not reported in a comment, or in a function that writes no event', () => {
    const found = writtenEvents(
      [
        planted('comment', `/* 'zz_log.comment' */ INSERT INTO audit_events DEFAULT VALUES;`),
        planted('no_event', `PERFORM 'zz_log.no_event';`),
      ].join('\n'),
    )
    expect(listMismatches(found, requiredEvents())).toEqual(NOT_WRITTEN_YET)
  })
})

/** Each function that reads the event log, and who gets the answer. */
const READS_LOG = {
  'private.pending_notice_rows': 'the functions of READS_PENDING_NOTICES',
  'public.finish_quiz_session': 'the student, for an own attempt',
  'public.get_vfr_rt_exam_results': 'the student, for an own attempt',
  'public.list_exam_sitting_removed_entries': 'an admin of the organisation',
  'public.list_invigilation_report_extensions': 'the staff of the exam session',
  'public.record_exam_sitting_notice': 'an admin of the organisation, only a number',
  'public.record_login': 'nobody: it looks for an own sign-in in the last 60 seconds',
}

/** Each function that calls the helper with event fields. All are for an admin of the organisation. */
const READS_PENDING_NOTICES = [
  'public.get_exam_sitting_summary',
  'public.get_pending_removal_notices',
  'public.list_exam_sitting_removed_entries',
]

const KNOWN_READERS = [
  ...Object.keys(READS_LOG).map((name) => `${name}: audit_events`),
  ...READS_PENDING_NOTICES.map((name) => `${name}: pending_notice_rows`),
]

/** One line for each function and name. The target of an INSERT is no read. */
const readers = (setup = '') =>
  linesOf(`${setup}${OWN}
SELECT own.name || ': ' || source FROM own
CROSS JOIN unnest(ARRAY['audit_events', 'pending_notice_rows']) source
WHERE regexp_replace(code, ${quoted(INSERTS_EVENT)}, '', 'gi') ~* source;`)

const viewsOnLog = (setup = '') =>
  linesOf(`${setup}
SELECT DISTINCT r.ev_class::regclass FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid
WHERE d.refobjid = 'public.audit_events'::regclass;`)

describe('functions that read the event log', () => {
  it('are exactly the listed ones', () => {
    expect(listMismatches(readers(), KNOWN_READERS)).toEqual([])
  })

  it('are reported when they are new or gone', () => {
    const found = readers(
      [
        planted('reads', 'PERFORM 1 FROM Audit_Events;'),
        planted('copies', 'INSERT INTO audit_events SELECT * FROM public.audit_events;'),
        planted('notices', 'PERFORM private.pending_notice_rows(NULL, NULL, true);'),
      ].join('\n'),
    )
    expect(listMismatches(found, [...KNOWN_READERS, 'private.zz_log_gone: audit_events'])).toEqual([
      'not on the list: private.zz_log_copies: audit_events',
      'not on the list: private.zz_log_notices: pending_notice_rows',
      'not on the list: private.zz_log_reads: audit_events',
      'on the list, but gone: private.zz_log_gone: audit_events',
    ])
  })

  it('are not reported when they only write events, or name the table in a comment', () => {
    const found = readers(
      [
        planted('inserts', 'insert into public.audit_events DEFAULT VALUES;'),
        planted('comment', '/* audit_events */ -- pending_notice_rows\n'),
      ].join('\n'),
    )
    expect(listMismatches(found, KNOWN_READERS)).toEqual([])
  })
})

describe('views on the event log', () => {
  it('do not exist', () => {
    expect(viewsOnLog()).toEqual([])
  })

  it('are reported', () => {
    const setup = `
CREATE VIEW private.zz_log_view AS SELECT a.id, a.metadata FROM public.audit_events a;
CREATE MATERIALIZED VIEW private.zz_log_matview AS SELECT count(*) FROM public.audit_events;
CREATE VIEW private.zz_log_other AS SELECT u.id FROM public.users u;`
    expect(viewsOnLog(setup)).toEqual(['private.zz_log_matview', 'private.zz_log_view'])
  })
})
