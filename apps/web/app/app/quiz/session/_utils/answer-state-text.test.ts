import { describe, expect, it } from 'vitest'
import {
  ANSWER_STATE_TEXT,
  answerStateText,
  sendingText,
  submitStateSentence,
} from './answer-state-text'

const OPTIONS = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
const REASON = 'This session has already ended.'
const MOCK = 'Your result shows which answer counted.'
const INTERNAL = 'Tell your invigilator now.'

function text(
  state: Parameters<typeof answerStateText>[0],
  internalExam = false,
  options: readonly { id: string }[] = OPTIONS,
) {
  return answerStateText(state, { options, internalExam })
}

describe('answerStateText — refused', () => {
  it('T1: names both answers, the reason and the answer that counts', () => {
    expect(text({ kind: 'refused', newId: 'b', oldId: 'a', reason: REASON })).toBe(
      `Answer B was not recorded: ${REASON} Answer A still counts.`,
    )
  })

  it('T2: no reason', () => {
    expect(text({ kind: 'refused', newId: 'b', oldId: 'a' })).toBe(
      'Answer B was not recorded. Answer A still counts.',
    )
  })

  it('T4: a first answer with a reason has no answer', () => {
    expect(text({ kind: 'refused', newId: 'c', reason: REASON })).toBe(
      `Answer C was not recorded: ${REASON} This question has no answer.`,
    )
  })

  it('T4: a first answer with no reason', () => {
    expect(text({ kind: 'refused', newId: 'c' })).toBe(
      'Answer C was not recorded. This question has no answer.',
    )
  })

  it('uses "your new answer" and "your earlier answer" when the question has no lettered options', () => {
    expect(text({ kind: 'refused', reason: REASON }, false, [])).toBe(
      `Your new answer was not recorded: ${REASON} This question has no answer.`,
    )
    expect(text({ kind: 'refused', newId: 'x', oldId: 'y' }, false, [])).toBe(
      'Your new answer was not recorded. Your earlier answer still counts.',
    )
  })
})

describe('answerStateText — continued', () => {
  it('T3: the student continued without sending the new answer', () => {
    expect(text({ kind: 'continued', newId: 'b', oldId: 'a' })).toBe(
      'You continued without sending answer B. Answer A still counts.',
    )
  })

  it('P1: a first answer continued without has no answer', () => {
    expect(text({ kind: 'continued', newId: 'b' })).toBe(
      'You continued without sending answer B. This question has no answer. Answer this question again.',
    )
  })
})

describe('answerStateText — unknown', () => {
  it('T5 mock: names both answers, the reason and where the result is', () => {
    expect(
      text({
        kind: 'unknown',
        acknowledged: { id: 'a' },
        uncertain: [{ id: 'b' }],
        reason: REASON,
      }),
    ).toBe(`We cannot tell if answer A or answer B counts: ${REASON} ${MOCK}`)
  })

  it('T5 internal exam: tells the student to tell the invigilator now', () => {
    expect(
      text(
        { kind: 'unknown', acknowledged: { id: 'a' }, uncertain: [{ id: 'b' }], reason: REASON },
        true,
      ),
    ).toBe(`We cannot tell if answer A or answer B counts: ${REASON} ${INTERNAL}`)
  })

  it('P3: no reason ends the first clause with a full stop', () => {
    expect(text({ kind: 'unknown', acknowledged: { id: 'a' }, uncertain: [{ id: 'b' }] })).toBe(
      `We cannot tell if answer A or answer B counts. ${MOCK}`,
    )
  })

  it('P2: a first answer', () => {
    expect(text({ kind: 'unknown', uncertain: [{ id: 'b' }], reason: REASON })).toBe(
      `We cannot tell if answer B was recorded: ${REASON} ${MOCK}`,
    )
    expect(text({ kind: 'unknown', uncertain: [{ id: 'b' }] }, true)).toBe(
      `We cannot tell if answer B was recorded. ${INTERNAL}`,
    )
  })
})

describe('sendingText', () => {
  it('T6: names the answer being sent', () => {
    expect(sendingText('B')).toBe('Sending answer B…')
  })

  it('names no letter for a question without lettered options', () => {
    expect(sendingText(undefined)).toBe('Sending your answer…')
  })
})

describe('submitStateSentence', () => {
  it('names one refused change and its earlier answer', () => {
    expect(submitStateSentence('refusedChange', [2])).toBe(
      'Question 2: your new answer was not recorded; your earlier answer still counts.',
    )
  })

  it('names several refused changes', () => {
    expect(submitStateSentence('refusedChange', [2, 4, 5])).toBe(
      'Questions 2, 4 and 5: your new answers were not recorded; your earlier answers still count.',
    )
  })

  it('names refused first answers', () => {
    expect(submitStateSentence('refusedFirst', [3])).toBe('Question 3 has no recorded answer.')
    expect(submitStateSentence('refusedFirst', [3, 6])).toBe(
      'Questions 3 and 6 have no recorded answer.',
    )
  })

  it('names unknown answers without the word saved', () => {
    expect(submitStateSentence('unknown', [1])).toBe(
      'Question 1: we cannot tell which answer counts.',
    )
    expect(submitStateSentence('unknown', [1, 2])).toBe(
      'Questions 1 and 2: we cannot tell which answer counts.',
    )
  })
})

describe('ANSWER_STATE_TEXT labels', () => {
  it('holds the grid labels', () => {
    expect(ANSWER_STATE_TEXT.gridRefused).toBe(', answer not recorded')
    expect(ANSWER_STATE_TEXT.gridUnknown).toBe(', answer state unknown')
    expect(ANSWER_STATE_TEXT.gridPick).toBe(', pick not confirmed')
  })
})

describe('answerStateText — unknown with several candidates', () => {
  it('case 1: leads with the answer that was not recorded, then names every answer that may count', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      notSent: { id: 'c', how: 'refused' as const, reason: REASON },
    }
    expect(text(state)).toBe(
      `Answer C was not recorded: ${REASON} We cannot tell if answer A or answer B counts. ${MOCK}`,
    )
    expect(text(state, true)).toBe(
      `Answer C was not recorded: ${REASON} We cannot tell if answer A or answer B counts. ${INTERNAL}`,
    )
  })

  it('case 1: a skipped answer that cannot count says the student continued without it', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      notSent: { id: 'c', how: 'continued' as const },
    }
    expect(text(state)).toBe(
      `You continued without sending answer C. We cannot tell if answer A or answer B counts. ${MOCK}`,
    )
  })

  it('case 2: lists three candidates joined as "X, Y or Z", with the reason after the colon', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }, { id: 'c' }],
      reason: REASON,
    }
    expect(text(state)).toBe(
      `We cannot tell if answer A, answer B or answer C counts: ${REASON} ${MOCK}`,
    )
  })

  it('case 2: without a reason the first clause ends with a full stop', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }, { id: 'c' }],
    }
    expect(text(state, true)).toBe(
      `We cannot tell if answer A, answer B or answer C counts. ${INTERNAL}`,
    )
  })

  it('names the two candidates exactly as the two-answer text when there is one uncertain answer', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'a' },
      uncertain: [{ id: 'b' }],
      reason: REASON,
    }
    expect(text(state)).toBe(`We cannot tell if answer A or answer B counts: ${REASON} ${MOCK}`)
  })

  it('first answer with one candidate keeps the "was recorded" wording', () => {
    const state = { kind: 'unknown' as const, uncertain: [{ id: 'b' }], reason: REASON }
    expect(text(state)).toBe(`We cannot tell if answer B was recorded: ${REASON} ${MOCK}`)
  })

  it('a letterless question with two or more candidates falls back to the two-answer wording', () => {
    const state = {
      kind: 'unknown' as const,
      acknowledged: { id: 'x' },
      uncertain: [{ id: 'y' }, { id: 'z' }],
    }
    expect(text(state, false, [])).toBe(
      `We cannot tell if your new answer or your earlier answer counts. ${MOCK}`,
    )
  })
})
