import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { endsWith, Q1, setupExam } from '@/lib/test-support/exam-answer-harness'
import type { SendHooks, SendResult } from '../_utils/progress-sync-saves'

const Q2 = '00000000-0000-4000-a000-000000000022'
const A = { selectedOptionId: 'opt-a', responseTimeMs: 100 }

describe('buildExamAnswerHandlers — skipped change', () => {
  it('rolls back and sends the accepted answer again for the changed question, not the one on screen', async () => {
    let goTo: (id: string) => void = () => undefined
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: async (d, hooks) => {
        goTo(Q2)
        return endsWith('skipped')(d, hooks)
      },
      resendAccepted: (_q, d, h) => endsWith('saved')(d, h),
    })
    goTo = t.goTo
    await t.change('opt-b')
    expect(t.resendAccepted).toHaveBeenCalledWith(
      Q1,
      { selectedOptionId: 'opt-a' },
      expect.any(Object),
    )
    expect(t.b().answers.get(Q1)).toEqual(A)
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
  })

  it('sends nothing again when a skipped answer had no accepted answer', async () => {
    const t = setupExam({ onRecorded: endsWith('skipped') })
    await t.change('opt-b')
    expect(t.resendAccepted).not.toHaveBeenCalled()
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: undefined,
    })
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
  })
})

describe('buildExamAnswerHandlers — saving marks', () => {
  it('marks the question saving on a record and clears it after a failed outcome', async () => {
    let finish: (r: SendResult) => void = () => undefined
    const t = setupExam({
      onRecorded: (_d, hooks: SendHooks | undefined) =>
        new Promise<SendResult>((resolve) => {
          hooks?.onSent?.(5)
          finish = resolve
        }),
    })
    await act(async () => {
      await t.handlers.handleSelectAnswer('opt-b')
    })
    expect(t.b().savingIds.has(Q1)).toBe(true)
    await act(async () => {
      finish({ outcome: 'failed', seq: 5 })
    })
    await t.flush()
    expect(t.b().savingIds.has(Q1)).toBe(false)
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
    expect(t.b().savedIds.has(Q1)).toBe(false)
  })

  it('clears the saving mark when the save is saved', async () => {
    const t = setupExam({ onRecorded: endsWith('saved') })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('opt-b')
    expect(t.b().savingIds.has(Q1)).toBe(false)
    expect(t.clearSaving).toHaveBeenCalledWith(Q1)
  })
})
