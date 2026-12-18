import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { endsWith, Q1, setupExam } from '@/lib/test-support/exam-answer-harness'

const Q2 = '00000000-0000-4000-a000-000000000022'
const Q3 = '00000000-0000-4000-a000-000000000033'
const REASON = 'This session has already ended.'
const A = { selectedOptionId: 'opt-a', responseTimeMs: 5 }
const B = { selectedOptionId: 'opt-b', responseTimeMs: 6 }
const CLEAN = { reason: REASON, sameResult: false }

/** B is on screen for `q` over the stored A, sent with seq 2. */
function bOverA(o: Parameters<typeof setupExam>[0], q: string) {
  const t = setupExam({ ...o, initial: { [q]: A } })
  act(() => {
    t.b().dispatch(q, { type: 'record', answer: B })
    t.b().dispatch(q, { type: 'sent', draft: { selectedOptionId: 'opt-b' }, seq: 2, pin: false })
  })
  return t
}

describe('buildExamAnswerHandlers — a refused change', () => {
  it('puts the old answer back on the changed question when the server refuses the new one', async () => {
    let goTo: (id: string) => void = () => undefined
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: async (d, hooks) => {
        goTo(Q2)
        return endsWith('rejected', { refusal: { sameResult: false } })(d, hooks)
      },
    })
    goTo = t.goTo
    await t.change('opt-b')
    expect(t.b().answers.get(Q1)).toEqual(A)
  })

  it('T1: keeps both answers and the reason, and restores the saved mark of the answer put back', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: CLEAN }),
    })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: REASON,
    })
  })

  it('shows the saved answer saved and the refused state at the same time, so the state outlives the mark', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: CLEAN }),
    })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.get(Q1)?.kind).toBe('refused')
  })

  it('T2: a refusal with no message is still marked, with no reason', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      onRecorded: endsWith('rejected', { refusal: { sameResult: false } }),
    })
    await t.change('opt-b')
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: undefined,
    })
  })

  it('T4: a refused first answer has no earlier answer and no saved mark', async () => {
    const t = setupExam({ onRecorded: endsWith('rejected', { refusal: CLEAN }) })
    await t.change('opt-b')
    expect(t.b().savedIds.has(Q1)).toBe(false)
    expect(t.b().answers.has(Q1)).toBe(false)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: undefined,
      reason: REASON,
    })
  })
})

describe('buildExamAnswerHandlers — a re-send the server rejected', () => {
  it('restores the saved mark and marks the question refused with the answer on screen', () => {
    const t = bOverA({}, Q3)
    act(() => t.handlers.onEnd(Q3, { outcome: 'rejected', seq: 2, refusal: CLEAN }))
    expect(t.b().answers.get(Q3)).toEqual(A)
    expect(t.b().savedIds.has(Q3)).toBe(true)
    expect(t.b().answerStates.get(Q3)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: REASON,
    })
  })

  it('marks a refused re-send with no reason', () => {
    const t = bOverA({}, Q3)
    act(() => t.handlers.onEnd(Q3, { outcome: 'rejected', seq: 2, refusal: { sameResult: false } }))
    expect(t.b().answerStates.get(Q3)).toEqual({
      kind: 'refused',
      newId: 'opt-b',
      oldId: 'opt-a',
      reason: undefined,
    })
  })

  it('says nothing when the answer on screen is the stored one', () => {
    const t = setupExam({ initial: { [Q3]: A } })
    act(() => {
      t.b().dispatch(Q3, { type: 'record', answer: A })
      t.b().dispatch(Q3, { type: 'sent', draft: { selectedOptionId: 'opt-a' }, seq: 2, pin: false })
    })
    act(() => t.handlers.onEnd(Q3, { outcome: 'rejected', seq: 2, refusal: CLEAN }))
    expect(t.b().answers.get(Q3)).toEqual(A)
    expect(t.b().answerStates.size).toBe(0)
  })
})

describe('buildExamAnswerHandlers — a skipped send', () => {
  it('never marks refused for a skipped send', async () => {
    const t = bOverA(
      { resendAccepted: (_q, d, h) => endsWith('rejected', { refusal: CLEAN })(d, h) },
      Q1,
    )
    await act(async () => {
      await t.handlers.onSkipped(Q1, 2)
    })
    expect(t.b().answerStates.get(Q1)?.kind).not.toBe('refused')
  })

  it('P-C1: shows continued at once, keeps it after the stored answer was sent again and landed, and releases last', async () => {
    const order: string[] = []
    let t: ReturnType<typeof bOverA> | undefined
    t = bOverA(
      {
        resendAccepted: async (_q, d, h) => {
          order.push(`resend:${t?.b().getModel(Q1)?.state?.kind}`)
          return endsWith('saved')(d, h)
        },
      },
      Q1,
    )
    t.release.mockImplementation(() => order.push('release'))
    await act(async () => {
      await t?.handlers.onSkipped(Q1, 2)
    })
    expect(order).toEqual(['resend:continued', 'release'])
    expect(t.b().savedIds.has(Q1)).toBe(true)
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
  })

  it('marks continued with the draft the settle passes, even when the screen moved on', async () => {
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
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: 'opt-a',
    })
  })

  it('marks continued for a first answer, which has no stored answer to send again', async () => {
    const t = setupExam({})
    act(() => {
      t.b().dispatch(Q1, { type: 'record', answer: B })
      t.b().dispatch(Q1, { type: 'sent', draft: { selectedOptionId: 'opt-b' }, seq: 2, pin: false })
    })
    await act(async () => {
      await t.handlers.onSkipped(Q1, 2)
    })
    expect(t.resendAccepted).not.toHaveBeenCalled()
    expect(t.b().answerStates.get(Q1)).toEqual({
      kind: 'continued',
      newId: 'opt-b',
      oldId: undefined,
    })
  })

  it('marks nothing when the skipped send was a re-send of the stored answer', async () => {
    const t = setupExam({
      initial: { [Q1]: A },
      resendAccepted: (_q, d, h) => endsWith('saved')(d, h),
    })
    act(() => {
      t.b().dispatch(Q1, { type: 'record', answer: A })
      t.b().dispatch(Q1, { type: 'sent', draft: { selectedOptionId: 'opt-a' }, seq: 2, pin: false })
    })
    await act(async () => {
      await t.handlers.onSkipped(Q1, 2)
    })
    expect(t.b().answerStates.size).toBe(0)
  })

  it('still releases the question when sending the stored answer again throws', async () => {
    const t = bOverA(
      {
        resendAccepted: async () => {
          throw new Error('x')
        },
      },
      Q1,
    )
    await act(async () => {
      await expect(t.handlers.onSkipped(Q1, 2)).rejects.toThrow('x')
    })
    expect(t.release).toHaveBeenCalledWith(Q1)
  })
})
