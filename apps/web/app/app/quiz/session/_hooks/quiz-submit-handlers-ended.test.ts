import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockRouter } from '@/lib/test-support/mock-router'
import type { DraftAnswer } from '../../types'

const { mockFinishQuizSession } = vi.hoisted(() => ({ mockFinishQuizSession: vi.fn() }))

vi.mock('../../actions/finish', () => ({
  finishQuizSession: (...a: unknown[]) => mockFinishQuizSession(...a),
}))
vi.mock('../../actions/saved-quiz', () => ({ saveQuizForLater: vi.fn() }))
vi.mock('../../actions/discard', () => ({ discardQuiz: vi.fn() }))
vi.mock('../_utils/quiz-device-id', () => ({ getQuizDeviceId: () => 'device-1' }))
vi.mock('../_utils/quiz-session-storage', () => ({ clearActiveSessionIfCurrent: vi.fn() }))
vi.mock('../_utils/progress-sync-saves', () => ({
  resendUnsavedAnswers: vi.fn().mockResolvedValue(true),
}))
vi.mock('../_utils/with-reconnect', () => ({ whenQueueIdle: () => Promise.resolve() }))

import { _resetRunnerExit } from '../_utils/runner-exit'
import { buildHandleSubmit } from './quiz-submit-handlers'

const SESSION_ID = '00000000-0000-4000-a000-000000000001'

beforeEach(() => {
  vi.clearAllMocks()
  _resetRunnerExit()
  mockFinishQuizSession.mockResolvedValue({ success: true })
})

describe('auto-submit on an already-ended internal exam session', () => {
  // 3.18 AC 29: finish-dialog countdown -> handleSubmit -> handleSubmitSession -> reportUrl
  it('replaces to the internal-exam report once and fires onSuccess when the finish replays', async () => {
    const router = createMockRouter()
    const setShowFinishDialog = vi.fn()
    const submitted = { current: false }
    const handleSubmit = buildHandleSubmit({
      userId: 'u1',
      sessionId: SESSION_ID,
      router,
      setPendingAction: vi.fn(),
      setError: vi.fn(),
      submitted,
      inFlight: { current: false },
      answersRef: { current: new Map<string, DraftAnswer>() },
      navFallbackTimer: { current: null },
      setShowFinishDialog,
      isExam: true,
      examMode: 'internal_exam',
    })
    await handleSubmit()
    expect(mockFinishQuizSession).toHaveBeenCalledTimes(1)
    expect(router.replace).toHaveBeenCalledTimes(1)
    expect(router.replace).toHaveBeenCalledWith(`/app/internal-exam/report?session=${SESSION_ID}`)
    expect(submitted.current).toBe(true)
    expect(setShowFinishDialog).toHaveBeenCalledWith(false)
  })
})
