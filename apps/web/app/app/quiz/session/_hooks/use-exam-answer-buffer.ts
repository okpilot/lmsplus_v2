import { useCallback, useRef, useState } from 'react'
import type { DraftAnswer } from '../../types'

type Draft = Omit<DraftAnswer, 'responseTimeMs'>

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

function withId(ids: Set<string>, id: string): Set<string> {
  return ids.has(id) ? ids : new Set(ids).add(id)
}

function sameDraft(a: Draft, b: Draft) {
  const { responseTimeMs: _a, ...x } = a as DraftAnswer
  const { responseTimeMs: _b, ...y } = b as DraftAnswer
  return JSON.stringify(x) === JSON.stringify(y)
}

/** Question ids with a save or re-send in flight. */
function useSavingIds() {
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set())
  const markSaving = useCallback(
    (questionId: string) => setSavingIds((prev) => withId(prev, questionId)),
    [],
  )
  const clearSaving = useCallback(
    (questionId: string) => setSavingIds((prev) => withoutId(prev, questionId)),
    [],
  )
  return { savingIds, markSaving, clearSaving }
}

/** The question whose confirmed answer is open for change; the ref is read by callbacks before the next render. */
function useChanging(opts: {
  getQuestionId: () => string
  answersRef: React.RefObject<Map<string, DraftAnswer>>
}) {
  const changingRef = useRef<string | null>(null)
  const [changingId, setChangingId] = useState<string | null>(null)
  const isChanging = useCallback((questionId: string) => changingRef.current === questionId, [])
  const closeChange = useCallback(() => {
    changingRef.current = null
    setChangingId(null)
  }, [])
  const startChange = useCallback(() => {
    const questionId = opts.getQuestionId()
    if (!opts.answersRef.current.has(questionId)) return
    changingRef.current = questionId
    setChangingId(questionId)
  }, [opts])
  return { isChanging, changingId, startChange, closeChange }
}

/** The buffered answers, and the answer the server stored last per question (what a refused or skipped change falls back to). */
function useStoredAnswers(initial?: Record<string, DraftAnswer>) {
  const [answers, setAnswers] = useState<Map<string, DraftAnswer>>(() =>
    initial ? new Map(Object.entries(initial)) : new Map(),
  )
  const answersRef = useRef(answers)
  const acceptedRef = useRef<Map<string, DraftAnswer>>(new Map(answers))
  const [savedIds, setSavedIds] = useState<Set<string>>(() => new Set(Object.keys(initial ?? {})))

  const write = useCallback((questionId: string, answer: DraftAnswer | undefined) => {
    const next = new Map(answersRef.current)
    if (answer) next.set(questionId, answer)
    else next.delete(questionId)
    answersRef.current = next
    setAnswers(next)
    setSavedIds((prev) => withoutId(prev, questionId))
  }, [])

  const rollback = useCallback(
    (questionId: string): DraftAnswer | undefined => {
      const accepted = acceptedRef.current.get(questionId)
      write(questionId, accepted)
      return accepted
    },
    [write],
  )

  // `saved` is the draft that was stored; without it the buffered answer is taken as the one saved.
  // An older save ending after a newer answer was recorded stores its own draft and sets no mark.
  const markSaved = useCallback((questionId: string, saved?: Draft) => {
    const buffered = answersRef.current.get(questionId)
    if (!buffered) return
    const stored = saved ?? buffered
    const same = sameDraft(stored, buffered)
    acceptedRef.current.set(questionId, same ? buffered : { ...stored, responseTimeMs: 0 })
    if (same) setSavedIds((prev) => withId(prev, questionId))
  }, [])

  return { answers, answersRef, savedIds, write, rollback, markSaved }
}

export function useExamAnswerBuffer(opts: UseExamAnswerBufferOpts) {
  const stored = useStoredAnswers(opts.initialAnswers)
  const { answersRef, write } = stored
  const saving = useSavingIds()
  const changing = useChanging({ getQuestionId: opts.getQuestionId, answersRef })
  const { isChanging, closeChange } = changing

  const recordAnswer = useCallback(
    (draft: Draft): boolean => {
      const questionId = opts.getQuestionId()
      const current = answersRef.current.get(questionId)
      if (current) {
        if (!isChanging(questionId)) return false // already locked
        closeChange()
        // Confirming the saved option again keeps it: nothing to save.
        if (
          draft.selectedOptionId !== undefined &&
          draft.selectedOptionId === current.selectedOptionId
        )
          return false
      }
      write(questionId, { ...draft, responseTimeMs: Date.now() - opts.getAnswerStartTime() })
      return true
    },
    [opts, answersRef, isChanging, closeChange, write],
  )

  const rollback = useCallback(
    (questionId: string) => {
      if (isChanging(questionId)) closeChange()
      return stored.rollback(questionId)
    },
    [isChanging, closeChange, stored.rollback],
  )

  const dropAnswer = useCallback((questionId: string) => write(questionId, undefined), [write])

  return {
    answers: stored.answers,
    answersRef,
    savedIds: stored.savedIds,
    markSaved: stored.markSaved,
    recordAnswer,
    rollback,
    dropAnswer,
    savingIds: saving.savingIds,
    markSaving: saving.markSaving,
    clearSaving: saving.clearSaving,
    changingId: changing.changingId,
    startChange: changing.startChange,
    keepSaved: closeChange,
    closeChange,
  }
}
