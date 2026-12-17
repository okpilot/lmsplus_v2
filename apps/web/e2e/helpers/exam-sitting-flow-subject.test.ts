import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient, mockCleanupSyllabus } = vi.hoisted(() => ({
  mockGetAdminClient: vi.fn(),
  mockCleanupSyllabus: vi.fn(),
}))
vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))
vi.mock('./admin-supabase', () => ({
  getAdminClient: mockGetAdminClient,
  ADMIN_TEST_EMAIL: 'admin@lmsplus.local',
}))
vi.mock('./syllabus-cleanup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./syllabus-cleanup')>()),
  cleanupE2eSyllabus: mockCleanupSyllabus,
}))

import { cleanupFlowSubject, seedFlowSubject } from './exam-sitting-flow-subject'

type Call = { table: string; method: string; args: unknown[] }
type Spec = { rows?: unknown[]; error?: { message: string } }

const SUBJECT_ROW = {
  id: 'subj-1',
  code: 'E2E-ABC123',
  short: 'E2EFLW',
  name: 'E2E Flow Subject',
  course_id: 'course-1',
}
const DEFAULTS: Record<string, Spec> = {
  users: { rows: [{ id: 'admin-1', organization_id: 'org-1' }] },
  question_banks: { rows: [{ id: 'bank-1' }] },
  easa_subjects: { rows: [SUBJECT_ROW] },
  easa_topics: { rows: [{ id: 'topic-1' }] },
  easa_subtopics: { rows: [{ id: 'subtopic-1' }] },
  exam_configs: { rows: [{ id: 'cfg-1' }] },
}

/** Every chain on a table resolves to its rows (first row after single/maybeSingle) or its error. */
function fakeAdmin(over: Record<string, Spec> = {}) {
  const calls: Call[] = []
  const specs = { ...DEFAULTS, ...over }
  const chain = (table: string, used: string[]): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            return (r: (v: unknown) => void) => {
              const spec = specs[table] ?? {}
              const rows = spec.rows ?? [{ id: `${table}-1` }]
              const single = used.includes('single') || used.includes('maybeSingle')
              const data = single ? (rows[0] ?? null) : rows
              Promise.resolve({ data: spec.error ? null : data, error: spec.error ?? null }).then(r)
            }
          }
          return (...args: unknown[]) => {
            calls.push({ table, method: String(prop), args })
            return chain(table, [...used, String(prop)])
          }
        },
      },
    )
  mockGetAdminClient.mockReturnValue({ from: (t: string) => chain(t, []) })
  return calls
}

const on = (calls: Call[], table: string, method: string) =>
  calls.filter((c) => c.table === table && c.method === method)
const firstIndex = (calls: Call[], table: string, method: string) =>
  calls.findIndex((c) => c.table === table && c.method === method)

beforeEach(() => {
  vi.resetAllMocks()
  mockCleanupSyllabus.mockResolvedValue(0)
})

describe('seedFlowSubject', () => {
  it('creates a marked subject named "E2E Flow Subject" and returns it for the spec', async () => {
    const calls = fakeAdmin()
    await expect(seedFlowSubject()).resolves.toEqual({
      id: 'subj-1',
      short: 'E2EFLW',
      name: 'E2E Flow Subject',
      courseId: 'course-1',
    })
    const [subject] = on(calls, 'easa_subjects', 'insert')
    expect(subject?.args[0]).toEqual(
      expect.objectContaining({
        code: expect.stringMatching(/^E2E-[0-9A-F]{6}$/),
        name: 'E2E Flow Subject',
        short: 'E2EFLW',
        sort_order: 999,
      }),
    )
  })

  it('creates topic E2E-01 and subtopic E2E-01-01 under the new subject', async () => {
    const calls = fakeAdmin()
    await seedFlowSubject()
    expect(on(calls, 'easa_topics', 'insert')[0]?.args[0]).toEqual(
      expect.objectContaining({ subject_id: 'subj-1', code: 'E2E-01' }),
    )
    expect(on(calls, 'easa_subtopics', 'insert')[0]?.args[0]).toEqual(
      expect.objectContaining({ topic_id: 'topic-1', code: 'E2E-01-01' }),
    )
  })

  it('creates three active multiple-choice questions numbered E2E-FLOW-1..3 on the subtopic', async () => {
    const calls = fakeAdmin()
    await seedFlowSubject()
    const payload = on(calls, 'questions', 'insert').flatMap((c) => [c.args[0]].flat())
    expect(payload).toHaveLength(3)
    expect(payload.map((q) => (q as { question_number: string }).question_number).sort()).toEqual([
      'E2E-FLOW-1',
      'E2E-FLOW-2',
      'E2E-FLOW-3',
    ])
    for (const q of payload) {
      expect(q).toEqual(
        expect.objectContaining({
          status: 'active',
          subtopic_id: 'subtopic-1',
          topic_id: 'topic-1',
          subject_id: 'subj-1',
          bank_id: 'bank-1',
          organization_id: 'org-1',
          created_by: 'admin-1',
          correct_option_id: expect.any(String),
        }),
      )
    }
  })

  it('creates an enabled 3-question 3600 s pass-mark-75 config for the new subject only', async () => {
    const calls = fakeAdmin()
    await seedFlowSubject()
    expect(on(calls, 'exam_configs', 'insert')[0]?.args[0]).toEqual(
      expect.objectContaining({
        organization_id: 'org-1',
        subject_id: 'subj-1',
        enabled: true,
        total_questions: 3,
        time_limit_seconds: 3600,
        pass_mark: 75,
      }),
    )
    expect(on(calls, 'exam_configs', 'update')).toEqual([])
  })

  it('adds one topic-level distribution of 3 questions to the new config', async () => {
    const calls = fakeAdmin()
    await seedFlowSubject()
    const dist = on(calls, 'exam_config_distributions', 'insert').flatMap((c) => [c.args[0]].flat())
    expect(dist).toEqual([
      { exam_config_id: 'cfg-1', topic_id: 'topic-1', subtopic_id: null, question_count: 3 },
    ])
  })

  it('removes leftovers from an earlier killed run before it inserts anything', async () => {
    const calls = fakeAdmin()
    await seedFlowSubject()
    expect(mockCleanupSyllabus).toHaveBeenCalled()
    const firstRead = firstIndex(calls, 'easa_subjects', 'select')
    expect(firstRead).toBeGreaterThanOrEqual(0)
    expect(firstRead).toBeLessThan(firstIndex(calls, 'easa_subjects', 'insert'))
  })

  it('throws when the subject insert fails, without creating a config', async () => {
    const calls = fakeAdmin({
      easa_subjects: { rows: [], error: { message: 'dup code' } },
    })
    await expect(seedFlowSubject()).rejects.toThrow(/dup code/)
    expect(on(calls, 'exam_configs', 'insert')).toEqual([])
  })
})

describe('cleanupFlowSubject', () => {
  it('finds only the flow subject: marked code and its own name', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    expect(on(calls, 'easa_subjects', 'like').map((c) => c.args)).toContainEqual(['code', 'E2E-%'])
    expect(on(calls, 'easa_subjects', 'eq').map((c) => c.args)).toContainEqual([
      'name',
      'E2E Flow Subject',
    ])
  })

  it('hard-deletes the flow subject config, scoped to that subject', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    const del = firstIndex(calls, 'exam_configs', 'delete')
    expect(del).toBeGreaterThanOrEqual(0)
    const scope = calls.slice(del + 1).filter((c) => c.table === 'exam_configs')
    expect(
      scope.some(
        (c) => ['eq', 'in'].includes(c.method) && JSON.stringify(c.args).includes('subj-1'),
      ),
    ).toBe(true)
  })

  it('soft-deletes the E2E-FLOW questions instead of deleting them', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    expect(on(calls, 'questions', 'delete')).toEqual([])
    expect(on(calls, 'questions', 'update')[0]?.args[0]).toEqual({
      deleted_at: expect.any(String),
    })
    expect(on(calls, 'questions', 'like').map((c) => c.args)).toContainEqual([
      'question_number',
      'E2E-FLOW-%',
    ])
  })

  it('removes the config and questions before it soft-deletes the syllabus rows', async () => {
    const calls = fakeAdmin()
    let syllabusAt = -1
    mockCleanupSyllabus.mockImplementation(async () => {
      syllabusAt = calls.length
      return 0
    })
    await cleanupFlowSubject()
    expect(syllabusAt).toBeGreaterThan(firstIndex(calls, 'exam_configs', 'delete'))
    expect(syllabusAt).toBeGreaterThan(firstIndex(calls, 'questions', 'update'))
  })

  it('deletes no config when no flow subject exists', async () => {
    const calls = fakeAdmin({ easa_subjects: { rows: [] } })
    await cleanupFlowSubject()
    expect(on(calls, 'exam_configs', 'delete')).toEqual([])
    expect(on(calls, 'questions', 'update')).toHaveLength(1)
  })

  it('still soft-deletes questions and syllabus rows when the config delete fails, then throws', async () => {
    const calls = fakeAdmin({ exam_configs: { rows: [], error: { message: 'boom' } } })
    await expect(cleanupFlowSubject()).rejects.toThrow(/boom/)
    expect(on(calls, 'questions', 'update')).toHaveLength(1)
    expect(mockCleanupSyllabus).toHaveBeenCalledTimes(1)
  })
})
