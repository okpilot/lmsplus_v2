import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../_utils/claim-quiz-device', () => ({
  claimQuizDeviceBounded: vi.fn(() => new Promise(() => undefined)),
}))

import { answerInput } from '@/lib/test-support/answer-input'
import {
  _resetUnsavedAnswers,
  failedAnswers,
  settleAnswerSend,
  trackAnswerSend,
} from '../_utils/unsaved-answers'
import { useServerSessionBootstrap } from './use-server-session-bootstrap'

beforeEach(() => {
  localStorage.clear()
  _resetUnsavedAnswers()
})

describe('useServerSessionBootstrap — resume after a takeover', () => {
  it('forgets a failed save from before the takeover so Finish does not send it', () => {
    const input = answerInput({ questionId: 'q1', answer: { selectedOptionId: 'old' } })
    trackAnswerSend({ sessionId: 's1', questionId: 'q1', input })
    settleAnswerSend({ sessionId: 's1', questionId: 'q1', input, settled: false })
    expect(failedAnswers('s1')).toHaveLength(1)

    renderHook(() => useServerSessionBootstrap({ userId: 'u1', sessionId: 's1' }))

    expect(failedAnswers('s1')).toEqual([])
  })

  it('keeps failed saves of other sessions', () => {
    const input = answerInput({ questionId: 'q1', answer: { selectedOptionId: 'x' } })
    trackAnswerSend({ sessionId: 's2', questionId: 'q1', input })
    settleAnswerSend({ sessionId: 's2', questionId: 'q1', input, settled: false })

    renderHook(() => useServerSessionBootstrap({ userId: 'u1', sessionId: 's1' }))

    expect(failedAnswers('s2')).toEqual([{ questionId: 'q1', input }])
  })
})
