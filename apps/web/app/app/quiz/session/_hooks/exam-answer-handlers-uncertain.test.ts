import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSaveAnswer } = vi.hoisted(() => ({ mockSaveAnswer: vi.fn() }))

vi.mock('../../actions/quiz-progress', () => ({
  saveQuizAnswer: (...a: unknown[]) => mockSaveAnswer(...a),
  saveQuizPosition: vi.fn(),
}))
vi.mock('../_utils/classify-failure', () => ({ classifyFailure: vi.fn() }))

import { endsWith, Q1, SESSION, setupExam } from '@/lib/test-support/exam-answer-harness'
import { PROGRESS_ERROR_MESSAGES } from '../../actions/progress-error-messages'
import { _resetConnectionState } from '../_utils/connection-state'
import { sendAnswerSave } from '../_utils/progress-sync-saves'
import { _resetRefusedSave } from '../_utils/refused-save'
import { _resetSessionTakeover } from '../_utils/session-takeover'
import { _resetUnsavedAnswers } from '../_utils/unsaved-answers'
import { _resetWithReconnect } from '../_utils/with-reconnect'

const A = { selectedOptionId: 'a', responseTimeMs: 1 }
const NO_QUESTION = PROGRESS_ERROR_MESSAGES.question_not_in_session ?? ''
const BAD_ANSWER = PROGRESS_ERROR_MESSAGES.invalid_answer ?? ''
const BAD_PROGRESS = PROGRESS_ERROR_MESSAGES.invalid_sequence ?? ''
const EXPIRED = PROGRESS_ERROR_MESSAGES.session_expired ?? ''

/** The save goes through the real send layer; the server action is the mock. */
function setup(initial?: Record<string, typeof A>) {
  const t = setupExam({
    initial,
    onRecorded: (draft, hooks) =>
      sendAnswerSave({
        sessionId: SESSION,
        questionId: Q1,
        draft,
        startedAt: Date.now(),
        onSuccess: vi.fn(),
        onMappedError: vi.fn(),
        ...hooks,
      }),
  })
  /** Opens a change when an answer exists, confirms `id` and lets every try and retry run. */
  const answer = (id: string) =>
    act(async () => {
      if (t.b().answers.has(Q1)) t.b().startChange()
      await t.handlers.handleSelectAnswer(id)
      await vi.advanceTimersByTimeAsync(20000)
    })
  return { ...t, answer }
}

const throwThen = (result: unknown) =>
  mockSaveAnswer.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(result)
const refused = (error: string) => ({ success: false, error })

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  _resetConnectionState()
  _resetWithReconnect()
  _resetSessionTakeover()
  _resetRefusedSave()
  _resetUnsavedAnswers()
})

describe('a refusal that depends only on the input, after a save call that threw', () => {
  it.each([
    ['question_not_in_session', NO_QUESTION],
    ['invalid_answer', BAD_ANSWER],
    ['invalid_sequence', BAD_PROGRESS],
  ])(
    '%s is a plain refusal: the saved answer is back, no unknown, no read-back',
    async (_token, copy) => {
      throwThen(refused(copy))
      const t = setup({ [Q1]: A })
      await t.answer('b')
      expect(t.b().answerStates.get(Q1)).toEqual({
        kind: 'refused',
        newId: 'b',
        oldId: 'a',
        reason: copy,
      })
      expect(t.b().answers.get(Q1)).toEqual(A)
      expect(t.b().savedIds.has(Q1)).toBe(true)
      expect(t.readBack).not.toHaveBeenCalled()
    },
  )

  it('INVALID_INPUT, which names no reason, is unknown and reads back once', async () => {
    throwThen(refused('Invalid input'))
    const t = setup({ [Q1]: A })
    await t.answer('b')
    expect(t.b().answerStates.get(Q1)).toEqual(
      expect.objectContaining({
        kind: 'unknown',
        acknowledged: { id: 'a' },
        uncertain: [{ id: 'b' }],
      }),
    )
    expect(t.readBack).toHaveBeenCalledTimes(1)
  })
})

describe('a refusal of the whole session, after a save call that threw', () => {
  it('names both answers and the reason, keeps the new answer on screen, and reads back once', async () => {
    throwThen(refused(EXPIRED))
    const t = setup({ [Q1]: A })
    await t.answer('b')
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'unknown',
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      reason: EXPIRED,
    })
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('b')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.readBack).toHaveBeenCalledTimes(1)
  })

  it('case 1: a later answer refused with no throw is named apart and reads back again', async () => {
    throwThen(refused(EXPIRED))
    const t = setup({ [Q1]: A })
    await t.answer('b')
    mockSaveAnswer.mockResolvedValueOnce(refused(NO_QUESTION))
    await t.answer('c')
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'unknown',
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      notSent: { id: 'c', how: 'refused', reason: NO_QUESTION },
    })
    expect(t.readBack).toHaveBeenCalledTimes(2)
  })
})

describe('no inheritance of an earlier throw', () => {
  it('a send that threw and then saved leaves a later refusal plain', async () => {
    mockSaveAnswer
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce(refused(NO_QUESTION))
    const t = setup({ [Q1]: A })
    await t.answer('b')
    expect(t.b().savedIds.has(Q1)).toBe(true)
    await t.answer('c')
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'c',
      oldId: 'b',
      reason: NO_QUESTION,
    })
    expect(t.readBack).not.toHaveBeenCalled()
  })
})

describe('Continue without it after a save call that threw', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('with an acknowledged answer: no read-back, one pin under the lock, then continued', async () => {
    const seen: unknown[] = []
    let t: ReturnType<typeof setupExam> | undefined
    t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped', { threw: true }),
      resendAccepted: async (_q, d, h) => {
        seen.push(t?.b().getModel(Q1)?.resolving?.pin)
        return endsWith('saved')(d, h)
      },
    })
    await t.change('b')
    expect(t.readBack).not.toHaveBeenCalled()
    expect(t.resendAccepted).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([{ selectedOptionId: 'a' }])
    expect(t.b().answerStates.get(Q1)).toEqual({ kind: 'continued', newId: 'b', oldId: 'a' })
    expect(t.b().getModel(Q1)?.resolving).toBeUndefined()
    expect(t.release).toHaveBeenCalledWith(Q1)
  })

  it('a pin that threw leaves unknown; the Finish re-send of the same seq settles it as continued', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped', { threw: true }),
      resendAccepted: (_q, d, h) => endsWith('failed', { threw: true, seq: 50 })(d, h),
    })
    await t.change('b')
    expect(t.b().answerStates.get(Q1)?.kind).toBe('unknown')
    expect(t.release).toHaveBeenCalledWith(Q1)
    act(() => t.handlers.onEnd(Q1, { outcome: 'saved', seq: 50 }))
    expect(t.b().answerStates.get(Q1)).toEqual({ kind: 'continued', newId: 'b', oldId: 'a' })
    expect(t.b().savedIds.has(Q1)).toBe(true)
  })

  it('a first answer is unknown with the screen answer kept, reads back once and releases the entry', async () => {
    const t = setupExam({ onRecorded: endsWith('skipped', { threw: true }) })
    await t.change('b')
    expect(t.resendAccepted).not.toHaveBeenCalled()
    expect(t.b().answerStates.get(Q1)).toEqual(
      expect.objectContaining({ kind: 'unknown', uncertain: [{ id: 'b' }] }),
    )
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('b')
    expect(t.readBack).toHaveBeenCalledTimes(1)
    expect(t.release).toHaveBeenCalledWith(Q1)
  })

  it('releases the question even when sending the stored answer again throws', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped', { threw: true }),
      resendAccepted: async () => {
        throw new Error('boom')
      },
    })
    act(() => {
      t.b().dispatch(Q1, { type: 'record', answer: { selectedOptionId: 'b', responseTimeMs: 1 } })
      t.b().dispatch(Q1, { type: 'sent', draft: { selectedOptionId: 'b' }, seq: 2, pin: false })
      t.b().dispatch(Q1, { type: 'thrown', seq: 2 })
    })
    await act(async () => {
      await expect(t.handlers.onSkipped(Q1, 2)).rejects.toThrow('boom')
    })
    expect(t.release).toHaveBeenCalledWith(Q1)
  })
})
