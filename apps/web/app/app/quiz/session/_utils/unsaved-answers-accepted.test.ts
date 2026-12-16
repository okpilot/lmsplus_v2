import { beforeEach, describe, expect, it } from 'vitest'
import {
  _resetUnsavedAnswers,
  blockingAnswers,
  clearUnsavedAnswers,
  failedAnswers,
  settleAnswerSend,
  trackAnswerSend,
  whenAnswersSettled,
} from './unsaved-answers'

const S = 'session-1'

beforeEach(() => _resetUnsavedAnswers())

describe('unsaved answers — re-send of an accepted answer', () => {
  it('lists a failed re-send of an accepted answer as accepted', () => {
    const input = { a: 1 }
    trackAnswerSend({ sessionId: S, questionId: 'q', input, accepted: true })
    settleAnswerSend({ sessionId: S, questionId: 'q', input, settled: false })
    expect(failedAnswers(S)).toEqual([{ questionId: 'q', input, accepted: true }])
  })

  it('lists only the failed answers that are not accepted as blocking', () => {
    const input = { a: 1 }
    trackAnswerSend({ sessionId: S, questionId: 'q1', input, accepted: true })
    settleAnswerSend({ sessionId: S, questionId: 'q1', input, settled: false })
    expect(blockingAnswers(S)).toEqual([])
    trackAnswerSend({ sessionId: S, questionId: 'q2', input })
    settleAnswerSend({ sessionId: S, questionId: 'q2', input, settled: false })
    expect(blockingAnswers(S)).toEqual([{ questionId: 'q2', input, accepted: undefined }])
  })

  it('forgets every entry of a session on clear and keeps other sessions', () => {
    for (const sessionId of [S, 'other']) {
      const input = { a: 1 }
      trackAnswerSend({ sessionId, questionId: 'q', input })
      settleAnswerSend({ sessionId, questionId: 'q', input, settled: false })
    }
    clearUnsavedAnswers(S)
    expect(failedAnswers(S)).toEqual([])
    expect(failedAnswers('other')).toHaveLength(1)
  })

  it('resolves whenAnswersSettled only after the pending send settles', async () => {
    const input = { a: 1 }
    trackAnswerSend({ sessionId: S, questionId: 'q', input })
    let done = false
    const p = whenAnswersSettled(S).then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    settleAnswerSend({ sessionId: S, questionId: 'q', input, settled: true })
    await p
    expect(done).toBe(true)
  })

  it('resolves whenAnswersSettled at once when nothing is pending', async () => {
    await expect(whenAnswersSettled(S)).resolves.toBeUndefined()
  })
})
