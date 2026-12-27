import { useRef, useState } from 'react'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import type { Answer, AnswerSender, AnswerToSend, SendOutcome } from './answer-senders'

type StartValues = {
  initialAnswers?: Record<string, DraftAnswer>
  initialFeedback?: Map<string, AnswerFeedback>
}

/** The answers with their feedback and saved mark, and what an outcome does to them. */
function useAnswerStore({ initialAnswers, initialFeedback }: StartValues) {
  const [answers, setAnswers] = useState(() => new Map(Object.entries(initialAnswers ?? {})))
  // Written in the same press, before React renders: a second press finds the answer here.
  const answersRef = useRef(answers)
  const [feedback, setFeedback] = useState(() => new Map(initialFeedback))
  const [savedIds, setSavedIds] = useState(() => new Set(answers.keys()))
  const [error, setError] = useState<string | null>(null)

  function putAnswer(questionId: string, draft: DraftAnswer) {
    answersRef.current = new Map(answersRef.current).set(questionId, draft)
    setAnswers(answersRef.current)
  }

  function dropAnswer(questionId: string) {
    const isOther = (id: string) => id !== questionId
    answersRef.current = new Map([...answersRef.current].filter(([id]) => isOther(id)))
    setAnswers(answersRef.current)
    setSavedIds((prev) => new Set([...prev].filter(isOther)))
  }

  function applyOutcome(questionId: string, outcome: SendOutcome) {
    if (outcome.kind === 'checked') {
      setFeedback((prev) => new Map(prev).set(questionId, outcome.feedback))
      setError(null)
    } else if (outcome.kind === 'saved') {
      setSavedIds((prev) => new Set(prev).add(questionId))
    } else if (outcome.kind === 'refused') {
      dropAnswer(questionId)
      if (outcome.message) setError(outcome.message)
    }
  }

  const clearError = () => setError(null)
  const state = { answers, answersRef, feedback, savedIds, error, clearError, dropAnswer }
  return { state, putAnswer, applyOutcome }
}

type EngineOpts = StartValues & {
  questionId: string
  visitStartedAt: React.RefObject<number>
  sender: AnswerSender
}

/** Records each answer once, sends it, and applies the outcome to the question that was answered. */
export function useAnswerEngine({ questionId, visitStartedAt, sender, ...start }: EngineOpts) {
  const { state, putAnswer, applyOutcome } = useAnswerStore(start)
  // A counter: the student can answer the next question while the first check runs.
  const [runningChecks, setRunningChecks] = useState(0)

  /** Resolves true when the answer is accepted: after the check, or at once without a wait. */
  async function recordAnswer(questionType: AnswerToSend['questionType'], answer: Answer) {
    if (state.answersRef.current.has(questionId)) return false
    const responseTimeMs = Date.now() - visitStartedAt.current
    putAnswer(questionId, { ...answer, responseTimeMs })
    const sent = sender.send({ questionId, questionType, answer, responseTimeMs })
    if (!sender.waits) {
      void sent.then((outcome) => applyOutcome(questionId, outcome))
      return true
    }
    setRunningChecks((n) => n + 1)
    const outcome = await sent
    applyOutcome(questionId, outcome)
    setRunningChecks((n) => n - 1)
    return outcome.kind === 'checked'
  }

  return {
    ...state,
    answering: runningChecks > 0,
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
