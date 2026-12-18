import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { endsWith, Q1, setupExam } from '@/lib/test-support/exam-answer-harness'

const A = { selectedOptionId: 'opt-a', responseTimeMs: 100 }
const ENDED = { reason: 'This session has already ended.', sameResult: false }

describe('exam answer states — the buffer and the handlers together', () => {
  it('C1: a change the student continued without stays continued after the stored answer is sent again and lands', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped'),
      resendAccepted: (_q, d, h) => endsWith('saved')(d, h),
    })
    await t.change('opt-b')
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('A8: a refused change shows the saved answer as saved, with the state kept', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: ENDED }),
    })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: 'This session has already ended.',
    })
    expect(t.b().answers.get(Q1)?.selectedOptionId).toBe('opt-a')
  })

  it('A8: a refused first answer leaves no saved mark and no answer', async () => {
    const t = setupExam({ onRecorded: endsWith('rejected', { refusal: { sameResult: false } }) })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.b().answers.has(Q1)).toBe(false)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: undefined,
      reason: undefined,
    })
  })

  it('a skipped change whose stored answer does not land again shows no saved mark', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('skipped'),
      resendAccepted: (_q, d, h) => endsWith('failed')(d, h),
    })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.b().answerStates.get(Q1)?.kind).toBe('continued')
  })

  it('a new answer after a refusal clears the state', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: ENDED }),
    })
    await t.change('opt-b')
    act(() => t.b().startChange())
    expect(t.b().answerStates.size).toBe(0)
  })
})
