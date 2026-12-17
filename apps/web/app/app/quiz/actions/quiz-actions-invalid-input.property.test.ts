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

import { checkAnswer } from './check-answer'
import { checkNonMcAnswer } from './check-non-mc-answer'
import { createComment, deleteComment, getComments } from './comments'
import { discardQuiz } from './discard'
import { discardQuizAndRefresh, discardSavedQuizAndRefresh } from './discard-and-refresh'
import { deleteDraft } from './draft-delete'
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

// Arbitrary JSON-like values. A plain object here never carries a valid uuid, so every case is invalid.
const invalidInput = fc.anything({ withNullPrototype: true, withBigInt: true, withDate: true })

// Failure shapes: `{ success: false }`, a count result carrying `error`, or the empty list a lookup returns.
function isFailure(result: unknown): boolean {
  if (Array.isArray(result)) return result.length === 0
  if (typeof result !== 'object' || result === null) return false
  const r = result as { success?: unknown; error?: unknown }
  return r.success === false || (r.success === undefined && typeof r.error === 'string')
}

describe.each(Object.entries(actions))('%s with arbitrary invalid input', (_name, action) => {
  beforeEach(() => {
    mockRpc.mockReset()
    mockFrom.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('resolves to a failure result and never reaches the database', async () => {
    await fc.assert(
      fc.asyncProperty(invalidInput, async (raw) => {
        const result = await action(raw)
        const failed = isFailure(result)
        expect(failed).toBe(true)
        expect(mockRpc).not.toHaveBeenCalled()
        expect(mockFrom).not.toHaveBeenCalled()
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
