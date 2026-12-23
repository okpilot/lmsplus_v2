import { describe, expect, it } from 'vitest'
import { psql } from './psql'

/** The columns that hold the correct answer, or let a reader work it out (R-ASSESS-02). */
const KEY_COLUMNS = [
  'canonical_answer',
  'accepted_synonyms',
  'dialog_template',
  'blanks_config',
  'correct_option_id',
  'ordering_items',
  'diagram_config',
]

/** Not an answer key. This list does not say who can read the column. */
const OTHER_COLUMNS = [
  'id',
  'organization_id',
  'bank_id',
  'subject_id',
  'topic_id',
  'subtopic_id',
  'lo_reference',
  'question_text',
  'question_image_url',
  'options',
  'explanation_text',
  'explanation_image_url',
  'difficulty',
  'status',
  'version',
  'created_by',
  'deleted_at',
  'deleted_by',
  'created_at',
  'updated_at',
  'question_number',
  'question_type',
  'has_calculations',
]

const CLIENT_ROLES = ['anon', 'authenticated']

const textArray = (values: string[]) => `ARRAY[${values.map((v) => `'${v}'`).join(', ')}]::text[]`

/** `has_column_privilege` also counts a grant to PUBLIC and a grant on the whole table. */
const readableKeysSql = (table: string) => `
SELECT format('%s can read %s', r.role, a.attname)
FROM pg_attribute a CROSS JOIN unnest(${textArray(CLIENT_ROLES)}) r(role)
WHERE a.attrelid = '${table}'::regclass AND a.attnum > 0 AND NOT a.attisdropped
  AND a.attname = ANY (${textArray(KEY_COLUMNS)})
  AND has_column_privilege(r.role, a.attrelid, a.attnum, 'SELECT');`

const listMismatchesSql = (table: string) => `
SELECT CASE WHEN l.name IS NULL
         THEN format('%s: decide: is it an answer key?', a.attname)
         ELSE format('%s: on a list, but not in the table', l.name) END
FROM (SELECT attname::text FROM pg_attribute
      WHERE attrelid = '${table}'::regclass AND attnum > 0 AND NOT attisdropped) a
FULL JOIN unnest(${textArray([...KEY_COLUMNS, ...OTHER_COLUMNS])}) l(name) ON l.name = a.attname
WHERE a.attname IS NULL OR l.name IS NULL;`

const SEPARATOR = '=== next ==='

/** Runs the SQL texts in one transaction, takes it back, and gives the sorted lines of each text. */
function linesOfEach(...sqlTexts: string[]): string[][] {
  const { out, err } = psql(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${sqlTexts.join(`\nSELECT '${SEPARATOR}';\n`)}
ROLLBACK;`)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split(SEPARATOR).map((part) => part.split('\n').filter(Boolean).sort())
}

describe('answer key columns of questions', () => {
  it('cannot be read by a visitor or a signed-in user', () => {
    expect(linesOfEach(readableKeysSql('public.questions'))).toEqual([[]])
  })

  it('are told apart from the other columns: each column is on one list and each listed column exists', () => {
    expect(linesOfEach(listMismatchesSql('public.questions'))).toEqual([[]])
    expect(KEY_COLUMNS.filter((name) => OTHER_COLUMNS.includes(name))).toEqual([])
  })

  it('are reported when a client role can read one, a new column is on no list or a listed column is gone', () => {
    const copy = 'private.zz_questions'
    const [
      closedKeys,
      closedLists,
      columnGrantKeys,
      newColumnLists,
      tableGrantKeys,
      droppedColumnLists,
    ] = linesOfEach(
      `CREATE TABLE ${copy} (LIKE public.questions);
       REVOKE ALL ON ${copy} FROM PUBLIC, anon, authenticated;
       GRANT SELECT (id, question_text) ON ${copy} TO authenticated;
       ${readableKeysSql(copy)}`,
      listMismatchesSql(copy),
      `GRANT SELECT (correct_option_id) ON ${copy} TO authenticated;
       GRANT SELECT (ordering_items) ON ${copy} TO PUBLIC;
       ALTER TABLE ${copy} ADD COLUMN zz_new_key text;
       ${readableKeysSql(copy)}`,
      listMismatchesSql(copy),
      `GRANT SELECT ON ${copy} TO anon;
       ${readableKeysSql(copy)}`,
      `ALTER TABLE ${copy} DROP COLUMN diagram_config;
       ${listMismatchesSql(copy)}`,
    )

    expect(closedKeys).toEqual([])
    expect(closedLists).toEqual([])
    expect(columnGrantKeys).toEqual([
      'anon can read ordering_items',
      'authenticated can read correct_option_id',
      'authenticated can read ordering_items',
    ])
    expect(newColumnLists).toEqual(['zz_new_key: decide: is it an answer key?'])
    expect(tableGrantKeys).toEqual([
      'anon can read accepted_synonyms',
      'anon can read blanks_config',
      'anon can read canonical_answer',
      'anon can read correct_option_id',
      'anon can read diagram_config',
      'anon can read dialog_template',
      'anon can read ordering_items',
      'authenticated can read correct_option_id',
      'authenticated can read ordering_items',
    ])
    expect(droppedColumnLists).toEqual([
      'diagram_config: on a list, but not in the table',
      'zz_new_key: decide: is it an answer key?',
    ])
  })
})
