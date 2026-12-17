import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRpc, mockFrom, mockClient } = vi.hoisted(() => {
  const mockRpc = vi.fn()
  const mockFrom = vi.fn()
  return { mockRpc, mockFrom, mockClient: { from: mockFrom, rpc: mockRpc } }
})

vi.mock('@repo/db/server', () => ({ createServerSupabaseClient: async () => mockClient }))
vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: async () => ({ id: '00000000-0000-4000-a000-000000000001', email: null }),
}))
vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: async () => ({ id: '00000000-0000-4000-a000-000000000001', email: null }),
}))
vi.mock('next/cache', () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }))
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }))

import { refresh } from 'next/cache'
import { checkAnswer } from './check-answer'
import { checkNonMcAnswer } from './check-non-mc-answer'
import { createComment, deleteComment, getComments } from './comments'
import { discardQuiz } from './discard'
import {
  deleteDraftAndRefresh,
  discardQuizAndRefresh,
  discardSavedQuizAndRefresh,
} from './discard-and-refresh'
import { deleteDraft } from './draft-delete'
import { endDiscovery } from './end-discovery'
import { fetchQuestionStats } from './fetch-stats'
import { finishQuizSession } from './finish'
import { getFlaggedIds, toggleFlag } from './flag'
import { fetchTopicsWithSubtopics, getFilteredCount } from './lookup'
import { claimQuizSession, saveQuizAnswer, saveQuizPosition } from './quiz-progress'
import { resumeQuizSession } from './resume'
import { resumeSavedQuizAndRefresh } from './resume-and-refresh'
import { saveBlockingQuizForLater } from './save-blocking-quiz'
import { discardSavedQuiz, resumeSavedQuiz, saveQuizForLater } from './saved-quiz'
import { startQuizSession } from './start'
import { startExamSession } from './start-exam'
import { startStudy } from './study'

const NUM_RUNS = 300
const UUID = '00000000-0000-4000-a000-000000000011'

const actions: Record<string, (raw: unknown) => Promise<unknown>> = {
  checkAnswer,
  checkNonMcAnswer,
  getComments,
  createComment,
  deleteComment,
  discardQuiz,
  discardQuizAndRefresh,
  discardSavedQuizAndRefresh,
  deleteDraft,
  deleteDraftAndRefresh,
  finishQuizSession,
  toggleFlag,
  getFlaggedIds,
  fetchTopicsWithSubtopics,
  getFilteredCount,
  saveQuizAnswer,
  saveQuizPosition,
  claimQuizSession,
  resumeSavedQuizAndRefresh,
  resumeQuizSession,
  saveBlockingQuizForLater,
  saveQuizForLater,
  resumeSavedQuiz,
  discardSavedQuiz,
  startQuizSession,
  startExamSession,
  startStudy,
}

// A valid payload plus, per field, values that must be rejected. One hostile field per case, so
// the action must reject it on that field alone. `strict` marks `.strict()` schemas, which also
// reject an extra key.
type Hostile = Record<string, fc.Arbitrary<unknown>>
type Spec = { valid: unknown; hostile?: Hostile; strict?: boolean }

const WRONG_TYPES = [null, 7, true, [], {}]
const wrongType = fc.constantFrom<unknown>(...WRONG_TYPES)
// An empty array is a valid list, so list fields take the wrong types without it.
const wrongTypeForList = fc.constantFrom<unknown>(null, 7, true, {}, 'x')
const badUuid = fc.oneof(
  wrongType,
  fc.constantFrom<unknown>('', UUID.slice(1), `${UUID}0`, UUID.replace('a', 'g'), 'not-a-uuid'),
  fc.string({ maxLength: 40 }).filter((s) => !/^[0-9a-f-]{36}$/i.test(s)),
)
const outOfRangeInt = (min: number, max: number) =>
  fc.constantFrom<unknown>(min - 1, max + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5', null)
const timeSpentMs = outOfRangeInt(0, 86_400_000)
const overLimitText = (max: number) =>
  fc.oneof(
    wrongType,
    fc.integer({ min: max + 1, max: max + 40 }).map((n) => 'x'.repeat(n)),
  )
const badEnum = fc.oneof(wrongType, fc.constantFrom<unknown>('', 'z', 'ALL', ['all']))
const badUuidList = fc.oneof(
  wrongTypeForList,
  fc.constant([UUID, 'not-a-uuid']),
  badUuid.map((v) => [v]),
)
const badFilters = fc.oneof(wrongTypeForList, fc.constant(['all', 'z']), fc.constant('all'))
const startHostile: Hostile = {
  subjectId: badUuid,
  topicIds: badUuidList,
  subtopicIds: badUuidList,
  count: outOfRangeInt(1, 500),
  filters: badFilters,
  calcMode: badEnum,
  imageMode: badEnum,
}
const startValid = {
  subjectId: UUID,
  topicIds: [UUID],
  subtopicIds: [UUID],
  count: 10,
  filters: ['all'],
  calcMode: 'all',
  imageMode: 'all',
}
const { count: _count, ...countValid } = startValid
const { count: _hostileCount, ...countHostile } = startHostile
const sessionOnly: Spec = {
  valid: { sessionId: UUID },
  hostile: { sessionId: badUuid },
  strict: true,
}
const sessionAndDevice: Spec = {
  valid: { sessionId: UUID, deviceId: UUID },
  hostile: { sessionId: badUuid, deviceId: badUuid },
  strict: true,
}
const draftOnly: Spec = { valid: { draftId: UUID }, hostile: { draftId: badUuid } }
const shortAnswer = {
  questionId: UUID,
  sessionId: UUID,
  responseText: 'engine failure',
  deviceId: UUID,
  timeSpentMs: 1000,
}
const hostileAnswer = fc.oneof(
  wrongType,
  fc.constantFrom<unknown>(
    { selectedOptionId: 'e' },
    { selectedOptionId: 'a', responseText: 'x' },
    { responseText: '' },
    { order: [] },
    { mapping: [] },
    { blankAnswers: [] },
  ),
  overLimitText(500).map((t) => ({ responseText: t })),
)

const specs: Record<string, Spec> = {
  checkAnswer: {
    valid: {
      questionId: UUID,
      selectedOptionId: 'a',
      sessionId: UUID,
      deviceId: UUID,
      timeSpentMs: 1000,
    },
    hostile: {
      questionId: badUuid,
      selectedOptionId: badEnum,
      sessionId: badUuid,
      deviceId: badUuid,
      timeSpentMs,
    },
  },
  checkNonMcAnswer: {
    valid: shortAnswer,
    hostile: {
      questionId: badUuid,
      sessionId: badUuid,
      responseText: fc.oneof(overLimitText(500), fc.constantFrom<unknown>('', '   ')),
      deviceId: badUuid,
      timeSpentMs,
    },
    strict: true,
  },
  getComments: { valid: { questionId: UUID }, hostile: { questionId: badUuid } },
  createComment: {
    valid: { questionId: UUID, body: 'hello' },
    hostile: { questionId: badUuid, body: fc.oneof(overLimitText(2000), fc.constant('')) },
  },
  deleteComment: { valid: { commentId: UUID }, hostile: { commentId: badUuid } },
  discardQuiz: { valid: { sessionId: UUID }, hostile: { sessionId: badUuid } },
  discardQuizAndRefresh: { valid: { sessionId: UUID }, hostile: { sessionId: badUuid } },
  discardSavedQuizAndRefresh: sessionOnly,
  deleteDraft: draftOnly,
  deleteDraftAndRefresh: draftOnly,
  finishQuizSession: sessionAndDevice,
  toggleFlag: {
    valid: { questionId: UUID, flagged: true },
    hostile: { questionId: badUuid, flagged: fc.constantFrom<unknown>(null, 7, 'true', [], {}) },
  },
  getFlaggedIds: { valid: { questionIds: [UUID] }, hostile: { questionIds: badUuidList } },
  fetchTopicsWithSubtopics: { valid: UUID },
  getFilteredCount: {
    valid: { ...countValid, questionType: 'multiple_choice' },
    hostile: { ...countHostile, questionType: badEnum },
  },
  saveQuizAnswer: {
    valid: {
      sessionId: UUID,
      questionId: UUID,
      deviceId: UUID,
      answer: { selectedOptionId: 'a' },
      timeSpentMs: 1000,
    },
    hostile: {
      sessionId: badUuid,
      questionId: badUuid,
      deviceId: badUuid,
      answer: hostileAnswer,
      timeSpentMs,
    },
    strict: true,
  },
  saveQuizPosition: {
    valid: {
      sessionId: UUID,
      deviceId: UUID,
      currentIndex: 0,
      pinnedQuestionIds: [UUID],
      leaving: { questionId: UUID, timeSpentMs: 1000 },
    },
    hostile: {
      sessionId: badUuid,
      deviceId: badUuid,
      currentIndex: outOfRangeInt(0, 499),
      pinnedQuestionIds: fc.oneof(
        badUuidList,
        fc.constant(Array.from({ length: 501 }, () => UUID)),
      ),
      leaving: fc.oneof(
        wrongType,
        fc.constantFrom<unknown>(
          { questionId: UUID },
          { questionId: UUID, timeSpentMs: 1000, extra: 1 },
          { questionId: 'not-a-uuid', timeSpentMs: 1000 },
        ),
        timeSpentMs.map((t) => ({ questionId: UUID, timeSpentMs: t })),
      ),
    },
    strict: true,
  },
  claimQuizSession: sessionAndDevice,
  resumeSavedQuizAndRefresh: sessionAndDevice,
  resumeQuizSession: draftOnly,
  saveBlockingQuizForLater: sessionAndDevice,
  saveQuizForLater: sessionAndDevice,
  resumeSavedQuiz: sessionAndDevice,
  discardSavedQuiz: sessionOnly,
  startQuizSession: { valid: startValid, hostile: startHostile },
  startExamSession: { valid: { subjectId: UUID }, hostile: { subjectId: badUuid } },
  startStudy: { valid: startValid, hostile: startHostile },
}

function hostilePayloads({ valid, hostile, strict }: Spec): fc.Arbitrary<unknown> {
  if (typeof valid !== 'object' || valid === null) return badUuid
  const record = valid as Record<string, unknown>
  const cases: fc.Arbitrary<unknown>[] = Object.entries(hostile ?? {}).map(([key, arb]) =>
    arb.map((v) => ({ ...record, [key]: v })),
  )
  if (strict) {
    const extraKey = fc.string({ minLength: 1, maxLength: 12 }).filter((k) => !(k in record))
    cases.push(fc.tuple(extraKey, fc.jsonValue()).map(([k, v]) => ({ ...record, [k]: v })))
  }
  return fc.oneof(...cases)
}

// Arbitrary JSON-like values. A plain object here never carries a valid uuid, so every case is invalid.
const invalidInput = fc.anything({ withNullPrototype: true, withBigInt: true, withDate: true })

// Failure shapes: `{ success: false }`, a count result carrying `error`, or the empty list a lookup returns.
function isFailure(result: unknown): boolean {
  if (Array.isArray(result)) return result.length === 0
  if (typeof result !== 'object' || result === null) return false
  const r = result as { success?: unknown; error?: unknown }
  return r.success === false || (r.success === undefined && typeof r.error === 'string')
}

describe.each(Object.entries(actions))('%s with arbitrary invalid input', (name, action) => {
  beforeEach(() => {
    mockRpc.mockReset()
    mockFrom.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('resolves to a failure result and never reaches the database', async () => {
    await fc.assert(
      fc.asyncProperty(invalidInput, async (raw) => {
        mockRpc.mockClear()
        mockFrom.mockClear()
        const result = await action(raw)
        const failed = isFailure(result)
        expect(failed).toBe(true)
        expect(mockRpc).not.toHaveBeenCalled()
        expect(mockFrom).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('reaches the database with a valid payload', async () => {
    await action(specs[name]?.valid).catch(() => undefined)
    expect(mockRpc.mock.calls.length + mockFrom.mock.calls.length).toBeGreaterThan(0)
  })

  it('rejects a valid payload with one hostile field and never reaches the database', async () => {
    await fc.assert(
      fc.asyncProperty(hostilePayloads(specs[name] as Spec), async (raw) => {
        mockRpc.mockClear()
        mockFrom.mockClear()
        const result = await action(raw)
        expect(isFailure(result)).toBe(true)
        expect(mockRpc).not.toHaveBeenCalled()
        expect(mockFrom).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('deleteDraftAndRefresh refresh', () => {
  beforeEach(() => {
    mockRpc.mockReset()
    mockFrom.mockReset()
    vi.mocked(refresh).mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('never refreshes after an invalid input', async () => {
    const spec = specs.deleteDraftAndRefresh as Spec
    await fc.assert(
      fc.asyncProperty(fc.oneof(invalidInput, hostilePayloads(spec)), async (raw) => {
        vi.mocked(refresh).mockClear()
        const result = await deleteDraftAndRefresh(raw)
        expect(result).toEqual({ success: false })
        expect(refresh).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('refreshes once after a delete that removed the draft', async () => {
    mockFrom.mockReturnValue({
      delete: () => ({
        eq: () => ({ eq: () => ({ select: async () => ({ data: [{ id: UUID }], error: null }) }) }),
      }),
    })
    expect(await deleteDraftAndRefresh({ draftId: UUID })).toEqual({ success: true })
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})

describe('endDiscovery with arbitrary input', () => {
  beforeEach(() => {
    mockRpc.mockReset()
    mockFrom.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  const USER_ID = '00000000-0000-4000-a000-000000000001'
  // Thenable chain that records every method call and resolves one affected row.
  const recordingChain = (calls: Array<[string, unknown[]]>): unknown => {
    const chain: unknown = new Proxy(
      {},
      {
        get: (_target, method) =>
          method === 'then'
            ? (resolve: (value: unknown) => void) => resolve({ data: [{ id: UUID }], error: null })
            : (...args: unknown[]) => {
                calls.push([String(method), args])
                return chain
              },
      },
    )
    return chain
  }
  const record = (extra: unknown): Record<string, unknown> =>
    typeof extra === 'object' && extra !== null && !Array.isArray(extra)
      ? (extra as Record<string, unknown>)
      : {}
  const badSession = fc.oneof(
    fc.record({ sessionId: badUuid }),
    fc
      .tuple(badUuid, fc.jsonValue())
      .map(([sessionId, extra]) => ({ ...record(extra), sessionId })),
  )
  const nonObject = fc.oneof(
    fc.constantFrom<unknown>(null, 7, true, 'x', ''),
    fc.array(fc.anything()),
    fc.bigInt(),
  )
  const reachesDb = fc.oneof(
    fc.constant(undefined),
    fc.constant({}),
    fc.dictionary(
      fc.string().filter((k) => k !== 'sessionId'),
      fc.jsonValue(),
    ),
    fc.constant({ sessionId: UUID }),
    fc
      .tuple(
        fc.string().filter((k) => k !== 'sessionId'),
        fc.jsonValue(),
      )
      .map(([k, v]) => ({ sessionId: UUID, [k]: v })),
  )

  it('rejects a present, invalid sessionId or a non-object and never reaches the database', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(badSession, nonObject), async (raw) => {
        mockRpc.mockClear()
        mockFrom.mockClear()
        expect(await endDiscovery(raw)).toEqual({ success: false, error: 'Invalid input' })
        expect(mockFrom).not.toHaveBeenCalled()
        expect(mockRpc).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('reaches the database for an absent or valid sessionId', async () => {
    await fc.assert(
      fc.asyncProperty(reachesDb, async (raw) => {
        mockFrom.mockClear()
        const calls: Array<[string, unknown[]]> = []
        mockFrom.mockReturnValue(recordingChain(calls))
        const result = await endDiscovery(raw)
        expect(mockFrom).toHaveBeenCalledWith('quiz_sessions')
        const eqs = calls.filter(([method]) => method === 'eq').map(([, args]) => args)
        expect(eqs).toContainEqual(['student_id', USER_ID])
        expect(eqs).toContainEqual(['mode', 'discovery'])
        const iss = calls.filter(([method]) => method === 'is').map(([, args]) => args)
        expect(iss).toContainEqual(['ended_at', null])
        expect(iss).toContainEqual(['deleted_at', null])
        const sessionId = (raw as { sessionId?: string } | undefined)?.sessionId
        if (sessionId) expect(eqs).toContainEqual(['id', sessionId])
        else expect(eqs.some(([column]) => column === 'id')).toBe(false)
        expect(result).toEqual({ success: true })
        const updates = calls.filter(([m]) => m === 'update').map(([, args]) => args)
        expect(updates).toContainEqual([
          expect.objectContaining({
            deleted_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
          }),
        ])
        expect(calls.some(([m]) => m === 'delete')).toBe(false)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('fetchQuestionStats with arbitrary input', () => {
  beforeEach(() => {
    mockRpc.mockReset()
    mockFrom.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('rejects an invalid id and never reaches the database', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(badUuid, invalidInput), async (raw) => {
        mockRpc.mockClear()
        mockFrom.mockClear()
        await expect(fetchQuestionStats(raw as string)).rejects.toThrow('Invalid input')
        expect(mockFrom).not.toHaveBeenCalled()
        expect(mockRpc).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('reaches the database for a valid id', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    await fetchQuestionStats(UUID).catch(() => undefined)
    expect(mockRpc).toHaveBeenCalledWith('get_live_internal_exam')
    expect(mockFrom).toHaveBeenCalledWith('counted_student_responses')
  })
})
