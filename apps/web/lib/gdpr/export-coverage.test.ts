import { beforeEach, describe, expect, it, vi } from 'vitest'

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'
/** The one session of the user. The answers are read only when a session exists. */
const SESSION_ID = 'id-quiz_sessions'

type Read = { table: string; filters: Array<{ column: string; values: unknown[] }> }

const { mockCreateClient } = vi.hoisted(() => ({ mockCreateClient: vi.fn() }))

vi.mock('@repo/db/server', () => ({ createServerSupabaseClient: mockCreateClient }))

import { exportMyData } from '@/app/app/settings/gdpr-actions'
import { EXPORT_COVERAGE } from './export-coverage'

const coverage: Record<string, { file?: string; notInFile?: string; open?: number }> =
  EXPORT_COVERAGE

/** A table that the export reads by another column than a link to the user. */
const TABLE_READS: Record<string, { column: string; value: string }> = {
  users: { column: 'id', value: USER_ID },
  quiz_session_answers: { column: 'session_id', value: SESSION_ID },
}

/** The export reads the flags through a view of the table. */
function tableOf(source: string) {
  return source === 'active_flagged_questions' ? 'flagged_questions' : source
}

/** A client that keeps each read with its filters and gives one row, marked with that read. */
function recordingClient(reads: Read[]) {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }),
      getClaims: async () => ({
        data: {
          claims: { sub: USER_ID, role: 'authenticated', amr: [{ method: 'password' }] },
        },
        error: null,
      }),
    },
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      const read: Read = { table, filters: [] }
      reads.push(read)
      const row = {
        mark: read,
        id: `id-${table}`,
        question_id: 'question-1',
        flagged_at: '2026-01-01T00:00:00Z',
        voided_at: null,
      }
      // A real promise with the builder methods on it. `select` and `single` set the answer.
      function chain(data: unknown) {
        const query = Object.assign(Promise.resolve({ data, count: 1, error: null }), {
          eq(column: string, value: unknown) {
            read.filters.push({ column, values: [value] })
            return query
          },
          in(column: string, values: unknown[]) {
            read.filters.push({ column, values })
            return query
          },
          is: () => query,
          order: () => query,
          range: () => query,
          single: () => chain(row),
        })
        return query
      }
      return {
        select: (_columns: string, options?: { head?: boolean }) =>
          chain(options?.head ? null : [row]),
      }
    },
  }
}

async function runOwnExport() {
  const reads: Read[] = []
  mockCreateClient.mockResolvedValue(recordingClient(reads))
  const result = await exportMyData()
  if (!result.success) throw new Error(result.error)
  return { reads, payload: result.data }
}

/** True when the rows of this entry are read and are in the named part of the file. */
function isInFile(key: string, part: string, run: Awaited<ReturnType<typeof runOwnExport>>) {
  const [table = '', column] = key.split('.')
  const wanted = column ? { column, value: USER_ID } : TABLE_READS[table]
  if (!wanted) return false
  const matches = run.reads.filter(
    (read) =>
      tableOf(read.table) === table &&
      read.filters.some((f) => f.column === wanted.column && f.values.includes(wanted.value)),
  )
  const rows: unknown[] = [Object.entries(run.payload).find(([name]) => name === part)?.[1]].flat()
  return matches.some((read) =>
    rows.some((row) => (row as { mark?: Read } | undefined)?.mark === read),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('data export coverage of the links to a person', () => {
  it('holds in the named part of the file the rows of each entry that says it is in the file', async () => {
    const run = await runOwnExport()
    const listed = Object.entries(coverage).flatMap(([key, { file }]) =>
      file ? [{ key, file }] : [],
    )

    expect(listed.map(({ key }) => key)).toContain('quiz_sessions.student_id')
    expect(listed.filter(({ key, file }) => !isInFile(key, file, run)).map((e) => e.key)).toEqual(
      [],
    )
  })

  it('lists as in the file each link by which the export reads the user', async () => {
    const { reads } = await runOwnExport()
    const readByUser = reads.flatMap(({ table, filters }) =>
      filters
        .filter(({ values }) => values.includes(USER_ID))
        .map(({ column }) =>
          table === 'users' && column === 'id' ? 'users' : `${tableOf(table)}.${column}`,
        ),
    )

    expect(readByUser).toContain('users')
    expect(readByUser.filter((key) => !coverage[key]?.file)).toEqual([])
    expect(reads.filter(({ table }) => coverage[tableOf(table)]?.notInFile)).toEqual([])
  })

  it('leaves open exactly the known links', () => {
    const open = Object.entries(coverage)
      .filter(([, entry]) => entry.open !== undefined)
      .map(([key]) => key)

    expect(open.sort()).toEqual([
      'course_enrolments.deleted_by',
      'course_enrolments.enrolled_by',
      'easa_subjects.deleted_by',
      'easa_subtopics.deleted_by',
      'easa_topics.deleted_by',
      'exam_attempt_notes.deleted_by',
      'exam_attempt_notes.edited_by',
      'exam_sitting_candidates.deleted_by',
      'exam_sitting_entries.admitted_by',
      'exam_sitting_entries.deleted_by',
      'exam_sitting_entries.id_checked_by',
      'exam_sitting_incidents.deleted_by',
      'exam_sitting_incidents.edited_by',
      'exam_sittings.closed_by',
      'exam_sittings.created_by',
      'exam_sittings.deleted_by',
      'exam_sittings.invigilator_id',
      'exam_sittings.started_by',
      'internal_exam_codes.issued_by',
      'internal_exam_codes.student_id',
      'internal_exam_codes.voided_by',
      'organizations.deleted_by',
      'question_banks.created_by',
      'question_banks.deleted_by',
      'questions.created_by',
      'questions.deleted_by',
      'quiz_drafts.student_id',
      'student_group_members.added_by',
      'student_group_members.deleted_by',
      'student_groups.created_by',
      'student_groups.deleted_by',
      'user_identity_changes.changed_by',
      'user_identity_changes.deleted_by',
      'users.deleted_by',
    ])
  })
})
