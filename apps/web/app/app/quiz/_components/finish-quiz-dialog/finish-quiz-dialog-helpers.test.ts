import { describe, expect, it, vi } from 'vitest'
import {
  buildFinishDialogHandlers,
  deriveFinishDialogView,
  getDiscardButtonLabel,
  getDiscardConfirmMessage,
  getReturnButtonLabel,
  getSaveButtonLabel,
  getSubmitButtonLabel,
  getSubmitConfirmMessage,
  isSubmitWarningShown,
} from './finish-quiz-dialog-helpers'

describe('deriveFinishDialogView', () => {
  it('counts unanswered questions from the answered total', () => {
    const view = deriveFinishDialogView({ answeredCount: 3, totalQuestions: 5 })
    expect(view.unanswered).toBe(2)
  })

  it('titles a plain quiz "Finish Quiz" with no exam label', () => {
    const view = deriveFinishDialogView({ answeredCount: 0, totalQuestions: 5 })
    expect(view.title).toBe('Finish Quiz')
    expect(view.examLabel).toBeNull()
    expect(view.isInternalExam).toBe(false)
  })

  it('labels a mock exam and titles it with that label', () => {
    const view = deriveFinishDialogView({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'mock_exam',
    })
    expect(view.examLabel).toBe('Practice Exam')
    expect(view.title).toBe('Finish Practice Exam')
    expect(view.isInternalExam).toBe(false)
  })

  it('flags an internal exam as internal', () => {
    const view = deriveFinishDialogView({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'internal_exam',
    })
    expect(view.isInternalExam).toBe(true)
  })

  it('allows dismissing and discarding a normal quiz', () => {
    const view = deriveFinishDialogView({ answeredCount: 5, totalQuestions: 5 })
    expect(view.canDismiss).toBe(true)
    expect(view.canDiscard).toBe(true)
  })

  it('blocks dismiss and discard once an exam timer has expired', () => {
    const view = deriveFinishDialogView({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'mock_exam',
      timeExpired: true,
    })
    expect(view.canDismiss).toBe(false)
    expect(view.canDiscard).toBe(false)
  })

  it('allows dismiss but blocks discard for an internal exam still in progress', () => {
    const view = deriveFinishDialogView({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'internal_exam',
    })
    expect(view.canDismiss).toBe(true)
    expect(view.canDiscard).toBe(false)
  })
})

describe('deriveFinishDialogView — VFR RT exam', () => {
  it('allows dismiss but blocks discard for a VFR RT exam still in progress', () => {
    const view = deriveFinishDialogView({
      answeredCount: 5,
      totalQuestions: 5,
      isExam: true,
      examMode: 'vfr_rt_exam',
    })
    expect(view.canDismiss).toBe(true)
    expect(view.canDiscard).toBe(false)
  })
})

describe('getSubmitButtonLabel', () => {
  it('shows a submitting label while the submit is in flight', () => {
    expect(
      getSubmitButtonLabel({
        isSubmitting: true,
        isExam: true,
        examLabel: 'Practice Exam',
        answeredCount: 5,
      }),
    ).toBe('Submitting...')
  })

  it('labels the submit with the exam name when in an exam', () => {
    expect(
      getSubmitButtonLabel({
        isSubmitting: false,
        isExam: true,
        examLabel: 'Practice Exam',
        answeredCount: 5,
      }),
    ).toBe('Submit Practice Exam')
  })

  it('falls back to a generic exam label when the exam name is missing', () => {
    expect(getSubmitButtonLabel({ isSubmitting: false, isExam: true, answeredCount: 5 })).toBe(
      'Submit Exam',
    )
  })

  it('falls back to a generic exam label when the exam name is explicitly null', () => {
    // deriveFinishDialogView yields examLabel: string | null, so the runtime value
    // for an exam can be null (not just undefined) — assert the ?? fallback still fires.
    expect(
      getSubmitButtonLabel({
        isSubmitting: false,
        isExam: true,
        examLabel: null,
        answeredCount: 5,
      }),
    ).toBe('Submit Exam')
  })

  it('offers to submit a plain quiz once at least one question is answered', () => {
    expect(getSubmitButtonLabel({ isSubmitting: false, answeredCount: 1 })).toBe('Submit Quiz')
  })

  it('prompts to answer a question when none are answered yet', () => {
    expect(getSubmitButtonLabel({ isSubmitting: false, answeredCount: 0 })).toBe(
      'Answer at least one question',
    )
  })
})

describe('buildFinishDialogHandlers', () => {
  function makeDeps(overrides: Partial<Parameters<typeof buildFinishDialogHandlers>[0]> = {}) {
    return {
      canDismiss: true,
      unanswered: 0,
      confirmingSubmit: false,
      submitting: false,
      timeExpired: false,
      onCancel: vi.fn(),
      onSubmit: vi.fn(),
      setConfirmingDiscard: vi.fn(),
      setConfirmingSubmit: vi.fn(),
      ...overrides,
    }
  }

  it('cancels and closes when dismissing is allowed', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).handleClose()
    expect(deps.setConfirmingDiscard).toHaveBeenCalledWith(false)
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(false)
    expect(deps.onCancel).toHaveBeenCalled()
  })

  it('does nothing on close when dismissing is blocked', () => {
    const deps = makeDeps({ canDismiss: false })
    buildFinishDialogHandlers(deps).handleClose()
    expect(deps.onCancel).not.toHaveBeenCalled()
    expect(deps.setConfirmingDiscard).not.toHaveBeenCalled()
  })

  it('asks to confirm submit when questions are unanswered', () => {
    const deps = makeDeps({ unanswered: 2 })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(deps.onSubmit).not.toHaveBeenCalled()
  })

  it('submits directly once the unanswered submit is confirmed', () => {
    const deps = makeDeps({ unanswered: 2, confirmingSubmit: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalled()
  })

  it('submits directly when every question is answered', () => {
    const deps = makeDeps({ unanswered: 0 })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalled()
  })

  it('submits without confirmation when the timer expired even with blanks', () => {
    const deps = makeDeps({ unanswered: 2, timeExpired: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalled()
    expect(deps.setConfirmingSubmit).not.toHaveBeenCalledWith(true)
  })

  it('opens the discard confirmation and clears the submit confirmation', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).openDiscardConfirm()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(false)
    expect(deps.setConfirmingDiscard).toHaveBeenCalledWith(true)
  })

  it('clears the submit confirmation on cancel', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).cancelSubmitConfirm()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(false)
  })

  it('clears the discard confirmation on cancel', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).cancelDiscardConfirm()
    expect(deps.setConfirmingDiscard).toHaveBeenCalledWith(false)
  })

  it('clears the discard confirmation as a side effect of every submit click', () => {
    const deps = makeDeps({ unanswered: 0 })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.setConfirmingDiscard).toHaveBeenCalledWith(false)
  })
})

describe('getSubmitConfirmMessage', () => {
  it('says one question is unanswered and will be skipped in a quiz', () => {
    expect(getSubmitConfirmMessage({ unanswered: 1, isExam: false })).toBe(
      '1 question is unanswered and will be skipped.',
    )
  })

  it('says several questions are unanswered and will be marked wrong in an exam', () => {
    expect(getSubmitConfirmMessage({ unanswered: 3, isExam: true })).toBe(
      '3 questions are unanswered and will be marked wrong.',
    )
  })
})

describe('getDiscardConfirmMessage', () => {
  it('warns that progress will be lost in a quiz', () => {
    expect(getDiscardConfirmMessage(false)).toBe('Are you sure? Your progress will be lost.')
  })

  it("warns the attempt won't count in an exam", () => {
    expect(getDiscardConfirmMessage(true)).toBe(
      "Are you sure? Your progress will be lost. This attempt won't count.",
    )
  })
})

describe('footer button labels', () => {
  it('shows a saving label only while the save is in flight', () => {
    expect(getSaveButtonLabel({ isSaving: true })).toBe('Saving...')
    expect(getSaveButtonLabel({ isSaving: false })).toBe('Save for Later')
  })

  it('labels the discard button with the exam label, defaulting to Exam', () => {
    expect(getDiscardButtonLabel({ isExam: true, examLabel: 'Practice Exam' })).toBe(
      'Discard Practice Exam',
    )
    expect(getDiscardButtonLabel({ isExam: true })).toBe('Discard Exam')
    expect(getDiscardButtonLabel({ isExam: false })).toBe('Discard Quiz')
  })

  it('labels the return button with the exam label, defaulting to Exam', () => {
    expect(getReturnButtonLabel({ isExam: true, examLabel: 'Practice Exam' })).toBe(
      'Return to Practice Exam',
    )
    expect(getReturnButtonLabel({ isExam: true, examLabel: null })).toBe('Return to Exam')
    expect(getReturnButtonLabel({ isExam: false })).toBe('Return to Quiz')
  })
})

describe('buildFinishDialogHandlers — unconfirmed picks', () => {
  function makeDeps(overrides: Partial<Parameters<typeof buildFinishDialogHandlers>[0]> = {}) {
    return {
      canDismiss: true,
      unanswered: 0,
      unconfirmed: [1, 2],
      confirmingSubmit: false,
      submitting: false,
      timeExpired: false,
      onCancel: vi.fn(),
      onSubmit: vi.fn(),
      onUnconfirmedListed: vi.fn(),
      setConfirmingDiscard: vi.fn(),
      setConfirmingSubmit: vi.fn(),
      ...overrides,
    }
  }

  it('stops the submit and lists the picks when every question is answered', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(deps.onUnconfirmedListed).toHaveBeenCalledOnce()
    expect(deps.onSubmit).not.toHaveBeenCalled()
  })

  it('submits on the second click once the stop is confirmed', () => {
    const deps = makeDeps({ confirmingSubmit: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalledOnce()
  })

  it('never stops a submit after the timer expired', () => {
    const deps = makeDeps({ timeExpired: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalledOnce()
    expect(deps.onUnconfirmedListed).not.toHaveBeenCalled()
  })

  it('does not report picks when only unanswered questions stop the submit', () => {
    const deps = makeDeps({ unconfirmed: [], unanswered: 2 })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(deps.onUnconfirmedListed).not.toHaveBeenCalled()
  })

  it('closes the dialog on Go back when picks are unconfirmed', () => {
    const deps = makeDeps({ confirmingSubmit: true })
    buildFinishDialogHandlers(deps).cancelSubmitConfirm()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(false)
    expect(deps.onCancel).toHaveBeenCalledOnce()
  })

  it('keeps the dialog open on Go back when only questions are unanswered', () => {
    const deps = makeDeps({ unconfirmed: [], unanswered: 2, confirmingSubmit: true })
    buildFinishDialogHandlers(deps).cancelSubmitConfirm()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(false)
    expect(deps.onCancel).not.toHaveBeenCalled()
  })
})

describe('getSubmitConfirmMessage — unconfirmed picks', () => {
  const tail = 'A saved answer still counts; a first pick you never confirmed counts as unanswered.'

  it('names one question with a pick you did not confirm', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, unconfirmed: [3], isExam: true })).toBe(
      `Question 3 has a pick you did not confirm. ${tail}`,
    )
  })

  it('names several questions with picks you did not confirm', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, unconfirmed: [2, 5, 7], isExam: true })).toBe(
      `Questions 2, 5 and 7 have picks you did not confirm. ${tail}`,
    )
  })

  it('keeps the unanswered sentence in front when both apply', () => {
    expect(getSubmitConfirmMessage({ unanswered: 1, unconfirmed: [3], isExam: true })).toBe(
      `1 question is unanswered and will be marked wrong. Question 3 has a pick you did not confirm. ${tail}`,
    )
  })
})

describe('isSubmitWarningShown — unconfirmed picks', () => {
  it('shows the warning for unconfirmed picks with no unanswered question once confirming', () => {
    expect(
      isSubmitWarningShown({
        unanswered: 0,
        unconfirmed: [1],
        confirmingSubmit: true,
        timeExpired: false,
      }),
    ).toBe(true)
  })

  it('never shows the warning after the timer expired', () => {
    expect(
      isSubmitWarningShown({
        unanswered: 0,
        unconfirmed: [1],
        confirmingSubmit: true,
        timeExpired: true,
      }),
    ).toBe(false)
  })
})

describe('refused changes in the finish dialog', () => {
  function makeDeps(overrides: Partial<Parameters<typeof buildFinishDialogHandlers>[0]> = {}) {
    return {
      canDismiss: true,
      unanswered: 0,
      unconfirmed: [],
      refused: [2],
      confirmingSubmit: false,
      submitting: false,
      timeExpired: false,
      onCancel: vi.fn(),
      onSubmit: vi.fn(),
      onUnconfirmedListed: vi.fn(),
      setConfirmingDiscard: vi.fn(),
      setConfirmingSubmit: vi.fn(),
      ...overrides,
    }
  }

  it('stops the first Submit click', () => {
    const deps = makeDeps()
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(deps.onSubmit).not.toHaveBeenCalled()
  })

  it('submits on the second click', () => {
    const deps = makeDeps({ confirmingSubmit: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalledOnce()
  })

  it('submits at once when the timer expired', () => {
    const deps = makeDeps({ timeExpired: true })
    buildFinishDialogHandlers(deps).handleSubmitClick()
    expect(deps.onSubmit).toHaveBeenCalledOnce()
    expect(deps.setConfirmingSubmit).not.toHaveBeenCalled()
  })

  it('closes the dialog on Go back', () => {
    const deps = makeDeps({ confirmingSubmit: true })
    buildFinishDialogHandlers(deps).cancelSubmitConfirm()
    expect(deps.onCancel).toHaveBeenCalledOnce()
  })

  it('shows the warning, and never after the timer expired', () => {
    const shown = { unanswered: 0, refused: [2], confirmingSubmit: true }
    expect(isSubmitWarningShown({ ...shown, timeExpired: false })).toBe(true)
    expect(isSubmitWarningShown({ ...shown, timeExpired: true })).toBe(false)
  })

  it('names one refused question', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, refused: [2], isExam: true })).toBe(
      'Question 2: your new answer was not recorded; your earlier answer still counts.',
    )
  })

  it('names several refused questions', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, refused: [2, 4, 5], isExam: true })).toBe(
      'Questions 2, 4 and 5: your new answers were not recorded; your earlier answers still count.',
    )
  })

  it('lists refused questions after the unconfirmed picks', () => {
    expect(
      getSubmitConfirmMessage({ unanswered: 0, unconfirmed: [3], refused: [2], isExam: true }),
    ).toBe(
      'Question 3 has a pick you did not confirm. A saved answer still counts; a first pick you never confirmed counts as unanswered. Question 2: your new answer was not recorded; your earlier answer still counts.',
    )
  })
})

describe('refused first answers in the finish dialog', () => {
  it('names one refused first answer as having no recorded answer', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, refusedFirst: [3], isExam: true })).toBe(
      'Question 3 has no recorded answer.',
    )
  })

  it('names several refused first answers as unanswered', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, refusedFirst: [3, 6], isExam: true })).toBe(
      'Questions 3 and 6 have no recorded answer.',
    )
  })

  it('gives changes first, then first answers', () => {
    expect(
      getSubmitConfirmMessage({ unanswered: 0, refused: [2], refusedFirst: [3], isExam: true }),
    ).toBe(
      'Question 2: your new answer was not recorded; your earlier answer still counts. Question 3 has no recorded answer.',
    )
  })

  it('stops the first Submit click, submits on the second, and never stops after the timer expired', () => {
    const make = (o: object) => ({
      canDismiss: true,
      unanswered: 0,
      refusedFirst: [3],
      confirmingSubmit: false,
      submitting: false,
      timeExpired: false,
      onCancel: vi.fn(),
      onSubmit: vi.fn(),
      setConfirmingDiscard: vi.fn(),
      setConfirmingSubmit: vi.fn(),
      ...o,
    })
    const first = make({})
    buildFinishDialogHandlers(first).handleSubmitClick()
    expect(first.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(first.onSubmit).not.toHaveBeenCalled()
    const second = make({ confirmingSubmit: true })
    buildFinishDialogHandlers(second).handleSubmitClick()
    expect(second.onSubmit).toHaveBeenCalledOnce()
    const timer = make({ timeExpired: true })
    buildFinishDialogHandlers(timer).handleSubmitClick()
    expect(timer.onSubmit).toHaveBeenCalledOnce()
    expect(isSubmitWarningShown({ unanswered: 0, refusedFirst: [3], confirmingSubmit: true })).toBe(
      true,
    )
  })
})

describe('unknown answers in the finish dialog', () => {
  const make = (o: object) => ({
    canDismiss: true,
    unanswered: 0,
    unknown: [4],
    confirmingSubmit: false,
    submitting: false,
    timeExpired: false,
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
    setConfirmingDiscard: vi.fn(),
    setConfirmingSubmit: vi.fn(),
    ...o,
  })

  it('names one unknown question and several, without the word saved', () => {
    expect(getSubmitConfirmMessage({ unanswered: 0, unknown: [4], isExam: true })).toBe(
      'Question 4: we cannot tell which answer counts.',
    )
    expect(getSubmitConfirmMessage({ unanswered: 0, unknown: [1, 4], isExam: true })).toBe(
      'Questions 1 and 4: we cannot tell which answer counts.',
    )
  })

  it('lists unknown questions last', () => {
    expect(
      getSubmitConfirmMessage({
        unanswered: 0,
        refused: [2],
        refusedFirst: [3],
        unknown: [4],
        isExam: true,
      }),
    ).toBe(
      'Question 2: your new answer was not recorded; your earlier answer still counts. Question 3 has no recorded answer. Question 4: we cannot tell which answer counts.',
    )
  })

  it('stops the first Submit click, submits on the second, and never stops after the timer expired', () => {
    const first = make({})
    buildFinishDialogHandlers(first).handleSubmitClick()
    expect(first.setConfirmingSubmit).toHaveBeenCalledWith(true)
    expect(first.onSubmit).not.toHaveBeenCalled()
    const second = make({ confirmingSubmit: true })
    buildFinishDialogHandlers(second).handleSubmitClick()
    expect(second.onSubmit).toHaveBeenCalledOnce()
    const timer = make({ timeExpired: true })
    buildFinishDialogHandlers(timer).handleSubmitClick()
    expect(timer.onSubmit).toHaveBeenCalledOnce()
    expect(timer.setConfirmingSubmit).not.toHaveBeenCalled()
  })

  it('shows the warning, and never after the timer expired', () => {
    const shown = { unanswered: 0, unknown: [4], confirmingSubmit: true }
    expect(isSubmitWarningShown({ ...shown, timeExpired: false })).toBe(true)
    expect(isSubmitWarningShown({ ...shown, timeExpired: true })).toBe(false)
  })

  it('closes the dialog on Go back', () => {
    const deps = make({ confirmingSubmit: true })
    buildFinishDialogHandlers(deps).cancelSubmitConfirm()
    expect(deps.onCancel).toHaveBeenCalledOnce()
  })
})
