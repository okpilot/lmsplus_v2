import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFrom } = vi.hoisted(() => ({ mockFrom: vi.fn() }))
vi.mock('./supabase', () => ({
  getAdminClient: () => ({ from: mockFrom }),
  TEST_EMAIL: 'student@test.local',
}))

import {
  E2E_VOIDED_ATTEMPT_MARKER,
  removeVoidedAttempt,
  seedRightAnswer,
  seedVoidedAttempt,
} from './voided-attempt'

type Result = { data: unknown; error: { message: string } | null }

/** Any chain of builder calls resolves to `result`; `calls` records them. */
function chain(result: Result, calls: unknown[][] = []) {
  const proxy: unknown = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === 'then'
          ? (resolve: (r: Result) => unknown) => resolve(result)
          : (...args: unknown[]) => {
              calls.push([prop, ...args])
              return proxy
            },
    },
  )
  return proxy
}

const ok = (data: unknown): Result => ({ data, error: null })
const failed: Result = { data: null, error: { message: 'boom' } }
const STUDENT = ok({ id: 'stu-1', organization_id: 'org-1' })
const QUESTION = ok({ id: 'q-1', subject_id: 'sub-1' })

beforeEach(() => {
  vi.resetAllMocks()
})

describe('seedVoidedAttempt', () => {
  it('returns the session and question of a marked voided attempt', async () => {
    const insert: unknown[][] = []
    mockFrom
      .mockReturnValueOnce(chain(STUDENT))
      .mockReturnValueOnce(chain(QUESTION))
      .mockReturnValueOnce(chain(ok({ id: 'sess-1' }), insert))

    await expect(seedVoidedAttempt()).resolves.toEqual({ sessionId: 'sess-1', questionId: 'q-1' })
    expect(insert[0]?.[1]).toMatchObject({
      student_id: 'stu-1',
      voided_at: expect.any(String),
      end_reason_text: E2E_VOIDED_ATTEMPT_MARKER,
    })
  })

  it.each([
    ['student', [failed]],
    ['question', [STUDENT, failed]],
    ['session', [STUDENT, QUESTION, failed]],
  ])('throws and names the %s step when it fails', async (step, results) => {
    for (const r of results) mockFrom.mockReturnValueOnce(chain(r))

    await expect(seedVoidedAttempt()).rejects.toThrow(`${step}: boom`)
  })
})

describe('seedRightAnswer', () => {
  it('throws when the answer cannot be stored', async () => {
    mockFrom.mockReturnValue(chain(failed))

    await expect(seedRightAnswer({ sessionId: 's', questionId: 'q' })).rejects.toThrow(
      'answer: boom',
    )
  })
})

describe('removeVoidedAttempt', () => {
  it('soft-deletes the marked attempt', async () => {
    const calls: unknown[][] = []
    mockFrom.mockReturnValue(chain(ok([{ id: 'sess-1' }]), calls))

    await removeVoidedAttempt('sess-1')

    expect(calls).toEqual(
      expect.arrayContaining([
        ['update', { deleted_at: expect.any(String) }],
        ['eq', 'id', 'sess-1'],
        ['eq', 'end_reason_text', E2E_VOIDED_ATTEMPT_MARKER],
        ['is', 'deleted_at', null],
      ]),
    )
  })

  it('throws when the update fails', async () => {
    mockFrom.mockReturnValue(chain(failed))

    await expect(removeVoidedAttempt('sess-1')).rejects.toThrow('removeVoidedAttempt: boom')
  })

  it('throws when no row changes', async () => {
    mockFrom.mockReturnValue(chain(ok([])))

    await expect(removeVoidedAttempt('sess-1')).rejects.toThrow('sess-1 not soft-deleted')
  })
})
