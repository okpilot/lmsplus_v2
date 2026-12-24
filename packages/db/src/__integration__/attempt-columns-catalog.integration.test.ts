import { describe, expect, it } from 'vitest'
import { linesOf } from './catalog-lines'

const FREEZE = 'trg_quiz_sessions_immutable_columns'
const FREEZE_FUNCTION = 'public.quiz_sessions_protect_immutable_columns()'

/**
 * The columns that a client role can write and that the trigger does not freeze. The bits of
 * `tgtype`: 1 is FOR EACH ROW, 2 is BEFORE, 16 is UPDATE. A trigger without a column list has an
 * empty `tgattr` and counts for no column.
 */
const unfrozenColumnsSql = (table: string) => `
SELECT a.attname FROM pg_attribute a
WHERE a.attrelid = '${table}'::regclass AND a.attnum > 0 AND NOT a.attisdropped
  AND (has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
    OR has_column_privilege('anon', a.attrelid, a.attnum, 'UPDATE'))
  AND NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = a.attrelid AND t.tgname = '${FREEZE}' AND t.tgenabled IN ('O', 'A')
      AND t.tgtype & 19 = 19 AND t.tgqual IS NULL
      AND t.tgfoid = '${FREEZE_FUNCTION}'::regprocedure
      AND a.attnum = ANY (t.tgattr));`

const rowTriggersSql = (table: string) => `
SELECT t.tgname FROM pg_trigger t
WHERE t.tgrelid = '${table}'::regclass AND NOT t.tgisinternal AND t.tgtype & 1 <> 0;`

/** An `UPDATE OF` trigger does not run when another BEFORE trigger changes its column. */
const ROW_TRIGGERS = [
  'trg_quiz_sessions_enforce_enrolment',
  'trg_quiz_sessions_enforce_enrolment_revive',
  FREEZE,
  'trg_stamp_last_active_on_session_complete',
]

const FROZEN = [
  'config',
  'created_at',
  'mode',
  'organization_id',
  'started_at',
  'student_id',
  'subject_id',
  'time_limit_seconds',
  'topic_id',
  'total_questions',
]

const COPY = 'private.zz_attempts'
const COPY_SQL = `
CREATE TABLE ${COPY} (LIKE public.quiz_sessions);
REVOKE ALL ON ${COPY} FROM PUBLIC, anon, authenticated;
GRANT UPDATE (${FROZEN.join(', ')}, deleted_at) ON ${COPY} TO authenticated;`

const freeze = ({
  time = 'BEFORE',
  columns = FROZEN,
  each = 'ROW',
  when = '',
  run = FREEZE_FUNCTION,
}) => `
CREATE TRIGGER ${FREEZE} ${time} UPDATE OF ${columns.join(', ')} ON ${COPY}
  FOR EACH ${each} ${when} EXECUTE FUNCTION ${run};`

describe('columns of an attempt that a client role can write', () => {
  it('are frozen by the trigger, the discard mark excepted', () => {
    expect(linesOf(unfrozenColumnsSql('public.quiz_sessions'))).toEqual(['deleted_at'])
  })

  it('are not reported on a copy with the same rights and trigger', () => {
    expect(linesOf(`${COPY_SQL}${freeze({})}${unfrozenColumnsSql(COPY)}`)).toEqual(['deleted_at'])
  })

  it.each([
    ['is absent', ''],
    ['is disabled', `${freeze({})} ALTER TABLE ${COPY} DISABLE TRIGGER ${FREEZE};`],
    [
      'runs on a replica only',
      `${freeze({})} ALTER TABLE ${COPY} ENABLE REPLICA TRIGGER ${FREEZE};`,
    ],
    ['has a condition', freeze({ when: 'WHEN (NEW.ended_at IS NULL)' })],
    ['runs after the change', freeze({ time: 'AFTER' })],
    ['runs one time for the statement', freeze({ each: 'STATEMENT' })],
    ['runs another function', freeze({ run: 'suppress_redundant_updates_trigger()' })],
  ])('are all reported when the trigger %s', (_case, trigger) => {
    expect(linesOf(`${COPY_SQL}${trigger}${unfrozenColumnsSql(COPY)}`)).toEqual(
      [...FROZEN, 'deleted_at'].sort(),
    )
  })

  it('are reported when the trigger misses one, or when a new one is writable', () => {
    const missed = freeze({ columns: FROZEN.filter((name) => name !== 'mode') })
    const added = `GRANT UPDATE (passed) ON ${COPY} TO authenticated;
      GRANT UPDATE (correct_count) ON ${COPY} TO anon;`

    expect(linesOf(`${COPY_SQL}${missed}${added}${unfrozenColumnsSql(COPY)}`)).toEqual([
      'correct_count',
      'deleted_at',
      'mode',
      'passed',
    ])
  })
})

describe('row triggers of the attempts', () => {
  it('are the known ones', () => {
    expect(linesOf(rowTriggersSql('public.quiz_sessions'))).toEqual(ROW_TRIGGERS)
  })

  it('are reported when a second one runs before the change', () => {
    const found = linesOf(`${COPY_SQL}${freeze({})}
CREATE TRIGGER zz_second BEFORE UPDATE ON ${COPY}
  FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();
CREATE TRIGGER zz_statement BEFORE UPDATE ON ${COPY}
  FOR EACH STATEMENT EXECUTE FUNCTION suppress_redundant_updates_trigger();
${rowTriggersSql(COPY)}`)

    expect(found).toEqual([FREEZE, 'zz_second'])
  })
})
