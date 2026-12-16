import { useCallback, useRef, useState } from 'react'
import type { DraftAnswer } from '../../types'

type UseExamAnswerBufferOpts = {
  getQuestionId: () => string
  getAnswerStartTime: () => number
  initialAnswers?: Record<string, DraftAnswer>
}

function withoutId(ids: Set<string>, id: string): Set<string> {
  if (!ids.has(id)) return ids
  const next = new Set(ids)
  next.delete(id)
  return next
}

export function useExamAnswerBuffer(opts: UseExamAnswerBufferOpts) {
  const [answers, setAnswers] = useState<Map<string, DraftAnswer>>(() =>
    opts.initialAnswers ? new Map(Object.entries(opts.initialAnswers)) : new Map(),
  )
  const answersRef = useRef(answers)
  const [savedIds, setSavedIds] = useState<Set<string>>(
    () => new Set(Object.keys(opts.initialAnswers ?? {})),
  )

  const recordAnswer = useCallback(
    (draft: Omit<DraftAnswer, 'responseTimeMs'>): boolean => {
      const questionId = opts.getQuestionId()
      if (answersRef.current.has(questionId)) return false // already locked
      const elapsed = Date.now() - opts.getAnswerStartTime()
      const next = new Map(answersRef.current).set(questionId, {
        ...draft,
        responseTimeMs: elapsed,
      })
      answersRef.current = next
      setAnswers(next)
      setSavedIds((prev) => withoutId(prev, questionId))
      return true
    },
    [opts],
  )

  const dropAnswer = useCallback((questionId: string) => {
    const next = new Map(answersRef.current)
    next.delete(questionId)
    answersRef.current = next
    setAnswers(next)
    setSavedIds((prev) => withoutId(prev, questionId))
  }, [])

  const markSaved = useCallback((questionId: string) => {
    if (!answersRef.current.has(questionId)) return
    setSavedIds((prev) => (prev.has(questionId) ? prev : new Set(prev).add(questionId)))
  }, [])

  return { answers, answersRef, recordAnswer, dropAnswer, markSaved, savedIds }
}
