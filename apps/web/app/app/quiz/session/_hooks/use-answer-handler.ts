import { useEffect, useRef, useState } from 'react'
import type { AnswerFeedback, DraftAnswer } from '../../types'
import {
  type AttemptInput,
  buildAnswerHandlers,
  type CheckResult,
  checkErrorMessage,
  handleAnswerError,
  recordAnswerFeedback,
} from './answer-handler-helpers'

type AnswerHandlerOpts = {
  sessionId: string
  getQuestionId: () => string
  getAnswerStartTime: () => number
  answers: Map<string, DraftAnswer>
  setAnswers: React.Dispatch<React.SetStateAction<Map<string, DraftAnswer>>>
  initialFeedback?: Map<string, AnswerFeedback>
  onAnswerRecorded?: (
    answers: Map<string, DraftAnswer>,
    feedback: Map<string, AnswerFeedback>,
  ) => void
  onAnswerReverted?: (answers: Map<string, DraftAnswer>) => void
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export function useAnswerHandler(opts: AnswerHandlerOpts) {
  const { sessionId, getQuestionId, getAnswerStartTime, answers, setAnswers } = opts
  const { initialFeedback, onAnswerRecorded, onAnswerReverted } = opts
  const [feedback, setFeedback] = useState<Map<string, AnswerFeedback>>(
    () => initialFeedback ?? new Map(),
  )
  const [error, setError] = useState<string | null>(null)
  // A counter, not a boolean: the student can answer the next question while the first check runs.
  const [inFlightAnswers, setInFlightAnswers] = useState(0)
  const answering = inFlightAnswers > 0
  const lockedRef = useRef<Set<string>>(new Set())
  const answersRef = useRef(answers)
  answersRef.current = answers
  const feedbackRef = useRef(feedback)
  feedbackRef.current = feedback

  async function runAttempt(input: AttemptInput): Promise<boolean> {
    const questionId = getQuestionId()
    if (lockedRef.current.has(questionId) || answers.has(questionId)) return false
    lockedRef.current.add(questionId)
    setAnswers((p) => {
      const next = new Map(p).set(questionId, input.draft)
      answersRef.current = next
      return next
    })
    setInFlightAnswers((n) => n + 1)
    try {
      let result: CheckResult
      try {
        result = await input.check(questionId)
      } catch (err) {
        handleAnswerError({
          sessionId,
          questionId,
          lockedRef,
          answersRef,
          setAnswers,
          setError,
          onAnswerReverted,
          message: checkErrorMessage(err),
        })
        return false
      }
      const nextFeedback = recordAnswerFeedback(questionId, result, feedbackRef, setFeedback)
      setError(null)
      try {
        onAnswerRecorded?.(new Map(answersRef.current).set(questionId, input.draft), nextFeedback)
      } catch (err) {
        console.warn('[use-answer-handler] Checkpoint write failed (best-effort):', err)
      }
      return true
    } finally {
      setInFlightAnswers((n) => Math.max(0, n - 1))
    }
  }

  const handlers = buildAnswerHandlers({ sessionId, getAnswerStartTime, runAttempt })
  // Clear ref lock reactively after state update propagates — not data fetching
  useEffect(() => {
    for (const locked of lockedRef.current) {
      if (!answers.has(locked)) lockedRef.current.delete(locked)
    }
  }, [answers])

  return {
    feedback,
    error,
    answering,
    ...handlers,
    clearError: () => setError(null),
  }
}
