import type { QuizState } from '../_hooks/use-quiz-state'

/** Moves focus to the status text under the options; Keep and Confirm end there, never on a button. */
export function focusSavedCue() {
  document.querySelector<HTMLElement>('[data-testid="answer-saved-cue"]')?.focus()
}

type SlotState = Pick<QuizState, 'changing' | 'startChange' | 'keepSaved' | 'handleSelectAnswer'>

/**
 * The action slot's buttons for a multiple-choice answer, shared by the question card and the
 * figure viewer card. Focus moves before the buttons swap, so it never rests on Next or Change.
 */
export function answerSlotActions(s: SlotState, pendingOptionId: string | null) {
  return {
    onChange: () => s.startChange(),
    onKeep: () => {
      focusSavedCue()
      s.keepSaved()
    },
    onSubmit: async () => {
      if (!pendingOptionId) return
      if (s.changing) focusSavedCue()
      await s.handleSelectAnswer(pendingOptionId)
    },
  }
}
