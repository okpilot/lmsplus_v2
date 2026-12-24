import { describe, expect, it } from 'vitest'
import { linesOf, linesOfEach, listMismatches } from './catalog-lines'

const NO_PRIMARY_KEY_SQL = `
SELECT c.relname FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p');`

/**
 * The tables from before R-MODEL-02. A line only goes away. A new line is for a link table with a
 * natural key only.
 */
const STANDARD_COLUMN_DIFFERENCES = [
  'course_enrolments.created_at: missing',
  'easa_subjects.created_at: missing',
  'easa_subtopics.created_at: missing',
  'easa_topics.created_at: missing',
  'exam_config_distributions.created_at: missing',
  'exam_sitting_candidates.created_at: missing',
  'exam_sitting_entries.created_at: missing',
  'flagged_questions.created_at: missing',
  'flagged_questions.id: missing',
  'fsrs_cards.created_at: missing',
  'internal_exam_codes.created_at: missing',
  'quiz_session_answers.created_at: missing',
  'quiz_session_progress.created_at: missing',
  'quiz_session_progress.id: missing',
  'student_group_members.created_at: missing',
  // The id comes from `auth.users`.
  'users.id: no default',
]

const STANDARD_COLUMNS_SQL = `
WITH found AS (
  SELECT c.relname, s.name, a.attnum, a.atttypid, a.attnotnull,
    pg_get_expr(d.adbin, d.adrelid) AS standard_value,
    EXISTS (SELECT FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p'
            AND k.conkey = ARRAY[a.attnum]) AS is_key
  FROM pg_class c CROSS JOIN (VALUES ('id'), ('created_at')) s(name)
  LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = s.name
  LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
), faults AS (
  SELECT relname, name, CASE
    WHEN attnum IS NULL THEN 'missing'
    WHEN name = 'id' THEN concat_ws(', ',
      CASE WHEN atttypid <> 'uuid'::regtype THEN 'not uuid' END,
      CASE WHEN NOT is_key THEN 'not the whole primary key' END,
      CASE WHEN standard_value IS NULL THEN 'no default' END)
    ELSE concat_ws(', ',
      CASE WHEN atttypid <> 'timestamptz'::regtype THEN 'not timestamptz' END,
      CASE WHEN NOT attnotnull THEN 'can be NULL' END,
      CASE WHEN standard_value IS DISTINCT FROM 'now()' THEN 'default is not now()' END)
    END AS fault
  FROM found
)
SELECT format('%s.%s: %s', relname, name, fault) FROM faults WHERE fault <> '';`

type KnownLink = { link: string; triggers?: [string, ...string[]] }

/** A link that triggers check names each of them. */
type TriggerLink = { link: string; triggers: [string, ...string[]] }

/** The links from before R-ORG-07. Closed: no new line. */
const KNOWN_LINKS: KnownLink[] = [
  'audit_events (actor_id) -> users',
  'course_enrolments (enrolled_by) -> users',
  'course_enrolments (user_id) -> users',
  'exam_attempt_notes (author_id) -> users',
  'exam_attempt_notes (edited_by) -> users',
  'exam_attempt_notes (session_id) -> quiz_sessions',
  'exam_attempt_notes (student_id) -> users',
  'exam_sitting_candidates (user_id) -> users',
  'exam_sitting_entries (admitted_by) -> users',
  'exam_sitting_entries (id_checked_by) -> users',
  'exam_sitting_entries (user_id) -> users',
  'exam_sitting_incidents (author_id) -> users',
  'exam_sitting_incidents (edited_by) -> users',
  'exam_sittings (closed_by) -> users',
  'exam_sittings (created_by) -> users',
  'exam_sittings (invigilator_id) -> users',
  'exam_sittings (started_by) -> users',
  'internal_exam_codes (consumed_session_id) -> quiz_sessions',
  'internal_exam_codes (issued_by) -> users',
  'internal_exam_codes (student_id) -> users',
  'internal_exam_codes (voided_by) -> users',
  'question_banks (created_by) -> users',
  'questions (bank_id) -> question_banks',
  'questions (created_by) -> users',
  'quiz_drafts (student_id) -> users',
  'quiz_sessions (student_id) -> users',
  'student_group_members (added_by) -> users',
  'student_group_members (user_id) -> users',
  'student_groups (created_by) -> users',
  'student_responses (question_id) -> questions',
  'student_responses (session_id) -> quiz_sessions',
  'student_responses (student_id) -> users',
].map((link) => ({ link }))

/** Newer than R-ORG-07; #2352 repairs them. */
const LINKS_TO_REPAIR: KnownLink[] = [
  { link: 'user_identity_changes (changed_by) -> users' },
  { link: 'user_identity_changes (user_id) -> users' },
]

/** A new link that triggers check, with the names of the triggers. */
const LINKS_WITH_TRIGGERS: TriggerLink[] = []

const LISTED_LINKS: KnownLink[] = [...KNOWN_LINKS, ...LINKS_TO_REPAIR, ...LINKS_WITH_TRIGGERS]

/** The links between two organisation tables that do not pair `organization_id` with itself. */
const OPEN_LINKS_SQL = `
WITH links AS (
  SELECT k.conrelid, k.confrelid,
    string_agg(own.attname, ', ' ORDER BY pair.position) AS columns,
    bool_or(own.attname = 'organization_id' AND target.attname = 'organization_id') AS in_one
  FROM pg_constraint k
  CROSS JOIN LATERAL unnest(k.conkey, k.confkey) WITH ORDINALITY pair(col, ref, position)
  JOIN pg_attribute own ON own.attrelid = k.conrelid AND own.attnum = pair.col
  JOIN pg_attribute target ON target.attrelid = k.confrelid AND target.attnum = pair.ref
  WHERE k.contype = 'f'
  GROUP BY k.oid, k.conrelid, k.confrelid
), organisation_tables AS (
  SELECT c.oid, c.relname FROM pg_class c
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
  WHERE c.relnamespace = 'public'::regnamespace
)
SELECT format('%s (%s) -> %s', child.relname, l.columns, parent.relname)
FROM links l JOIN organisation_tables child ON child.oid = l.conrelid
JOIN organisation_tables parent ON parent.oid = l.confrelid
WHERE NOT l.in_one AND l.columns <> 'deleted_by';`

/**
 * The triggers that check each written row in an ordinary session, one line for INSERT and one for
 * UPDATE. The bits of `tgtype`: 1 is FOR EACH ROW, 4 is INSERT, 16 is UPDATE. An `UPDATE OF` trigger
 * does not run when another BEFORE trigger changes its column.
 */
const ROW_TRIGGERS_SQL = `
SELECT format('%s.%s %s', c.relname, t.tgname, e.event)
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
JOIN (VALUES (4, 'INSERT'), (16, 'UPDATE')) e(bit, event) ON t.tgtype & e.bit <> 0
WHERE c.relnamespace = 'public'::regnamespace AND t.tgenabled IN ('O', 'A')
  AND t.tgtype & 1 <> 0 AND t.tgqual IS NULL
  AND (e.event = 'INSERT' OR t.tgattr::text = '');`

function triggerFaults(rowTriggers: string[], { link, triggers }: KnownLink): string[] {
  if (!triggers) return []
  const table = link.split(' ')[0]
  const runsOn = (trigger: string, event: string) =>
    rowTriggers.includes(`${table}.${trigger} ${event}`)
  const unfit = triggers.filter((name) => !runsOn(name, 'INSERT') && !runsOn(name, 'UPDATE'))
  if (unfit.length > 0) return unfit.map((name) => `${name} does not check each row: ${link}`)
  return ['INSERT', 'UPDATE']
    .filter((event) => !triggers.some((name) => runsOn(name, event)))
    .map((event) => `no trigger on ${event}: ${link}`)
}

const linkFaults = ([links, rowTriggers = []]: string[][], known: KnownLink[]) => [
  ...listMismatches(
    links,
    known.map((k) => k.link),
  ),
  ...known.flatMap((k) => triggerFaults(rowTriggers, k)),
]

describe('primary keys of the tables in public', () => {
  it('exist on every table', () => {
    expect(linesOf(NO_PRIMARY_KEY_SQL)).toEqual([])
  })

  it('are reported when a table or a partitioned table has none', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_tr_keyed (a int, b int, PRIMARY KEY (a, b));
CREATE TABLE public.zz_tr_no_key (id int);
CREATE TABLE public.zz_tr_unique_only (id int NOT NULL UNIQUE);
CREATE TABLE public.zz_tr_parted (id int) PARTITION BY LIST (id);
CREATE TABLE private.zz_tr_no_key (id int);
CREATE VIEW public.zz_tr_view AS SELECT 1 AS id;
${NO_PRIMARY_KEY_SQL}`)

    expect(lines).toEqual(['zz_tr_no_key', 'zz_tr_parted', 'zz_tr_unique_only'])
  })
})

describe('id and creation time of the tables in public', () => {
  it('have the standard form, or are a listed difference', () => {
    expect(listMismatches(linesOf(STANDARD_COLUMNS_SQL), STANDARD_COLUMN_DIFFERENCES)).toEqual([])
  })

  it('are reported for each difference, and when a listed one is gone', () => {
    const id = 'id uuid PRIMARY KEY DEFAULT gen_random_uuid()'
    const time = 'created_at timestamptz NOT NULL DEFAULT now()'
    const found = linesOf(`
CREATE TABLE public.zz_tr_standard (${id}, ${time});
CREATE TABLE public.zz_tr_missing (a int PRIMARY KEY);
CREATE TABLE public.zz_tr_dropped (${id}, ${time});
ALTER TABLE public.zz_tr_dropped DROP COLUMN created_at;
CREATE TABLE public.zz_tr_id_type (id text PRIMARY KEY DEFAULT 'a', ${time});
CREATE TABLE public.zz_tr_id_no_key (id uuid DEFAULT gen_random_uuid(), ${time});
CREATE TABLE public.zz_tr_id_part (id uuid DEFAULT gen_random_uuid(), a int, ${time},
  PRIMARY KEY (id, a));
CREATE TABLE public.zz_tr_id_no_default (id uuid PRIMARY KEY, ${time});
CREATE TABLE public.zz_tr_time_type (${id}, created_at timestamp NOT NULL DEFAULT now());
CREATE TABLE public.zz_tr_time_null (${id}, created_at timestamptz DEFAULT now());
CREATE TABLE public.zz_tr_time_no_default (${id}, created_at timestamptz NOT NULL);
CREATE TABLE public.zz_tr_time_fixed (${id},
  created_at timestamptz NOT NULL DEFAULT '2026-01-01 00:00:00+00');
CREATE TABLE public.zz_tr_time_shifted (${id},
  created_at timestamptz NOT NULL DEFAULT now() + interval '1 day');
CREATE TABLE public.zz_tr_columns_parted (id uuid, ${time}) PARTITION BY LIST (id);
CREATE VIEW public.zz_tr_columns_view AS SELECT 1 AS id;
CREATE TABLE private.zz_tr_columns (a int);
${STANDARD_COLUMNS_SQL}`)

    expect(
      listMismatches(found, [...STANDARD_COLUMN_DIFFERENCES, 'zz_tr_standard.id: missing']),
    ).toEqual([
      'not on the list: zz_tr_columns_parted.id: not the whole primary key, no default',
      'not on the list: zz_tr_dropped.created_at: missing',
      'not on the list: zz_tr_id_no_default.id: no default',
      'not on the list: zz_tr_id_no_key.id: not the whole primary key',
      'not on the list: zz_tr_id_part.id: not the whole primary key',
      'not on the list: zz_tr_id_type.id: not uuid',
      'not on the list: zz_tr_missing.created_at: missing',
      'not on the list: zz_tr_missing.id: missing',
      'not on the list: zz_tr_time_fixed.created_at: default is not now()',
      'not on the list: zz_tr_time_no_default.created_at: default is not now()',
      'not on the list: zz_tr_time_null.created_at: can be NULL',
      'not on the list: zz_tr_time_shifted.created_at: default is not now()',
      'not on the list: zz_tr_time_type.created_at: not timestamptz',
      'on the list, but gone: zz_tr_standard.id: missing',
    ])
  })
})

describe('links between two organisation tables', () => {
  it('stay inside one organisation by their key, or are a listed link', () => {
    expect(linkFaults(linesOfEach(OPEN_LINKS_SQL, ROW_TRIGGERS_SQL), LISTED_LINKS)).toEqual([])
  })

  it('are reported when the key does not pair the organisation, or when a listed one is gone', () => {
    const child = (name: string, columns: string, key: string, target: string) => `
CREATE TABLE public.zz_tr_${name} (organization_id uuid, ${columns},
  FOREIGN KEY (${key}) REFERENCES ${target});`
    const parent = 'public.zz_tr_parent'
    const found = linesOfEach(
      `
CREATE TABLE public.zz_tr_parent (id uuid PRIMARY KEY, organization_id uuid, home_id uuid,
  UNIQUE (id, organization_id), UNIQUE (organization_id, home_id), UNIQUE (id, home_id));
CREATE TABLE public.zz_tr_shared (id uuid PRIMARY KEY);
CREATE TABLE private.zz_tr_hidden (id uuid PRIMARY KEY, organization_id uuid);
${child('pair', 'a uuid', 'a, organization_id', `${parent} (id, organization_id)`)}
${child('to_shared', 'a uuid', 'a', 'public.zz_tr_shared (id)')}
${child('to_private', 'a uuid', 'a', 'private.zz_tr_hidden (id)')}
${child('deleted_by', 'deleted_by uuid', 'deleted_by', `${parent} (id)`)}
CREATE TABLE public.zz_tr_no_organisation (a uuid REFERENCES ${parent} (id));
${child('single', 'a uuid', 'a', `${parent} (id)`)}
${child('crossed', 'a uuid', 'organization_id, a', `${parent} (id, home_id)`)}
${child('swapped', 'a uuid', 'a, organization_id', `${parent} (organization_id, home_id)`)}
${child('deleted_by_pair', 'deleted_by uuid, a uuid', 'deleted_by, a', `${parent} (id, home_id)`)}
${child('pair_deleted_by', 'a uuid, deleted_by uuid', 'a, deleted_by', `${parent} (id, home_id)`)}
CREATE TABLE public.zz_tr_link_parted (organization_id uuid, a uuid REFERENCES ${parent} (id))
  PARTITION BY LIST (a);
${OPEN_LINKS_SQL}`,
      ROW_TRIGGERS_SQL,
    )

    expect(
      linkFaults(found, [...LISTED_LINKS, { link: 'zz_tr_removed (a) -> zz_tr_parent' }]),
    ).toEqual([
      'not on the list: zz_tr_crossed (organization_id, a) -> zz_tr_parent',
      'not on the list: zz_tr_deleted_by_pair (deleted_by, a) -> zz_tr_parent',
      'not on the list: zz_tr_link_parted (a) -> zz_tr_parent',
      'not on the list: zz_tr_pair_deleted_by (a, deleted_by) -> zz_tr_parent',
      'not on the list: zz_tr_single (a) -> zz_tr_parent',
      'not on the list: zz_tr_swapped (a, organization_id) -> zz_tr_parent',
      'on the list, but gone: zz_tr_removed (a) -> zz_tr_parent',
    ])
  })

  it('are reported when the triggers that a listed link names do not check each written row', () => {
    const names = [
      ...['both', 'always', 'split', 'off', 'replica', 'absent', 'elsewhere', 'schema'],
      ...['partly', 'insert_only', 'update_only', 'column_list', 'statement', 'when'],
    ]
    const child = (name: string) => `
CREATE TABLE public.zz_tr_link_${name} (organization_id uuid,
  a uuid REFERENCES public.zz_tr_trigger_parent (id));`
    const trigger = (name: string, event = 'INSERT OR UPDATE', each = 'ROW') => `
CREATE TRIGGER zz_tr_check_${name} BEFORE ${event} ON public.zz_tr_link_${name}
  FOR EACH ${each} EXECUTE FUNCTION suppress_redundant_updates_trigger();`
    const found = linesOfEach(
      `
CREATE TABLE public.zz_tr_trigger_parent (id uuid PRIMARY KEY, organization_id uuid);
${names.map(child).join('')}
${trigger('both')}
${trigger('always')}
ALTER TABLE public.zz_tr_link_always ENABLE ALWAYS TRIGGER zz_tr_check_always;
${trigger('split', 'INSERT')}
CREATE TRIGGER zz_tr_check_split_update BEFORE UPDATE ON public.zz_tr_link_split
  FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();
${trigger('off')}
ALTER TABLE public.zz_tr_link_off DISABLE TRIGGER zz_tr_check_off;
${trigger('replica')}
ALTER TABLE public.zz_tr_link_replica ENABLE REPLICA TRIGGER zz_tr_check_replica;
CREATE TRIGGER zz_tr_check_elsewhere BEFORE INSERT OR UPDATE ON public.zz_tr_link_both
  FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();
CREATE TABLE private.zz_tr_link_schema (a uuid);
CREATE TRIGGER zz_tr_check_schema BEFORE INSERT OR UPDATE ON private.zz_tr_link_schema
  FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();
${trigger('partly')}
${trigger('insert_only', 'INSERT')}
${trigger('update_only', 'UPDATE')}
${trigger('column_list', 'INSERT OR UPDATE OF a')}
${trigger('statement', 'INSERT OR UPDATE', 'STATEMENT')}
${trigger('when', 'INSERT OR UPDATE', 'ROW WHEN (NEW.a IS NOT NULL)')}
${OPEN_LINKS_SQL}`,
      ROW_TRIGGERS_SQL,
    )
    const second: Record<string, string[]> = {
      split: ['zz_tr_check_split_update'],
      partly: ['zz_tr_check_gone'],
    }
    const listed = names.map(
      (name): TriggerLink => ({
        link: `zz_tr_link_${name} (a) -> zz_tr_trigger_parent`,
        triggers: [`zz_tr_check_${name}`, ...(second[name] ?? [])],
      }),
    )

    expect(linkFaults(found, [...LISTED_LINKS, ...listed])).toEqual([
      'zz_tr_check_off does not check each row: zz_tr_link_off (a) -> zz_tr_trigger_parent',
      'zz_tr_check_replica does not check each row: zz_tr_link_replica (a) -> zz_tr_trigger_parent',
      'zz_tr_check_absent does not check each row: zz_tr_link_absent (a) -> zz_tr_trigger_parent',
      'zz_tr_check_elsewhere does not check each row: zz_tr_link_elsewhere (a) -> zz_tr_trigger_parent',
      'zz_tr_check_schema does not check each row: zz_tr_link_schema (a) -> zz_tr_trigger_parent',
      'zz_tr_check_gone does not check each row: zz_tr_link_partly (a) -> zz_tr_trigger_parent',
      'no trigger on UPDATE: zz_tr_link_insert_only (a) -> zz_tr_trigger_parent',
      'no trigger on INSERT: zz_tr_link_update_only (a) -> zz_tr_trigger_parent',
      'no trigger on UPDATE: zz_tr_link_column_list (a) -> zz_tr_trigger_parent',
      'zz_tr_check_statement does not check each row: zz_tr_link_statement (a) -> zz_tr_trigger_parent',
      'zz_tr_check_when does not check each row: zz_tr_link_when (a) -> zz_tr_trigger_parent',
    ])
  })
})
