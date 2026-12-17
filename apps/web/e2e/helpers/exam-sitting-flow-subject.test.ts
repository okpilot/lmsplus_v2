import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient } = vi.hoisted(() => ({ mockGetAdminClient: vi.fn() }))
vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))
vi.mock('./admin-supabase', () => ({
  getAdminClient: mockGetAdminClient,
  ADMIN_TEST_EMAIL: 'admin@lmsplus.local',
}))

import { cleanupFlowSubject, seedFlowSubject } from './exam-sitting-flow-subject'

type Call = { table: string; method: string; args: unknown[]; chain: number }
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
  let chains = 0
  const chain = (table: string, used: string[], id: number): unknown =>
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
            calls.push({ table, method: String(prop), args, chain: id })
            return chain(table, [...used, String(prop)], id)
          }
        },
      },
    )
  mockGetAdminClient.mockReturnValue({ from: (t: string) => chain(t, [], chains++) })
  return calls
}

const on = (calls: Call[], table: string, method: string) =>
  calls.filter((c) => c.table === table && c.method === method)
const firstIndex = (calls: Call[], table: string, method: string) =>
  calls.findIndex((c) => c.table === table && c.method === method)

beforeEach(() => {
  vi.resetAllMocks()
})

/** Chain ids of the calls to `table.method`, in call order. */
const chainsOf = (calls: Call[], table: string, method: string) => [
  ...new Set(on(calls, table, method).map((c) => c.chain)),
]
const withChain = (calls: Call[], chain: number) => calls.filter((c) => c.chain === chain)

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

  it('looks the flow subject up without a deleted_at filter, so a soft-deleted one is still found', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    const lookups = chainsOf(calls, 'easa_subjects', 'select')
    expect(lookups.length).toBeGreaterThan(0)
    for (const id of lookups) {
      expect(withChain(calls, id).filter((c) => c.method === 'is')).toEqual([])
    }
  })

  it('removes the config and questions before it soft-deletes subtopics, topics and the subject', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    const at = (table: string, method: string) => firstIndex(calls, table, method)
    expect(at('exam_configs', 'delete')).toBeLessThan(at('questions', 'update'))
    expect(at('questions', 'update')).toBeLessThan(at('easa_subtopics', 'update'))
    expect(at('easa_subtopics', 'update')).toBeLessThan(at('easa_topics', 'update'))
    expect(at('easa_topics', 'update')).toBeLessThan(at('easa_subjects', 'update'))
  })

  it('soft-deletes only the flow subject rows, by id lists and live rows only', async () => {
    const calls = fakeAdmin()
    await cleanupFlowSubject()
    const scope = (table: string, column: string, ids: string[]) => {
      const [chain] = chainsOf(calls, table, 'update')
      expect(chain).toBeDefined()
      const mine = withChain(calls, chain as number)
      expect(mine.find((c) => c.method === 'update')?.args[0]).toEqual({
        deleted_at: expect.any(String),
      })
      expect(mine.find((c) => c.method === 'in')?.args).toEqual([column, ids])
      expect(mine.find((c) => c.method === 'is')?.args).toEqual(['deleted_at', null])
      expect(mine.filter((c) => c.method === 'like')).toEqual([])
    }
    scope('easa_subtopics', 'topic_id', ['topic-1'])
    scope('easa_topics', 'subject_id', ['subj-1'])
    scope('easa_subjects', 'id', ['subj-1'])
  })

  it('deletes no config and touches no syllabus row when no flow subject exists', async () => {
    const calls = fakeAdmin({ easa_subjects: { rows: [] } })
    await cleanupFlowSubject()
    expect(on(calls, 'exam_configs', 'delete')).toEqual([])
    expect(on(calls, 'questions', 'update')).toHaveLength(1)
    for (const table of ['easa_subtopics', 'easa_topics', 'easa_subjects']) {
      expect(on(calls, table, 'update')).toEqual([])
    }
  })

  it('skips the subtopic update when the subject has no live topics', async () => {
    const calls = fakeAdmin({ easa_topics: { rows: [] } })
    await cleanupFlowSubject()
    expect(on(calls, 'easa_subtopics', 'update')).toEqual([])
    expect(on(calls, 'easa_topics', 'update')).toHaveLength(1)
    expect(on(calls, 'easa_subjects', 'update')).toHaveLength(1)
  })

  it('still soft-deletes questions and the subject when the config delete fails, then throws', async () => {
    const calls = fakeAdmin({ exam_configs: { rows: [], error: { message: 'boom' } } })
    await expect(cleanupFlowSubject()).rejects.toThrow(/boom/)
    expect(on(calls, 'questions', 'update')).toHaveLength(1)
    expect(on(calls, 'easa_subjects', 'update')).toHaveLength(1)
  })

  it('stops the syllabus step at its first error and throws it', async () => {
    const calls = fakeAdmin({ easa_subtopics: { rows: [], error: { message: 'sub fail' } } })
    await expect(cleanupFlowSubject()).rejects.toThrow(/sub fail/)
    expect(on(calls, 'easa_topics', 'update')).toEqual([])
    expect(on(calls, 'easa_subjects', 'update')).toEqual([])
  })
})
