import { describe, expect, it } from 'vitest'
import { psql } from './psql'

const KNOWN_TABLES = [
  // Append-only (R-REC-03).
  'public.audit_events misses deleted_at, deleted_by',
  'public.quiz_session_answers misses deleted_at, deleted_by',
  'public.student_responses misses deleted_at, deleted_by',
  'public.user_consents misses deleted_at, deleted_by',
  // Listed for a real delete (R-REC-02).
  'public.exam_config_distributions misses deleted_at, deleted_by',
  'public.quiz_drafts misses deleted_at, deleted_by',
  // Old, and nothing removes a row. A line only goes away.
  'public.courses misses deleted_at, deleted_by',
  'public.fsrs_cards misses deleted_at, deleted_by',
  'public.quiz_session_progress misses deleted_at, deleted_by',
  // Old, with only deleted_at. A line only goes away (Decision 372).
  'public.exam_configs misses deleted_by',
  'public.flagged_questions misses deleted_by',
  'public.internal_exam_codes misses deleted_by',
  'public.question_comments misses deleted_by',
  'public.quiz_sessions misses deleted_by',
]

const MISSING_COLUMNS_SQL = `
SELECT format('%s.%s misses %s', c.relnamespace::regnamespace, c.relname,
              string_agg(needed.name, ', ' ORDER BY needed.name)) COLLATE "C"
FROM pg_class c
CROSS JOIN (VALUES ('deleted_at'), ('deleted_by')) needed(name)
WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (
    SELECT FROM pg_attribute a
    WHERE a.attrelid = c.oid AND a.attname = needed.name AND a.attnum > 0 AND NOT a.attisdropped
  )
GROUP BY c.oid, c.relnamespace, c.relname
ORDER BY 1;`

const CONTROLS_SQL = `
CREATE TABLE private.zz_none (id int);
CREATE TABLE private.zz_only_at (deleted_at timestamptz);
CREATE TABLE private.zz_only_by (deleted_by uuid);
CREATE TABLE private.zz_both (deleted_at timestamptz, deleted_by uuid);
CREATE TABLE private.zz_parts (id int) PARTITION BY LIST (id);`

function linesFrom(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(`catalog query failed: ${err}`)
  return out.split('\n').filter(Boolean)
}

describe('tables that cannot record when a row was deleted and by whom', () => {
  it('are all on the list with a reason', () => {
    expect(linesFrom(MISSING_COLUMNS_SQL)).toEqual([...KNOWN_TABLES].sort())
  })

  it('are reported with the missing columns when they are new, and a table with both columns is not', () => {
    const lines = linesFrom(`
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
${CONTROLS_SQL}
${MISSING_COLUMNS_SQL}
ROLLBACK;`)
    expect(lines.filter((line) => line.includes('zz_'))).toEqual([
      'private.zz_none misses deleted_at, deleted_by',
      'private.zz_only_at misses deleted_by',
      'private.zz_only_by misses deleted_at',
      'private.zz_parts misses deleted_at, deleted_by',
    ])
  })
})
