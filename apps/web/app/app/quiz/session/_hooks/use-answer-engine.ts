import { useRef, useState } from 'react'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { Answer, AnswerSender, AnswerToSend, SendOutcome } from './answer-senders'

export type RecordedAnswer = DraftAnswer & { state: 'sending' | 'saved' | 'stale' }

/** The one record of each question: its answer, or the reason why the answer was not saved. */
export type AnswerStore = {
  answers: Map<string, RecordedAnswer>
  refusals: Map<string, string>
}

type StartValues = {
  initialAnswers?: Record<string, DraftAnswer>
  initialFeedback?: Map<string, AnswerFeedback>
}

const NOT_SAVED = 'This answer was not saved. Answer again.'

function startStore(initialAnswers: Record<string, DraftAnswer> = {}): AnswerStore {
  const answers = new Map<string, RecordedAnswer>()
  for (const [id, draft] of Object.entries(initialAnswers)) {
    answers.set(id, { ...draft, state: 'saved' })
  }
  return { answers, refusals: new Map() }
}

function useAnswerStore({ initialAnswers, initialFeedback }: StartValues) {
  const [store, setStore] = useState(() => startStore(initialAnswers))
  // Written in the same press, before React renders: a second press finds the answer here.
  const storeRef = useRef(store)
  const [feedback, setFeedback] = useState(() => new Map(initialFeedback))

  function record(questionId: string, entry: RecordedAnswer | { refusal: string }) {
    const answers = new Map(storeRef.current.answers)
    const refusals = new Map(storeRef.current.refusals)
    if ('refusal' in entry) {
      answers.delete(questionId)
      refusals.set(questionId, entry.refusal)
    } else {
      answers.set(questionId, entry)
      refusals.delete(questionId)
    }
    storeRef.current = { answers, refusals }
    setStore(storeRef.current)
  }

  function applyOutcome(questionId: string, draft: DraftAnswer, outcome: SendOutcome) {
    if (outcome.kind === 'refused') {
      record(questionId, { refusal: outcome.message ?? NOT_SAVED })
      return
    }
    record(questionId, { ...draft, state: outcome.kind === 'stale' ? 'stale' : 'saved' })
    if (outcome.kind === 'checked') {
      setFeedback((prev) => new Map(prev).set(questionId, outcome.feedback))
    }
  }

  return { ...store, storeRef, feedback, record, applyOutcome }
}

type EngineOpts = StartValues & {
  questionId: string
  visitStartedAt: React.RefObject<number>
  sender: AnswerSender
}

/** Records each answer once, sends it, and applies the outcome to the question that was answered. */
export function useAnswerEngine({ questionId, visitStartedAt, sender, ...start }: EngineOpts) {
  const { record, applyOutcome, ...state } = useAnswerStore(start)

  /** Resolves true when the answer is accepted: after the check, or at once without a wait. */
  async function recordAnswer(questionType: AnswerToSend['questionType'], answer: Answer) {
    if (state.storeRef.current.answers.has(questionId)) return false
    const responseTimeMs = Date.now() - visitStartedAt.current
    const draft = { ...answer, responseTimeMs }
    record(questionId, { ...draft, state: 'sending' })
    const accepted = sender
      .send({ questionId, questionType, answer, responseTimeMs })
      .then((outcome) => {
        applyOutcome(questionId, draft, outcome)
        return outcome.kind === 'checked'
      })
    return sender.waits ? accepted : true
  }

  return {
    ...state,
    answering: sender.waits && state.answers.get(questionId)?.state === 'sending',
    handleSelectAnswer: (selectedOptionId: string) =>
      recordAnswer('multiple_choice', { selectedOptionId }),
    handleTextAnswer: (responseText: string) => recordAnswer('short_answer', { responseText }),
    handleDialogFillAnswer: (blankAnswers: { index: number; text: string }[]) =>
      recordAnswer('dialog_fill', { blankAnswers }),
    handleOrderingAnswer: (order: string[]) => recordAnswer('ordering', { order }),
    handleDiagramLabelAnswer: async (mapping: { zoneId: string; labelId: string }[]) =>
      mapping.length > 0 && recordAnswer('diagram_label', { mapping }),
  }
}
