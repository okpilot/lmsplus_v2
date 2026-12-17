import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient } = vi.hoisted(() => ({ mockGetAdminClient: vi.fn() }))
vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))
vi.mock('./admin-supabase', () => ({
  getAdminClient: mockGetAdminClient,
  ADMIN_TEST_EMAIL: 'admin@lmsplus.local',
}))

import * as seedModule from './exam-sitting-flow-seed'
import {
  adminIds,
  readSittingCodes,
  runCleanupSteps,
  seedEnrolledStudents,
} from './exam-sitting-flow-seed'

type Call = { table: string; method: string; args: unknown[] }
type Result = { data: unknown; error: { message: string } | null }

/** A Supabase fake whose every chain resolves to the next queued result for its table. */
function fakeAdmin(queues: Record<string, Result[]>) {
  const calls: Call[] = []
  let n = 0
  const chain = (table: string, result: Result): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            return (r: (v: unknown) => void) => Promise.resolve(result).then(r)
          }
          return (...args: unknown[]) => {
            calls.push({ table, method: String(prop), args })
            return chain(table, result)
          }
        },
      },
    )
  mockGetAdminClient.mockReturnValue({
    from: (t: string) => chain(t, queues[t]?.shift() ?? { data: [], error: null }),
    auth: {
      admin: { createUser: async () => ({ data: { user: { id: `u-${++n}` } }, error: null }) },
    },
  })
  return calls
}

const ADMIN_ROW: Result = { data: { id: 'admin-1', organization_id: 'org-1' }, error: null }

beforeEach(() => {
  vi.resetAllMocks()
})

describe('seedEnrolledStudents', () => {
  it('creates e2e-sit- students and enrols each in the course', async () => {
    const calls = fakeAdmin({
      users: [ADMIN_ROW],
      course_enrolments: [
        { data: null, error: null },
        { data: { id: 'en-1' }, error: null },
        { data: null, error: null },
        { data: { id: 'en-2' }, error: null },
      ],
    })
    const out = await seedEnrolledStudents(['Bea', 'Cy'], 'course-1')
    expect(out).toEqual([
      { name: 'Bea', userId: 'u-1' },
      { name: 'Cy', userId: 'u-2' },
    ])
    const inserts = calls.filter((c) => c.method === 'insert')
    const enrolled = inserts.filter((c) => c.table === 'course_enrolments').map((c) => c.args[0])
    expect(enrolled).toEqual([
      expect.objectContaining({ user_id: 'u-1', course_id: 'course-1', organization_id: 'org-1' }),
      expect.objectContaining({ user_id: 'u-2', course_id: 'course-1', organization_id: 'org-1' }),
    ])
    const users = inserts
      .filter((c) => c.table === 'users')
      .map((c) => c.args[0] as { email: string })
    expect(users).toHaveLength(2)
    expect(users.every((u) => u.email.startsWith('e2e-sit-'))).toBe(true)
  })

  it('names this helper in the error when the admin lookup fails', async () => {
    fakeAdmin({ users: [{ data: null, error: { message: 'no admin' } }] })
    await expect(seedEnrolledStudents(['Bea'], 'course-1')).rejects.toThrow(
      'exam-sitting-flow-seed admin lookup: no admin',
    )
  })
})

describe('adminIds', () => {
  it('looks the admin up by the shared admin email among live users', async () => {
    const calls = fakeAdmin({ users: [ADMIN_ROW] })
    await expect(adminIds(mockGetAdminClient())).resolves.toEqual({
      adminId: 'admin-1',
      orgId: 'org-1',
    })
    expect(calls).toContainEqual({
      table: 'users',
      method: 'eq',
      args: ['email', 'admin@lmsplus.local'],
    })
    expect(calls).toContainEqual({ table: 'users', method: 'is', args: ['deleted_at', null] })
  })
})

describe('readSittingCodes', () => {
  it('scopes the entries read and the codes read to the admin organisation', async () => {
    const calls = fakeAdmin({
      users: [ADMIN_ROW],
      exam_sitting_entries: [{ data: [{ id: 'e1' }], error: null }],
      internal_exam_codes: [{ data: [], error: null }],
    })
    await readSittingCodes('s1')
    const org = ['organization_id', 'org-1']
    expect(calls).toContainEqual({ table: 'exam_sitting_entries', method: 'eq', args: org })
    expect(calls).toContainEqual({ table: 'internal_exam_codes', method: 'eq', args: org })
  })

  it('returns no codes for a sitting without entries', async () => {
    fakeAdmin({ users: [ADMIN_ROW], exam_sitting_entries: [{ data: [], error: null }] })
    await expect(readSittingCodes('s1')).resolves.toEqual([])
  })

  it('maps each code with its voided state and reason', async () => {
    fakeAdmin({
      users: [ADMIN_ROW],
      exam_sitting_entries: [{ data: [{ id: 'e1' }], error: null }],
      internal_exam_codes: [
        {
          data: [
            { code: 'AAAA2222', student_id: 'u1', voided_at: null, void_reason: null },
            { code: 'BBBB3333', student_id: 'u2', voided_at: '2026-11-19', void_reason: 'absent' },
          ],
          error: null,
        },
      ],
    })
    await expect(readSittingCodes('s1')).resolves.toEqual([
      { code: 'AAAA2222', userId: 'u1', voided: false, voidReason: null },
      { code: 'BBBB3333', userId: 'u2', voided: true, voidReason: 'absent' },
    ])
  })
})

describe('runCleanupSteps', () => {
  it('runs every step and reports all failures together', async () => {
    const later = vi.fn().mockResolvedValue(undefined)
    await expect(
      runCleanupSteps([
        async () => {
          throw new Error('first')
        },
        later,
        async () => {
          throw new Error('third')
        },
      ]),
    ).rejects.toThrow('afterEach: first; third')
    expect(later).toHaveBeenCalled()
  })

  it('resolves when every step succeeds', async () => {
    await expect(runCleanupSteps([async () => {}])).resolves.toBeUndefined()
  })
})

describe('shared exam timer helpers', () => {
  // Names are joined so a repo-wide grep for the removed helpers finds nothing.
  const removed = [
    ['widen', 'ExamTimer'],
    ['restore', 'ExamTimer'],
    ['find', 'Subject'],
  ].map((parts) => parts.join(''))

  it.each(removed)('no longer exports %s, so no spec can mutate the shared MET config', (name) => {
    expect(Object.keys(seedModule)).not.toContain(name)
    expect(Object.keys(seedModule)).toContain('runCleanupSteps')
  })
})
